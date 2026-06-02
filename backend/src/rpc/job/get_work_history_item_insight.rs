use super::{Insight, RpcState, error};
use super::get_job_insight::build_job_insight;
use crate::{Fingerprint, db};
use jsonrpsee::core::RpcResult;

pub(super) async fn handle_get_work_history_item_insight(
    state: &RpcState,
    fingerprint: Fingerprint,
) -> RpcResult<Insight> {
    let job_id = db::get_work_history_item_job_id(&state.pool, &fingerprint)
        .await
        .map_err(error::database_error)?;

    let job = match job_id {
        Some(job_id) => build_job_insight(state, &job_id).await?,
        None => None,
    };

    Ok(Insight { job })
}
