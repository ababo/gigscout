use crate::Fingerprint;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Clone, Debug, Serialize)]
pub struct WorkHistoryItem {
    pub fingerprint: Fingerprint,
    pub job: String,
    pub freelancer_id: Option<String>,
    pub is_job_hidden: bool,
    pub data: Value,
}

pub async fn get_or_insert_work_history_item(
    pool: &PgPool,
    item: &mut WorkHistoryItem,
) -> Result<bool, sqlx::Error> {
    let row = sqlx::query(
        r#"
        WITH inserted AS (
            INSERT INTO work_history_items (
                fingerprint,
                job,
                freelancer_id,
                is_job_hidden,
                data
            )
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (fingerprint) DO NOTHING
            RETURNING
                fingerprint,
                job,
                freelancer_id,
                is_job_hidden,
                data,
                TRUE AS inserted
        )
        SELECT fingerprint, job, freelancer_id, is_job_hidden, data, inserted
        FROM inserted
        UNION ALL
        SELECT
            work_history_items.fingerprint,
            work_history_items.job,
            work_history_items.freelancer_id,
            work_history_items.is_job_hidden,
            work_history_items.data,
            FALSE AS inserted
        FROM work_history_items
        WHERE work_history_items.fingerprint = $1
          AND NOT EXISTS (SELECT 1 FROM inserted)
        "#,
    )
    .bind(item.fingerprint.as_i64())
    .bind(item.job.clone())
    .bind(item.freelancer_id.clone())
    .bind(item.is_job_hidden)
    .bind(Json(item.data.clone()))
    .fetch_one(pool)
    .await?;

    *item = item_from_row(&row)?;
    row.try_get("inserted")
}

fn item_from_row(row: &sqlx::postgres::PgRow) -> Result<WorkHistoryItem, sqlx::Error> {
    let fingerprint: i64 = row.try_get("fingerprint")?;

    Ok(WorkHistoryItem {
        fingerprint: Fingerprint::from_i64(fingerprint),
        job: row.try_get("job")?,
        freelancer_id: row.try_get("freelancer_id")?,
        is_job_hidden: row.try_get("is_job_hidden")?,
        data: row.try_get::<Json<Value>, _>("data")?.0,
    })
}

pub async fn get_work_history_item_job_id(
    pool: &PgPool,
    fingerprint: &Fingerprint,
) -> Result<Option<String>, sqlx::Error> {
    let row = sqlx::query(
        r#"
        SELECT job
        FROM work_history_items
        WHERE fingerprint = $1
        "#,
    )
    .bind(fingerprint.as_i64())
    .fetch_optional(pool)
    .await?;

    match row {
        Some(row) => Ok(Some(row.try_get("job")?)),
        None => Ok(None),
    }
}
