use super::rate_limit::RateLimitStore;
use jsonrpsee::MethodResponse;
use jsonrpsee::core::middleware::{Batch, BatchEntry, Notification, Request, RpcServiceT};
use jsonrpsee::types::{ErrorObject, ErrorObjectOwned};
use log::{info, warn};
use std::net::IpAddr;
use std::sync::Arc;
use tokio::sync::mpsc;

const RATE_LIMIT_ERROR_CODE: i32 = -32099;

#[derive(Clone)]
pub struct SecurityMiddleware<S> {
    pub inner: S,
    pub client_ip: IpAddr,
    pub rate_limits: Arc<RateLimitStore>,
    pub disconnect: mpsc::Sender<()>,
}

impl<S> SecurityMiddleware<S> {
    fn check_and_log(&self, method: &str) -> bool {
        if self.rate_limits.try_acquire(self.client_ip) {
            info!("rpc ip={} method={method}", self.client_ip);
            return true;
        }

        warn!(
            "rpc rate limit exceeded ip={} method={method}; disconnecting",
            self.client_ip
        );
        let _ = self.disconnect.try_send(());
        false
    }
}

fn rate_limit_error() -> ErrorObjectOwned {
    ErrorObject::owned(RATE_LIMIT_ERROR_CODE, "rate limit exceeded", None::<()>)
}

impl<S> RpcServiceT for SecurityMiddleware<S>
where
    S: RpcServiceT<
            MethodResponse = MethodResponse,
            BatchResponse = MethodResponse,
            NotificationResponse = MethodResponse,
        > + Send
        + Sync
        + Clone
        + 'static,
{
    type MethodResponse = MethodResponse;
    type NotificationResponse = MethodResponse;
    type BatchResponse = MethodResponse;

    fn call<'a>(
        &self,
        req: Request<'a>,
    ) -> impl std::future::Future<Output = Self::MethodResponse> + Send + 'a {
        let this = self.clone();
        async move {
            if !this.check_and_log(req.method_name()) {
                return MethodResponse::error(req.id, rate_limit_error());
            }
            this.inner.call(req).await
        }
    }

    fn batch<'a>(
        &self,
        batch: Batch<'a>,
    ) -> impl std::future::Future<Output = Self::BatchResponse> + Send + 'a {
        let this = self.clone();
        async move {
            let mut entries = Vec::with_capacity(batch.len());
            for entry in batch {
                match entry {
                    Ok(BatchEntry::Call(req)) => {
                        if !this.check_and_log(req.method_name()) {
                            return MethodResponse::error(req.id, rate_limit_error());
                        }
                        entries.push(Ok(BatchEntry::Call(req)));
                    }
                    Ok(BatchEntry::Notification(notif)) => {
                        if this.check_and_log(notif.method_name()) {
                            entries.push(Ok(BatchEntry::Notification(notif)));
                        }
                    }
                    Err(err) => entries.push(Err(err)),
                }
            }
            this.inner.batch(Batch::from(entries)).await
        }
    }

    fn notification<'a>(
        &self,
        notif: Notification<'a>,
    ) -> impl std::future::Future<Output = Self::NotificationResponse> + Send + 'a {
        let this = self.clone();
        async move {
            if !this.check_and_log(notif.method_name()) {
                return MethodResponse::notification();
            }
            this.inner.notification(notif).await
        }
    }
}
