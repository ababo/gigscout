use super::{RpcState, error};
use crate::db;
use jsonrpsee::{
    core::{RpcResult, async_trait},
    proc_macros::rpc,
};
use log::{debug, info};

#[rpc(server, namespace = "otherJobItem", namespace_separator = ".")]
pub(crate) trait OtherJobItemsApi {
    #[method(name = "addRelation", param_kind = map)]
    async fn add_other_job_relation(
        &self,
        src_job_id: String,
        dst_job_id: String,
    ) -> RpcResult<()>;
}

#[async_trait]
impl OtherJobItemsApiServer for RpcState {
    async fn add_other_job_relation(
        &self,
        src_job_id: String,
        dst_job_id: String,
    ) -> RpcResult<()> {
        let modified = db::add_other_job_relation(&self.pool, &src_job_id, &dst_job_id)
            .await
            .map_err(error::database_error)?;

        if modified {
            info!("otherJobItem.addRelation src={src_job_id} dst={dst_job_id}");
        } else {
            debug!("otherJobItem.addRelation src={src_job_id} dst={dst_job_id}");
        }

        Ok(())
    }
}
