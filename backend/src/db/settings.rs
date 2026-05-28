use serde::de::DeserializeOwned;
use sqlx::{PgPool, Row, types::Json};

pub async fn get_setting<T>(pool: &PgPool, id: &str) -> Result<Option<T>, sqlx::Error>
where
    T: DeserializeOwned,
{
    let row = sqlx::query(
        r#"
        SELECT value
        FROM settings
        WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    let value = row.try_get::<Json<T>, _>("value")?.0;
    Ok(Some(value))
}
