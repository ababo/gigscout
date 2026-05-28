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
}

pub async fn get_or_insert_job_activity(
    pool: &PgPool,
    activity: &mut JobActivity,
) -> Result<bool, sqlx::Error> {
    let horizon = i32::try_from(activity.observation_horizon_mins).map_err(|_| {
        sqlx::Error::Protocol("observation_horizon_mins exceeds i32 range".into())
    })?;
    let row = sqlx::query(
        r#"
        WITH inserted AS (
            INSERT INTO job_activities (job_id, observation_horizon_mins, created_at, observation)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (job_id, observation_horizon_mins) DO NOTHING
            RETURNING job_id, observation_horizon_mins, created_at, observation, TRUE AS inserted
        )
        SELECT job_id, observation_horizon_mins, created_at, observation, inserted
        FROM inserted
        UNION ALL
        SELECT job_activities.job_id, job_activities.observation_horizon_mins, job_activities.created_at, job_activities.observation, FALSE AS inserted
        FROM job_activities
        WHERE job_activities.job_id = $1
          AND job_activities.observation_horizon_mins = $2
          AND NOT EXISTS (SELECT 1 FROM inserted)
        "#,
    )
    .bind(&activity.job_id)
    .bind(horizon)
    .bind(activity.created_at.to_sqlx())
    .bind(Json(activity.observation.clone()))
    .fetch_one(pool)
    .await?;

    *activity = job_activity_from_row(&row)?;
    row.try_get("inserted")
}

fn job_activity_from_row(row: &sqlx::postgres::PgRow) -> Result<JobActivity, sqlx::Error> {
    Ok(JobActivity {
        job_id: row.try_get("job_id")?,
        observation_horizon_mins: row.try_get::<i32, _>("observation_horizon_mins")? as u32,
        created_at: row.try_get::<SqlxTimestamp, _>("created_at")?.to_jiff(),
        observation: row.try_get::<Json<Value>, _>("observation")?.0,
    })
}
