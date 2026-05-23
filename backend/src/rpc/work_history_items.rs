use super::{RpcState, error};
use crate::{Fingerprint, db};
use jsonrpsee::{
    core::{RpcResult, async_trait},
    proc_macros::rpc,
};
use log::{debug, info};
use serde_json::Value;

#[rpc(server, namespace = "workHistoryItem", namespace_separator = ".")]
pub(crate) trait WorkHistoryItemsApi {
    #[method(name = "add", param_kind = map)]
    async fn add_work_history_item(
        &self,
        fingerprint: Fingerprint,
        job: String,
        freelancer_id: Option<String>,
        is_job_hidden: bool,
        observed_data: Value,
    ) -> RpcResult<db::WorkHistoryItem>;

    #[method(name = "get", param_kind = map)]
    async fn get_work_history_item(
        &self,
        fingerprint: Fingerprint,
    ) -> RpcResult<Option<db::WorkHistoryItem>>;
}

#[async_trait]
impl WorkHistoryItemsApiServer for RpcState {
    async fn add_work_history_item(
        &self,
        fingerprint: Fingerprint,
        job: String,
        freelancer_id: Option<String>,
        is_job_hidden: bool,
        observed_data: Value,
    ) -> RpcResult<db::WorkHistoryItem> {
        let item = db::add_work_history_item(
            &self.pool,
            fingerprint,
            &job,
            freelancer_id.as_deref(),
            is_job_hidden,
            observed_data,
        )
        .await
        .map_err(error::database_error)?;

        info!("workHistoryItem.add fingerprint={fingerprint} job={job}");
        Ok(item)
    }

    async fn get_work_history_item(
        &self,
        fingerprint: Fingerprint,
    ) -> RpcResult<Option<db::WorkHistoryItem>> {
        let item = db::get_work_history_item(&self.pool, fingerprint)
            .await
            .map_err(error::database_error)?;

        debug!(
            "workHistoryItem.get fingerprint={fingerprint} found={}",
            item.is_some()
        );
        Ok(item)
    }
}
