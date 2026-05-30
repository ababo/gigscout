use jiff::Timestamp;
use jiff_sqlx::ToSqlx;
use pgvector::HalfVector;
use serde_json::Value;
use sqlx::{PgPool, Row, types::Json};

#[derive(Debug)]
pub struct Feature {
    pub worker_id: String,
    pub target_id: String,
    pub created_at: Timestamp,
    pub value: FeatureValue,
}

#[derive(Debug)]
pub enum FeatureValue {
    Data(Value),
    Embedding1024(HalfVector),
}

pub async fn next_unfeatured_target(
    pool: &PgPool,
    table: &str,
    worker_id: &str,
) -> Result<Option<Value>, sqlx::Error> {
    let sql = format!(
        r#"
        SELECT row_to_json(t) AS row
        FROM {table} t
        WHERE NOT EXISTS (
            SELECT 1 FROM features f
            WHERE f.worker_id = $1 AND f.target_id = t.id::text
        )
        ORDER BY t.created_at DESC
        LIMIT 1
        "#
    );

    let row = sqlx::query(&sql)
        .bind(worker_id)
        .fetch_optional(pool)
        .await?;

    match row {
        Some(row) => Ok(Some(row.try_get::<Json<Value>, _>("row")?.0)),
        None => Ok(None),
    }
}

pub async fn insert_feature(pool: &PgPool, feature: &Feature) -> Result<(), sqlx::Error> {
    match &feature.value {
        FeatureValue::Data(data) => {
            sqlx::query(
                r#"
                INSERT INTO features (worker_id, target_id, created_at, data)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (worker_id, target_id) DO NOTHING
                "#,
            )
            .bind(&feature.worker_id)
            .bind(&feature.target_id)
            .bind(feature.created_at.to_sqlx())
            .bind(Json(data))
            .execute(pool)
            .await?;
        }
        FeatureValue::Embedding1024(embedding) => {
            sqlx::query(
                r#"
                INSERT INTO features (worker_id, target_id, created_at, embedding_1024)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (worker_id, target_id) DO NOTHING
                "#,
            )
            .bind(&feature.worker_id)
            .bind(&feature.target_id)
            .bind(feature.created_at.to_sqlx())
            .bind(embedding)
            .execute(pool)
            .await?;
        }
    }

    Ok(())
}
