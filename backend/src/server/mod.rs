mod client_ip;
mod rate_limit;
mod rpc_middleware;

use crate::error::ErrorChainDisplay;
use crate::rpc;
use client_ip::client_ip;
use futures_util::FutureExt;
use jsonrpsee::core::middleware::RpcServiceBuilder;
use jsonrpsee::server::{
    BatchRequestConfig, ConnectionGuard, ConnectionState, HttpBody, HttpRequest, Methods,
    PingConfig, ServerConfigBuilder, StopHandle, http, serve_with_graceful_shutdown, stop_channel,
    ws,
};
use rate_limit::RateLimitStore;
use rpc_middleware::SecurityMiddleware;
use sqlx::PgPool;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::mpsc;

pub const MAX_RPC_REQUEST_BYTES: u32 = 32 * 1024;
const MAX_CONNECTIONS: usize = 100;

#[derive(Clone)]
struct ServerState {
    server_cfg: jsonrpsee::server::ServerConfig,
    methods: Methods,
    rate_limits: Arc<RateLimitStore>,
    stop_handle: StopHandle,
    conn_guard: ConnectionGuard,
    conn_id: Arc<AtomicU32>,
}

pub async fn run(addr: SocketAddr, pool: PgPool) {
    let ping_cfg = PingConfig::new()
        .ping_interval(Duration::from_secs(25))
        .inactive_limit(Duration::from_secs(40));
    let server_cfg = ServerConfigBuilder::default()
        .enable_ws_ping(ping_cfg)
        .max_request_body_size(MAX_RPC_REQUEST_BYTES)
        .set_batch_request_config(BatchRequestConfig::Disabled)
        .build();

    let methods: Methods = rpc::module(pool).into();
    let rate_limits = Arc::new(RateLimitStore::default());
    let (stop_handle, server_handle) = stop_channel();
    let conn_guard = ConnectionGuard::new(MAX_CONNECTIONS);
    let conn_id = Arc::new(AtomicU32::new(0));

    let listener = TcpListener::bind(addr)
        .await
        .expect("failed to bind JSON-RPC listener");

    log::info!(
        "JSON-RPC HTTP and WS listening on {} (max_request_body_size={} bytes)",
        listener.local_addr().expect("listener local_addr"),
        MAX_RPC_REQUEST_BYTES,
    );

    let state = ServerState {
        server_cfg,
        methods,
        rate_limits,
        stop_handle: stop_handle.clone(),
        conn_guard,
        conn_id,
    };

    tokio::spawn(async move {
        accept_loop(listener, state, stop_handle).await;
    });

    server_handle.stopped().await;
}

async fn accept_loop(listener: TcpListener, state: ServerState, stop_handle: StopHandle) {
    loop {
        let (stream, remote_addr) = tokio::select! {
            res = listener.accept() => {
                match res {
                    Ok(pair) => pair,
                    Err(err) => {
                        log::error!(
                            "JSON-RPC accept failed: {}",
                            ErrorChainDisplay(&err)
                        );
                        continue;
                    }
                }
            }
            _ = stop_handle.clone().shutdown() => break,
        };

        let state = state.clone();
        let shutdown = state.stop_handle.clone();
        tokio::spawn(async move {
            let svc = tower::service_fn(move |req: hyper::Request<hyper::body::Incoming>| {
                let state = state.clone();
                async move {
                    let req = req.map(HttpBody::new);
                    handle_request(req, remote_addr, &state).await
                }
                .boxed()
            });

            if let Err(err) = serve_with_graceful_shutdown(stream, svc, shutdown.shutdown()).await {
                log::debug!(
                    "JSON-RPC connection ended: {}",
                    ErrorChainDisplay(err.as_ref())
                );
            }
        });
    }
}

fn acquire_connection(state: &ServerState) -> Option<ConnectionState> {
    let id = state.conn_id.fetch_add(1, Ordering::Relaxed);
    let permit = state.conn_guard.try_acquire()?;
    Some(ConnectionState::new(state.stop_handle.clone(), id, permit))
}

async fn handle_request(
    req: HttpRequest<HttpBody>,
    remote_addr: SocketAddr,
    state: &ServerState,
) -> Result<jsonrpsee::server::HttpResponse, Infallible> {
    let ip = client_ip(remote_addr, req.headers());
    let (disconnect_tx, mut disconnect_rx) = mpsc::channel(1);

    let rpc_middleware = RpcServiceBuilder::new().layer_fn({
        let rate_limits = state.rate_limits.clone();
        let disconnect = disconnect_tx.clone();
        move |service| SecurityMiddleware {
            inner: service,
            client_ip: ip,
            rate_limits: rate_limits.clone(),
            disconnect: disconnect.clone(),
        }
    });

    let Some(conn) = acquire_connection(state) else {
        return Ok(http::response::too_many_requests());
    };

    if ws::is_upgrade_request(&req) {
        return match ws::connect(
            req,
            state.server_cfg.clone(),
            state.methods.clone(),
            conn,
            rpc_middleware,
        )
        .await
        {
            Ok((response, conn_fut)) => {
                tokio::spawn(async move {
                    tokio::select! {
                        () = conn_fut => {},
                        _ = disconnect_rx.recv() => {},
                    }
                });
                Ok(response)
            }
            Err(response) => Ok(response),
        };
    }

    Ok(http::call_with_service_builder(
        req,
        state.server_cfg.clone(),
        conn,
        state.methods.clone(),
        rpc_middleware,
    )
    .await)
}
