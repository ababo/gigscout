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
