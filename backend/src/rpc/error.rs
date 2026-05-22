use jsonrpsee::types::ErrorObjectOwned;
use sqlx::Error as SqlxError;

pub(crate) const INTERNAL_ERROR: i32 = -32603;

pub(crate) fn database_error(error: SqlxError) -> ErrorObjectOwned {
    ErrorObjectOwned::owned(INTERNAL_ERROR, "database error", Some(error.to_string()))
}
