use super::{UniquenessStatsConfig, WorkerError};
use crate::db::{
    compute_percentiles, get_uniqueness_stats, uniqueness_neighbor_count, upsert_uniqueness_stats,
};
use crate::error::ErrorChainDisplay;
use jiff::Timestamp;
use log::{error, info, warn};
use sqlx::PgPool;
use std::time::{Duration, Instant};

const UPDATE_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

pub async fn run(pool: PgPool, worker_name: String, config: UniquenessStatsConfig) {
    info!("worker \"{worker_name}\": started (uniqueness stats)");

    loop {
        match refresh_if_due(&pool, &worker_name, &config).await {
            Ok(true) => {}
            Ok(false) => {}
            Err(err) => error!(
                "worker \"{worker_name}\": refresh failed: {}",
                ErrorChainDisplay(&err)
            ),
        }
        tokio::time::sleep(UPDATE_INTERVAL).await;
    }
}

async fn refresh_if_due(
    pool: &PgPool,
    worker_name: &str,
    config: &UniquenessStatsConfig,
) -> Result<bool, WorkerError> {
    let embedder_worker_id = super::normalize_worker_id(&config.worker_id);
    let embedding_column = super::load_embedder_embedding_column(pool, &embedder_worker_id).await?;

    let stats = get_uniqueness_stats(pool, &embedder_worker_id)
        .await
        .map_err(WorkerError::Database)?;

    let needs_update = match stats {
        None => true,
        Some(stats) => {
            let age_secs = (Timestamp::now().as_second() - stats.updated_at.as_second()).max(0);
            age_secs >= UPDATE_INTERVAL.as_secs() as i64
        }
    };

    if !needs_update {
        return Ok(false);
    }

    let neighbor_count = uniqueness_neighbor_count(pool).await?;

    let started = Instant::now();
    let Some((p1, p99)) =
        compute_percentiles(pool, &embedder_worker_id, embedding_column, neighbor_count)
            .await
            .map_err(WorkerError::Database)?
    else {
        warn!(
            "worker \"{worker_name}\": uniqueness stats skipped embedder_worker_id={embedder_worker_id} reason=empty_corpus took {:?}",
            started.elapsed(),
        );
        return Ok(false);
    };

    let updated_at = Timestamp::now();
    upsert_uniqueness_stats(pool, &embedder_worker_id, p1, p99, updated_at)
        .await
        .map_err(WorkerError::Database)?;

    info!(
        "worker \"{worker_name}\": uniqueness stats updated embedder_worker_id={embedder_worker_id} neighbor_count={neighbor_count} p1={p1} p99={p99} took {:?}",
        started.elapsed(),
    );

    Ok(true)
}
