use super::{RpcState, error};
use crate::{Fingerprint, db};
use jsonrpsee::core::RpcResult;
use log::info;
use serde_json::Value;

pub(super) async fn handle_submit_work_history_item(
    state: &RpcState,
    fingerprint: Fingerprint,
    job: String,
    freelancer_id: Option<String>,
    is_job_hidden: bool,
    data: Value,
) -> RpcResult<db::WorkHistoryItem> {
    let mut item = db::WorkHistoryItem {
        fingerprint,
        job,
        freelancer_id,
        is_job_hidden,
        data,
    };
    let inserted = db::get_or_insert_work_history_item(&state.pool, &mut item)
        .await
        .map_err(error::database_error)?;
    if inserted {
        info!(
            "job.submit_work_history_item inserted fingerprint={} job={}",
            item.fingerprint, item.job
        );
    }
    Ok(item)
}
