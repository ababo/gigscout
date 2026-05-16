use jiff::Timestamp;
use jsonrpsee::{
    RpcModule,
    core::{RpcResult, async_trait},
    proc_macros::rpc,
    types::ErrorObjectOwned,
};
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

const INTERNAL_ERROR: i32 = -32603;
const INVALID_PARAMS: i32 = -32602;

#[derive(Clone, Debug, Serialize)]
pub(crate) struct Job {
    id: u64,
    created: Timestamp,
    observed_data: Value,
}

#[rpc(server, namespace = "job", namespace_separator = ".")]
trait JobsApi {
    #[method(name = "add", param_kind = map)]
    async fn add_job(&self, id: u64, observed_data: Value) -> RpcResult<Job>;

    #[method(name = "get", param_kind = map)]
    async fn get_job(&self, id: u64) -> RpcResult<Option<Job>>;
}

pub struct JobsRpc {
    pool: PgPool,
}

pub fn module(pool: PgPool) -> RpcModule<JobsRpc> {
    JobsRpc { pool }.into_rpc()
}

#[async_trait]
impl JobsApiServer for JobsRpc {
    async fn add_job(&self, id: u64, observed_data: Value) -> RpcResult<Job> {
        let id = id_to_i64(id)?;
        let created = Timestamp::now();

        let row = sqlx::query(
            r#"
            INSERT INTO jobs (id, created, observed_data)
            VALUES ($1, $2::timestamptz, $3)
            RETURNING id, observed_data
            "#,
        )
        .bind(id)
        .bind(created.to_string())
        .bind(Json(observed_data))
        .fetch_one(&self.pool)
        .await
        .map_err(database_error)?;

        job_from_row(row, created)
    }

    async fn get_job(&self, id: u64) -> RpcResult<Option<Job>> {
        let id = id_to_i64(id)?;

        let row = sqlx::query(
            r#"
            SELECT
                id,
                to_char(created AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created,
                observed_data
            FROM jobs
            WHERE id = $1
            "#,
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(database_error)?;

        row.map(|row| {
            let created: String = row.try_get("created").map_err(database_error)?;
            let created = created.parse::<Timestamp>().map_err(|error| {
                ErrorObjectOwned::owned(
                    INTERNAL_ERROR,
                    "failed to parse job timestamp",
                    Some(error.to_string()),
                )
            })?;

            job_from_row(row, created)
        })
        .transpose()
    }
}

fn job_from_row(row: sqlx::postgres::PgRow, created: Timestamp) -> RpcResult<Job> {
    let id: i64 = row.try_get("id").map_err(database_error)?;
    let observed_data: Json<Value> = row.try_get("observed_data").map_err(database_error)?;

    Ok(Job {
        id: u64::try_from(id).map_err(|error| {
            ErrorObjectOwned::owned(
                INTERNAL_ERROR,
                "stored job id is outside the u64 range",
                Some(error.to_string()),
            )
        })?,
        created,
        observed_data: observed_data.0,
    })
}

fn id_to_i64(id: u64) -> RpcResult<i64> {
    i64::try_from(id).map_err(|_| {
        ErrorObjectOwned::owned(
            INVALID_PARAMS,
            "job id exceeds PostgreSQL BIGINT maximum",
            Some(id),
        )
    })
}

fn database_error(error: sqlx::Error) -> ErrorObjectOwned {
    ErrorObjectOwned::owned(INTERNAL_ERROR, "database error", Some(error.to_string()))
}
