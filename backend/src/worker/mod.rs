mod ollama;
mod uniqueness_stats;

use crate::db::{self, UniquenessNeighborCountError, UnknownEmbeddingColumnError, get_setting};
use log::{error, info};
use serde::Deserialize;
use sqlx::PgPool;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum WorkerError {
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("template error: {0}")]
    Template(#[from] minijinja::Error),
    #[error("http error: {0}")]
    Http(#[from] reqwest::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("target row has no \"id\" field")]
    MissingTargetId,
    #[error("ollama response missing string \"response\" field")]
    MissingResponseField,
    #[error("ollama response missing array \"embedding\" field")]
    MissingEmbeddingField,
    #[error("ollama embedding element is not a number")]
    InvalidEmbeddingElement,
    #[error("unknown embedding field: {0}")]
    UnknownEmbeddingField(String),
    #[error("ollama request must be a JSON object")]
    RequestNotObject,
    #[error("embedder worker \"{0}\" is missing or not configured for embeddings")]
    InvalidEmbedderConfig(String),
    #[error("worker \"{0}\" setting is missing")]
    MissingWorkerConfig(String),
    #[error("worker \"{0}\" is not an ollama worker")]
    NotOllamaWorker(String),
    #[error(transparent)]
    UniquenessNeighborCount(#[from] UniquenessNeighborCountError),
}

impl From<UnknownEmbeddingColumnError> for WorkerError {
    fn from(err: UnknownEmbeddingColumnError) -> Self {
        WorkerError::UnknownEmbeddingField(err.0)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum WorkerConfig {
    Ollama(OllamaConfig),
    UniquenessStats(UniquenessStatsConfig),
}

#[derive(Clone, Debug, Deserialize)]
pub struct UniquenessStatsConfig {
    pub worker_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetObject {
    Jobs,
}

impl TargetObject {
    fn table(&self) -> &'static str {
        match self {
            TargetObject::Jobs => "jobs",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct OllamaConfig {
    pub url: String,
    #[serde(default)]
    pub auth_bearer: Option<String>,
    pub request: serde_json::Value,
    pub prompt_template: String,
    pub target: TargetObject,
    /// When `None`, the worker runs in generation mode.
    #[serde(default)]
    pub embedding_field: Option<String>,
    pub poll_interval_ms: i64,
}

pub(crate) fn normalize_worker_id(id: &str) -> String {
    id.strip_prefix("worker.").unwrap_or(id).to_string()
}

pub(crate) async fn load_ollama_config(
    pool: &PgPool,
    worker_id: &str,
) -> Result<OllamaConfig, WorkerError> {
    let setting_key = format!("worker.{worker_id}");
    let config = get_setting::<WorkerConfig>(pool, &setting_key)
        .await
        .map_err(WorkerError::Database)?;
    match config {
        Some(WorkerConfig::Ollama(cfg)) => Ok(cfg),
        Some(_) => Err(WorkerError::NotOllamaWorker(worker_id.to_string())),
        None => Err(WorkerError::MissingWorkerConfig(worker_id.to_string())),
    }
}

pub(crate) async fn load_embedder_embedding_column(
    pool: &PgPool,
    embedder_worker_id: &str,
) -> Result<&'static str, WorkerError> {
    let setting_key = format!("worker.{embedder_worker_id}");
    let config = get_setting::<WorkerConfig>(pool, &setting_key)
        .await
        .map_err(WorkerError::Database)?;

    let Some(WorkerConfig::Ollama(ollama)) = config else {
        return Err(WorkerError::InvalidEmbedderConfig(
            embedder_worker_id.to_string(),
        ));
    };

    let Some(field) = ollama.embedding_field else {
        return Err(WorkerError::InvalidEmbedderConfig(
            embedder_worker_id.to_string(),
        ));
    };

    db::embedding_column(&field).map_err(Into::into)
}

pub async fn spawn_all(pool: PgPool) {
    let list = match get_setting::<Vec<String>>(&pool, "worker.list").await {
        Ok(Some(list)) => list,
        Ok(None) => {
            info!("no \"worker.list\" setting found; no workers started");
            return;
        }
        Err(err) => {
            error!("failed to read \"worker.list\" setting: {err}");
            return;
        }
    };

    for id in list {
        let setting_key = format!("worker.{id}");
        let config = match get_setting::<WorkerConfig>(&pool, &setting_key).await {
            Ok(Some(config)) => config,
            Ok(None) => {
                error!(
                    "worker \"{id}\" listed in \"worker.list\" but setting \"{setting_key}\" is missing"
                );
                continue;
            }
            Err(err) => {
                error!("failed to read worker setting \"{setting_key}\": {err}");
                continue;
            }
        };

        match config {
            WorkerConfig::Ollama(_) => {
                let pool = pool.clone();
                tokio::spawn(async move {
                    ollama::run(pool, id).await;
                });
            }
            WorkerConfig::UniquenessStats(uniqueness_config) => {
                let pool = pool.clone();
                tokio::spawn(async move {
                    uniqueness_stats::run(pool, id, uniqueness_config).await;
                });
            }
        }
    }
}
