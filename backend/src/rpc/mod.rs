mod error;
mod jobs;
mod other_job_items;
mod work_history_items;

use jsonrpsee::RpcModule;
use sqlx::PgPool;

#[derive(Clone)]
pub(crate) struct RpcState {
    pool: PgPool,
}

pub fn module(pool: PgPool) -> RpcModule<RpcState> {
    let state = RpcState { pool };

    let mut module = jobs::JobsApiServer::into_rpc(state.clone());
    module
        .merge(work_history_items::WorkHistoryItemsApiServer::into_rpc(
            state.clone(),
        ))
        .expect("work history item RPC methods should merge");
    module
        .merge(other_job_items::OtherJobItemsApiServer::into_rpc(state))
        .expect("other job item RPC methods should merge");

    module
}
