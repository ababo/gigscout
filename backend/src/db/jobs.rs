use jiff::Timestamp;
use jiff_sqlx::Timestamp as SqlxTimestamp;
use jiff_sqlx::ToSqlx;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Clone, Debug, Serialize)]
pub struct Job {
    pub id: String,
    pub created_at: Timestamp,
    pub posted_at: Timestamp,
    pub data: Value,
}

pub async fn get_or_insert_job(
    pool: &PgPool,
    job: &mut Job,
) -> Result<bool, sqlx::Error> {
    let row = sqlx::query(
        r#"
        WITH inserted AS (
            INSERT INTO jobs (id, created_at, posted_at, data)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (id) DO NOTHING
            RETURNING id, created_at, posted_at, data, TRUE AS inserted
        )
        SELECT id, created_at, posted_at, data, inserted
        FROM inserted
        UNION ALL
        SELECT jobs.id, jobs.created_at, jobs.posted_at, jobs.data, FALSE AS inserted
        FROM jobs
        WHERE jobs.id = $1
          AND NOT EXISTS (SELECT 1 FROM inserted)
        "#,
    )
    .bind(&job.id)
    .bind(job.created_at.to_sqlx())
    .bind(job.posted_at.to_sqlx())
    .bind(Json(job.data.clone()))
    .fetch_one(pool)
    .await?;

    *job = job_from_row(&row)?;
    row.try_get("inserted")
}

fn job_from_row(row: &sqlx::postgres::PgRow) -> Result<Job, sqlx::Error> {
    Ok(Job {
        id: row.try_get("id")?,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        posted_at: row.try_get::<SqlxTimestamp, _>("posted_at")?.to_jiff(),
        data: row.try_get::<Json<Value>, _>("data")?.0,
    })
}
