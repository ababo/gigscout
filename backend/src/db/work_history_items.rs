use jiff::Timestamp;
use jiff_sqlx::Timestamp as SqlxTimestamp;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Clone, Debug, Serialize)]
pub struct WorkHistoryItem {
    pub fingerprint: i64,
    pub created_at: Timestamp,
    pub modified_at: Timestamp,
    pub job: String,
    pub freelancer_id: Option<String>,
    pub is_job_hidden: bool,
    pub observed_data: Value,
}

pub async fn add_work_history_item(
    pool: &PgPool,
    fingerprint: i64,
    job: &str,
    freelancer_id: Option<&str>,
    is_job_hidden: bool,
    observed_data: Value,
) -> Result<WorkHistoryItem, sqlx::Error> {
    let row = sqlx::query(
        r#"
        INSERT INTO work_history_items (
            fingerprint,
            job,
            freelancer_id,
            is_job_hidden,
            observed_data
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING
            fingerprint,
            created_at,
            modified_at,
            job,
            freelancer_id,
            is_job_hidden,
            observed_data
        "#,
    )
    .bind(fingerprint)
    .bind(job)
    .bind(freelancer_id)
    .bind(is_job_hidden)
    .bind(Json(observed_data))
    .fetch_one(pool)
    .await?;

    item_from_row(row)
}

pub async fn get_work_history_item(
    pool: &PgPool,
    fingerprint: i64,
) -> Result<Option<WorkHistoryItem>, sqlx::Error> {
    let row = sqlx::query(
        r#"
        SELECT
            fingerprint,
            created_at,
            modified_at,
            job,
            freelancer_id,
            is_job_hidden,
            observed_data
        FROM work_history_items
        WHERE fingerprint = $1
        "#,
    )
    .bind(fingerprint)
    .fetch_optional(pool)
    .await?;

    row.map(item_from_row).transpose()
}

fn item_from_row(row: sqlx::postgres::PgRow) -> Result<WorkHistoryItem, sqlx::Error> {
    Ok(WorkHistoryItem {
        fingerprint: row.try_get("fingerprint")?,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        modified_at: row.try_get::<SqlxTimestamp, _>("modified_at")?.to_jiff(),
        job: row.try_get("job")?,
        freelancer_id: row.try_get("freelancer_id")?,
        is_job_hidden: row.try_get("is_job_hidden")?,
        observed_data: row.try_get::<Json<Value>, _>("observed_data")?.0,
    })
}
