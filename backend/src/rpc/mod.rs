mod error;
mod job;

use jsonrpsee::RpcModule;
use sqlx::PgPool;

#[derive(Clone)]
pub(crate) struct RpcState {
    pool: PgPool,
}

pub fn module(pool: PgPool) -> RpcModule<RpcState> {
    let state = RpcState { pool };
    job::JobApiServer::into_rpc(state)
}
