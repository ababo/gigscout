mod rpc;

use jsonrpsee::server::ServerBuilder;
use std::net::SocketAddr;

#[tokio::main]
async fn main() {
    let addr = SocketAddr::from(([127, 0, 0, 1], 3000));
    let server = ServerBuilder::default()
        .build(addr)
        .await
        .expect("failed to build JSON-RPC server");

    let local_addr = server
        .local_addr()
        .expect("failed to read JSON-RPC server address");

    println!("JSON-RPC HTTP and WS listening on {local_addr}");
    let handle = server.start(rpc::module());
    handle.stopped().await;
}
