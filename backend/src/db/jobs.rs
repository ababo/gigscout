use jiff::Timestamp;
use jiff_sqlx::Timestamp as SqlxTimestamp;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Clone, Debug, Serialize)]
pub struct Job {
    pub id: String,
    pub created_at: Timestamp,
    pub modified_at: Timestamp,
    pub observed_data: Value,
}

pub async fn add_job(
    pool: &PgPool,
    id: &str,
    observed_data: Value,
) -> Result<Job, sqlx::Error> {
    let row = sqlx::query(
        r#"
        INSERT INTO jobs (id, observed_data)
        VALUES ($1, $2)
        RETURNING id, created_at, modified_at, observed_data
        "#,
    )
    .bind(id)
    .bind(Json(observed_data))
    .fetch_one(pool)
    .await?;

    job_from_row(row)
}

pub async fn get_job(pool: &PgPool, id: &str) -> Result<Option<Job>, sqlx::Error> {
    let row = sqlx::query(
        r#"
        SELECT id, created_at, modified_at, observed_data
        FROM jobs
        WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;

    row.map(job_from_row).transpose()
}

fn job_from_row(row: sqlx::postgres::PgRow) -> Result<Job, sqlx::Error> {
    Ok(Job {
        id: row.try_get("id")?,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        modified_at: row.try_get::<SqlxTimestamp, _>("modified_at")?.to_jiff(),
        observed_data: row.try_get::<Json<Value>, _>("observed_data")?.0,
    })
}
