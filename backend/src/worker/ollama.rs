use super::{OllamaConfig, WorkerError};
use crate::db::{self, Feature, FeatureValue};
use jiff::Timestamp;
use log::{error, info};
use pgvector::HalfVector;
use serde_json::Value;
use sqlx::PgPool;
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
enum Mode {
    Generate,
    Embed,
}

impl Mode {
    fn path(self) -> &'static str {
        match self {
            Mode::Generate => "/api/generate",
            Mode::Embed => "/api/embeddings",
        }
    }
}

pub async fn run(pool: PgPool, worker_id: String) {
    let client = reqwest::Client::new();
    let mut interval = Duration::ZERO;

    info!("worker \"{worker_id}\": started");

    loop {
        let config = match super::load_ollama_config(&pool, &worker_id).await {
            Ok(config) => {
                interval = Duration::from_millis(config.poll_interval_ms.max(0) as u64);
                config
            }
            Err(err) => {
                error!("worker \"{worker_id}\": config reload failed: {err}");
                tokio::time::sleep(interval).await;
                continue;
            }
        };

        let table = config.target.table();

        match tick(&pool, &client, &worker_id, &config, table).await {
            Ok(true) => continue,
            Ok(false) => {}
            Err(err) => error!("worker \"{worker_id}\": {err}"),
        }
        tokio::time::sleep(interval).await;
    }
}

async fn tick(
    pool: &PgPool,
    client: &reqwest::Client,
    worker_id: &str,
    config: &OllamaConfig,
    table: &str,
) -> Result<bool, WorkerError> {
    let started = Instant::now();
    let Some(target) = db::next_unfeatured_target(pool, table, worker_id).await? else {
        return Ok(false);
    };

    let target_id = match target.get("id") {
        Some(Value::String(id)) => id.clone(),
        Some(other) => other.to_string(),
        None => return Err(WorkerError::MissingTargetId),
    };

    let mode = match config.embedding_field.as_deref() {
        None => Mode::Generate,
        Some(field) => {
            db::embedding_column(field)?;
            Mode::Embed
        }
    };
    let endpoint = format!("{}{}", config.url.trim_end_matches('/'), mode.path());

    let env = minijinja::Environment::new();
    let prompt = env.render_str(&config.prompt_template, &target)?;

    let mut request_body = config.request.clone();
    let object = request_body
        .as_object_mut()
        .ok_or(WorkerError::RequestNotObject)?;
    object.insert("prompt".to_string(), Value::String(prompt));

    let mut request = client.post(&endpoint).json(&request_body);
    if let Some(token) = &config.auth_bearer {
        request = request.bearer_auth(token);
    }

    let payload: Value = request.send().await?.error_for_status()?.json().await?;

    let value = match mode {
        Mode::Embed => {
            let embedding = extract_embedding(&payload)?;
            FeatureValue::Embedding1024(HalfVector::from_f32_slice(&embedding))
        }
        Mode::Generate => {
            let text = payload
                .get("response")
                .and_then(Value::as_str)
                .ok_or(WorkerError::MissingResponseField)?;
            FeatureValue::Data(serde_json::from_str(text)?)
        }
    };

    let column = match &value {
        FeatureValue::Data(_) => "data",
        FeatureValue::Embedding1024(_) => "embedding_1024",
    };

    let feature = Feature {
        worker_id: worker_id.to_string(),
        target_id,
        created_at: Timestamp::now(),
        value,
    };

    db::insert_feature(pool, &feature).await?;
    info!(
        "worker \"{worker_id}\": added feature column \"{column}\" for target_id \"{}\" took {:?}",
        feature.target_id,
        started.elapsed(),
    );

    Ok(true)
}

fn extract_embedding(payload: &Value) -> Result<Vec<f32>, WorkerError> {
    let array = payload
        .get("embedding")
        .and_then(Value::as_array)
        .ok_or(WorkerError::MissingEmbeddingField)?;

    let mut embedding = Vec::with_capacity(array.len());
    for element in array {
        let value = element
            .as_f64()
            .ok_or(WorkerError::InvalidEmbeddingElement)?;
        embedding.push(value as f32);
    }

    Ok(embedding)
}
