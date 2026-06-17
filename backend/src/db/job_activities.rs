use jiff::Timestamp;
use jiff_sqlx::Timestamp as SqlxTimestamp;
use jiff_sqlx::ToSqlx;
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Clone, Debug, Serialize)]
pub struct JobActivity {
    pub job_id: String,
    pub observation_horizon_mins: u32,
    pub created_at: Timestamp,
    pub observation: Value,
    pub preview: bool,
}

/// Calls `f` with the existing activity row for `(job_id, observation_horizon_mins)` (if any).
/// If `f` returns `Some(new_activity)`, writes that value and returns `Ok(true)`.
/// If `f` returns `None`, returns `Ok(false)` without writing.
/// The read and write are wrapped in a transaction with `SELECT … FOR UPDATE`.
pub async fn upsert_job_activity<F>(
    pool: &PgPool,
    activity: &JobActivity,
    f: F,
) -> Result<bool, sqlx::Error>
where
    F: FnOnce(Option<JobActivity>) -> Option<JobActivity>,
{
    let horizon = i32::try_from(activity.observation_horizon_mins)
        .map_err(|_| sqlx::Error::Protocol("observation_horizon_mins exceeds i32 range".into()))?;

    let mut tx = pool.begin().await?;

    let existing: Option<JobActivity> = sqlx::query(
        r#"
        SELECT job_id, observation_horizon_mins, created_at, observation, preview
        FROM job_activities
        WHERE job_id = $1 AND observation_horizon_mins = $2
        FOR UPDATE
        "#,
    )
    .bind(&activity.job_id)
    .bind(horizon)
    .fetch_optional(&mut *tx)
    .await?
    .map(|row| job_activity_from_row(&row))
    .transpose()?;

    let Some(new_activity) = f(existing) else {
        tx.commit().await?;
        return Ok(false);
    };

    let new_horizon = i32::try_from(new_activity.observation_horizon_mins)
        .map_err(|_| sqlx::Error::Protocol("observation_horizon_mins exceeds i32 range".into()))?;

    sqlx::query(
        r#"
        INSERT INTO job_activities (job_id, observation_horizon_mins, created_at, observation, preview)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (job_id, observation_horizon_mins) DO UPDATE
        SET created_at  = EXCLUDED.created_at,
            observation = EXCLUDED.observation,
            preview     = EXCLUDED.preview
        "#,
    )
    .bind(&new_activity.job_id)
    .bind(new_horizon)
    .bind(new_activity.created_at.to_sqlx())
    .bind(Json(new_activity.observation.clone()))
    .bind(new_activity.preview)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(true)
}

fn job_activity_from_row(row: &sqlx::postgres::PgRow) -> Result<JobActivity, sqlx::Error> {
    Ok(JobActivity {
        job_id: row.try_get("job_id")?,
        observation_horizon_mins: row.try_get::<i32, _>("observation_horizon_mins")? as u32,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        observation: row.try_get::<Json<Value>, _>("observation")?.0,
        preview: row.try_get("preview")?,
    })
}
