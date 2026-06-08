use crate::error::ErrorChainDisplay;
use jsonrpsee::types::ErrorObjectOwned;
use log::{error, warn};
use sqlx::Error as SqlxError;

pub(crate) const INTERNAL_ERROR: i32 = -32603;
pub(crate) const INVALID_PARAMS: i32 = -32602;

pub(crate) fn database_error(err: SqlxError) -> ErrorObjectOwned {
    error!("RPC database error: {}", ErrorChainDisplay(&err));
    ErrorObjectOwned::owned(INTERNAL_ERROR, "database error", Some(err.to_string()))
}

pub(crate) fn invalid_params(message: &str) -> ErrorObjectOwned {
    warn!("RPC invalid params: {message}");
    ErrorObjectOwned::owned(INVALID_PARAMS, "invalid params", Some(message.to_string()))
}
