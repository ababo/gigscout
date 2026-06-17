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
    pub preview: bool,
}

/// Calls `f` with the existing job row (if any).
/// If `f` returns `Some(new_job)`, writes that value and returns `Ok(true)`.
/// If `f` returns `None`, returns `Ok(false)` without writing.
/// The read and write are wrapped in a transaction with `SELECT … FOR UPDATE`.
pub async fn upsert_job<F>(pool: &PgPool, job: &Job, f: F) -> Result<bool, sqlx::Error>
where
    F: FnOnce(Option<Job>) -> Option<Job>,
{
    let mut tx = pool.begin().await?;

    let existing: Option<Job> = sqlx::query(
        "SELECT id, created_at, posted_at, data, preview FROM jobs WHERE id = $1 FOR UPDATE",
    )
    .bind(&job.id)
    .fetch_optional(&mut *tx)
    .await?
    .map(|row| job_from_row(&row))
    .transpose()?;

    let Some(new_job) = f(existing) else {
        tx.commit().await?;
        return Ok(false);
    };

    sqlx::query(
        r#"
        INSERT INTO jobs (id, created_at, posted_at, data, preview)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (id) DO UPDATE
        SET created_at = EXCLUDED.created_at,
            data       = EXCLUDED.data,
            preview    = EXCLUDED.preview
        "#,
    )
    .bind(&new_job.id)
    .bind(new_job.created_at.to_sqlx())
    .bind(new_job.posted_at.to_sqlx())
    .bind(Json(new_job.data.clone()))
    .bind(new_job.preview)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(true)
}

fn job_from_row(row: &sqlx::postgres::PgRow) -> Result<Job, sqlx::Error> {
    Ok(Job {
        id: row.try_get("id")?,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        posted_at: row.try_get::<SqlxTimestamp, _>("posted_at")?.to_jiff(),
        data: row.try_get::<Json<Value>, _>("data")?.0,
        preview: row.try_get("preview")?,
    })
}

/// Raw rows backing a job insight: the job payload, its latest activity
/// observation, and the scorer worker's feature data (any of which may be
/// absent).
pub struct JobInsightSource {
    pub data: Value,
    pub observation: Option<Value>,
    pub observed_at: Option<Timestamp>,
    pub scorer_data: Option<Value>,
}

pub async fn get_job_insight_source(
    pool: &PgPool,
    job_id: &str,
    scorer_worker_id: &str,
) -> Result<Option<JobInsightSource>, sqlx::Error> {
    let row = sqlx::query(
        r#"
        SELECT
            j.data AS data,
            a.observation AS observation,
            a.created_at AS observed_at,
            f.data AS scorer_data
        FROM jobs j
        LEFT JOIN LATERAL (
            SELECT observation, created_at
            FROM job_activities
            WHERE job_id = j.id
            ORDER BY created_at DESC
            LIMIT 1
        ) a ON TRUE
        LEFT JOIN features f
            ON f.worker_id = $2 AND f.target_id = j.id
        WHERE j.id = $1
        "#,
    )
    .bind(job_id)
    .bind(scorer_worker_id)
    .fetch_optional(pool)
    .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    Ok(Some(JobInsightSource {
        data: row.try_get::<Json<Value>, _>("data")?.0,
        observation: row
            .try_get::<Option<Json<Value>>, _>("observation")?
            .map(|json| json.0),
        observed_at: row
            .try_get::<Option<SqlxTimestamp>, _>("observed_at")?
            .map(|ts| ts.to_jiff()),
        scorer_data: row
            .try_get::<Option<Json<Value>>, _>("scorer_data")?
            .map(|json| json.0),
    }))
}
