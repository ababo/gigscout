use super::{RpcState, error};
use crate::db;
use jsonrpsee::{
    core::{RpcResult, async_trait},
    proc_macros::rpc,
};
use log::{debug, info};
use serde_json::Value;

#[rpc(server, namespace = "job", namespace_separator = ".")]
pub(crate) trait JobsApi {
    #[method(name = "add", param_kind = map)]
    async fn add_job(&self, id: String, observed_data: Value) -> RpcResult<db::Job>;

    #[method(name = "get", param_kind = map)]
    async fn get_job(&self, id: String) -> RpcResult<Option<db::Job>>;
}

#[async_trait]
impl JobsApiServer for RpcState {
    async fn add_job(&self, id: String, observed_data: Value) -> RpcResult<db::Job> {
        let job = db::add_job(&self.pool, &id, observed_data)
            .await
            .map_err(error::database_error)?;

        info!("job.add id={id}");
        Ok(job)
    }

    async fn get_job(&self, id: String) -> RpcResult<Option<db::Job>> {
        let job = db::get_job(&self.pool, &id)
            .await
            .map_err(error::database_error)?;

        debug!("job.get id={id} found={}", job.is_some());
        Ok(job)
    }
}
