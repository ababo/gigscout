use sqlx::{PgPool, Postgres, Transaction};

pub async fn add_other_job_relation(
    pool: &PgPool,
    src_job_id: &str,
    dst_job_id: &str,
) -> Result<bool, sqlx::Error> {
    let mut modified = false;
    let mut tx = pool.begin().await?;

    modified |= ensure_root(&mut tx, src_job_id).await?;
    modified |= ensure_root(&mut tx, dst_job_id).await?;

    let (root_src, find_modified_src) = find(&mut tx, src_job_id).await?;
    modified |= find_modified_src;

    let (root_dst, find_modified_dst) = find(&mut tx, dst_job_id).await?;
    modified |= find_modified_dst;

    if root_src != root_dst {
        let result = sqlx::query(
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
        modified |= result.rows_affected() > 0;
    }

    tx.commit().await?;
    Ok(modified)
}

async fn ensure_root(
    tx: &mut Transaction<'_, Postgres>,
    job_id: &str,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        r#"
        INSERT INTO other_job_items (job_id, parent_job_id)
        VALUES ($1, $1)
        ON CONFLICT (job_id) DO NOTHING
        "#,
    )
    .bind(job_id)
    .execute(&mut **tx)
    .await?;

    Ok(result.rows_affected() > 0)
}

async fn find(
    tx: &mut Transaction<'_, Postgres>,
    job_id: &str,
) -> Result<(String, bool), sqlx::Error> {
    let mut current = job_id.to_string();
    let mut path: Vec<String> = Vec::new();
    let mut modified = false;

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
                let result = sqlx::query(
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
                modified |= result.rows_affected() > 0;
            }

            return Ok((current, modified));
        }

        path.push(current);
        current = row.1;
    }
}
