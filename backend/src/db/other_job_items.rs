use sqlx::{PgPool, Postgres, Transaction};

pub async fn add_other_job_relation(
    pool: &PgPool,
    src_job_id: &str,
    dst_job_id: &str,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;

    ensure_root(&mut tx, src_job_id).await?;
    ensure_root(&mut tx, dst_job_id).await?;

    let root_src = find(&mut tx, src_job_id).await?;
    let root_dst = find(&mut tx, dst_job_id).await?;

    if root_src != root_dst {
        sqlx::query(
            r#"
            UPDATE other_job_items
            SET parent_job_id = $1
            WHERE job_id = $2
            "#,
        )
        .bind(&root_dst)
        .bind(&root_src)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(())
}

async fn ensure_root(
    tx: &mut Transaction<'_, Postgres>,
    job_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO other_job_items (job_id, parent_job_id)
        VALUES ($1, $1)
        ON CONFLICT (job_id) DO NOTHING
        "#,
    )
    .bind(job_id)
    .execute(&mut **tx)
    .await?;

    Ok(())
}

async fn find(
    tx: &mut Transaction<'_, Postgres>,
    job_id: &str,
) -> Result<String, sqlx::Error> {
    let mut current = job_id.to_string();
    let mut path: Vec<String> = Vec::new();

    loop {
        let row: (String, String) = sqlx::query_as(
            r#"
            SELECT job_id, parent_job_id
            FROM other_job_items
            WHERE job_id = $1
            "#,
        )
        .bind(&current)
        .fetch_one(&mut **tx)
        .await?;

        if row.0 == row.1 {
            for node in path {
                sqlx::query(
                    r#"
                    UPDATE other_job_items
                    SET parent_job_id = $1
                    WHERE job_id = $2
                    "#,
                )
                .bind(&current)
                .bind(&node)
                .execute(&mut **tx)
                .await?;
            }

            return Ok(current);
        }

        path.push(current);
        current = row.1;
    }
}
