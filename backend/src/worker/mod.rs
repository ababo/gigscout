mod ollama;

use crate::db::get_setting;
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
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkerConfig {
    Ollama(OllamaConfig),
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
            WorkerConfig::Ollama(ollama_config) => {
                let pool = pool.clone();
                tokio::spawn(async move {
                    // Features and insight lookups use the bare id from worker.list (e.g. "scorer").
                    ollama::run(pool, id, ollama_config).await;
                });
            }
        }
    }
}
