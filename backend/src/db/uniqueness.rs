use jiff::Timestamp;
use jiff_sqlx::Timestamp as SqlxTimestamp;
use jiff_sqlx::ToSqlx;
use log::info;
use sqlx::{PgPool, Row};
use thiserror::Error;

#[derive(Debug)]
#[allow(dead_code)]
pub struct UniquenessStats {
    pub worker_id: String,
    pub p1: f64,
    pub p99: f64,
    pub updated_at: Timestamp,
}

#[derive(Debug, Error)]
#[error("unknown embedding column: {0}")]
pub struct UnknownEmbeddingColumnError(pub String);

impl From<UnknownEmbeddingColumnError> for sqlx::Error {
    fn from(err: UnknownEmbeddingColumnError) -> Self {
        sqlx::Error::Protocol(err.to_string())
    }
}

/// Validates an embedding column name from embedder worker config before SQL interpolation.
pub fn embedding_column(name: &str) -> Result<&'static str, UnknownEmbeddingColumnError> {
    match name {
        "embedding_1024" => Ok("embedding_1024"),
        _ => Err(UnknownEmbeddingColumnError(name.to_string())),
    }
}

pub async fn get_uniqueness_stats(
    pool: &PgPool,
    worker_id: &str,
) -> Result<Option<UniquenessStats>, sqlx::Error> {
    let row = sqlx::query(
        r#"
        SELECT worker_id, p1, p99, updated_at
        FROM uniqueness_stats
        WHERE worker_id = $1
        "#,
    )
    .bind(worker_id)
    .fetch_optional(pool)
    .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    Ok(Some(UniquenessStats {
        worker_id: row.try_get("worker_id")?,
        p1: row.try_get("p1")?,
        p99: row.try_get("p99")?,
        updated_at: row.try_get::<SqlxTimestamp, _>("updated_at")?.to_jiff(),
    }))
}

pub async fn upsert_uniqueness_stats(
    pool: &PgPool,
    worker_id: &str,
    p1: f64,
    p99: f64,
    updated_at: Timestamp,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO uniqueness_stats (worker_id, p1, p99, updated_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (worker_id) DO UPDATE
        SET p1 = EXCLUDED.p1,
            p99 = EXCLUDED.p99,
            updated_at = EXCLUDED.updated_at
        "#,
    )
    .bind(worker_id)
    .bind(p1)
    .bind(p99)
    .bind(updated_at.to_sqlx())
    .execute(pool)
    .await?;

    Ok(())
}

pub async fn compute_percentiles(
    pool: &PgPool,
    worker_id: &str,
    column_name: &str,
) -> Result<Option<(f64, f64)>, sqlx::Error> {
    let col = embedding_column(column_name)?;

    let sql = format!(
        r#"
        WITH neighbors AS (
            SELECT
                a.target_id,
                f.d
            FROM features a
            CROSS JOIN LATERAL (
                SELECT (a."{col}" <=> f_inner."{col}") AS d
                FROM features f_inner
                WHERE f_inner.worker_id = $1
                  AND f_inner.target_id <> a.target_id
                  AND f_inner."{col}" IS NOT NULL
                ORDER BY d
                LIMIT 10
            ) f
            WHERE a.worker_id = $1
              AND a."{col}" IS NOT NULL
        ),
        scored AS (
            SELECT
                target_id,
                AVG(EXP(-10 * d)) AS s
            FROM neighbors
            GROUP BY target_id
        ),
        bounds AS (
            SELECT
                percentile_cont(0.01) WITHIN GROUP (ORDER BY s) AS p1,
                percentile_cont(0.99) WITHIN GROUP (ORDER BY s) AS p99
            FROM scored
        )
        SELECT
            bounds.p1,
            bounds.p99,
            (
                SELECT s.target_id
                FROM scored s
                CROSS JOIN bounds b
                ORDER BY ABS(s.s - b.p1), s.target_id
                LIMIT 1
            ) AS p1_target_id,
            (
                SELECT s.target_id
                FROM scored s
                CROSS JOIN bounds b
                ORDER BY ABS(s.s - b.p99), s.target_id
                LIMIT 1
            ) AS p99_target_id
        FROM bounds
        "#
    );

    let row = sqlx::query(&sql)
        .bind(worker_id)
        .fetch_optional(pool)
        .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    let p1: Option<f64> = row.try_get("p1")?;
    let p99: Option<f64> = row.try_get("p99")?;
    let p1_target_id: Option<String> = row.try_get("p1_target_id")?;
    let p99_target_id: Option<String> = row.try_get("p99_target_id")?;

    match (p1, p99) {
        (Some(p1), Some(p99)) => {
            info!(
                "compute_percentiles worker_id={worker_id} p1={p1} p99={p99} \
                 p1_target_id={} p99_target_id={}",
                p1_target_id.as_deref().unwrap_or("none"),
                p99_target_id.as_deref().unwrap_or("none"),
            );
            Ok(Some((p1, p99)))
        }
        _ => Ok(None),
    }
}

pub async fn compute_uniqueness(
    pool: &PgPool,
    target_id: &str,
    worker_id: &str,
    column_name: &str,
) -> Result<Option<f64>, sqlx::Error> {
    let col = embedding_column(column_name)?;

    let sql = format!(
        r#"
        WITH target AS (
            SELECT "{col}"
            FROM features
            WHERE worker_id = $2
              AND target_id = $1
        ),
        top_neighbors AS (
            SELECT
                (f."{col}" <=> t."{col}") AS d
            FROM features f
            CROSS JOIN target t
            WHERE f.worker_id = $2
              AND f.target_id <> $1
              AND f."{col}" IS NOT NULL
            ORDER BY (f."{col}" <=> t."{col}")
            LIMIT 10
        ),
        score AS (
            SELECT AVG(EXP(-10 * d)) AS s
            FROM top_neighbors
        ),
        stats AS (
            SELECT p1, p99
            FROM uniqueness_stats
            WHERE worker_id = $2
        ),
        norm AS (
            SELECT
                (score.s - stats.p1) / NULLIF((stats.p99 - stats.p1), 0) AS x
            FROM score
            CROSS JOIN stats
        )
        SELECT
            1 - LEAST(1, GREATEST(0, x)) AS uniqueness_score
        FROM norm
        "#
    );

    let row = sqlx::query(&sql)
        .bind(target_id)
        .bind(worker_id)
        .fetch_optional(pool)
        .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    row.try_get("uniqueness_score")
}
