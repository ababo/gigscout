mod get_job_insight;
mod get_work_history_item_insight;
mod submit_job;
mod submit_other_job_relation;
mod submit_work_history_item;

use super::{RpcState, error};
use crate::{Fingerprint, db};
use get_job_insight::JobInsight;
use jsonrpsee::{
    core::{RpcResult, async_trait},
    proc_macros::rpc,
};
use serde::Serialize;
use serde_json::Value;

#[derive(Clone, Serialize)]
pub(crate) struct Insight {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub job: Option<JobInsight>,
}

#[rpc(server, namespace = "job", namespace_separator = ".")]
pub(crate) trait JobApi {
    #[method(name = "submit_job", param_kind = map)]
    async fn submit_job(
        &self,
        id: String,
        data: Value,
        activity_observation: Value,
        preview: Option<bool>,
    ) -> RpcResult<db::Job>;

    #[method(name = "submit_work_history_item", param_kind = map)]
    async fn submit_work_history_item(
        &self,
        fingerprint: Fingerprint,
        job: String,
        freelancer_id: Option<String>,
        is_job_hidden: bool,
        data: Value,
    ) -> RpcResult<db::WorkHistoryItem>;

    #[method(name = "submit_other_job_relation", param_kind = map)]
    async fn submit_other_job_relation(
        &self,
        src_job_id: String,
        dst_job_id: String,
    ) -> RpcResult<()>;

    #[method(name = "get_job_insight", param_kind = map)]
    async fn get_job_insight(&self, id: String) -> RpcResult<Insight>;

    #[method(name = "get_work_history_item_insight", param_kind = map)]
    async fn get_work_history_item_insight(&self, fingerprint: Fingerprint) -> RpcResult<Insight>;
}

#[async_trait]
impl JobApiServer for RpcState {
    async fn submit_job(
        &self,
        id: String,
        data: Value,
        activity_observation: Value,
        preview: Option<bool>,
    ) -> RpcResult<db::Job> {
        submit_job::handle_submit_job(self, id, data, activity_observation, preview).await
    }

    async fn submit_work_history_item(
        &self,
        fingerprint: Fingerprint,
        job: String,
        freelancer_id: Option<String>,
        is_job_hidden: bool,
        data: Value,
    ) -> RpcResult<db::WorkHistoryItem> {
        submit_work_history_item::handle_submit_work_history_item(
            self,
            fingerprint,
            job,
            freelancer_id,
            is_job_hidden,
            data,
        )
        .await
    }

    async fn submit_other_job_relation(
        &self,
        src_job_id: String,
        dst_job_id: String,
    ) -> RpcResult<()> {
        submit_other_job_relation::handle_submit_other_job_relation(self, src_job_id, dst_job_id)
            .await
    }

    async fn get_job_insight(&self, id: String) -> RpcResult<Insight> {
        get_job_insight::handle_get_job_insight(self, id).await
    }

    async fn get_work_history_item_insight(&self, fingerprint: Fingerprint) -> RpcResult<Insight> {
        get_work_history_item_insight::handle_get_work_history_item_insight(self, fingerprint).await
    }
}
