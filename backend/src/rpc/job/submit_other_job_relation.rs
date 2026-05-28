use super::{RpcState, error};
use crate::db;
use jsonrpsee::core::RpcResult;
use log::{debug, info};

pub(super) async fn handle_submit_other_job_relation(
    state: &RpcState,
    src_job_id: String,
    dst_job_id: String,
) -> RpcResult<()> {
    let modified = db::add_other_job_relation(&state.pool, &src_job_id, &dst_job_id)
        .await
        .map_err(error::database_error)?;

    if modified {
        info!("job.submit_other_job_relation src={src_job_id} dst={dst_job_id}");
    } else {
        debug!("job.submit_other_job_relation src={src_job_id} dst={dst_job_id}");
    }

    Ok(())
}
