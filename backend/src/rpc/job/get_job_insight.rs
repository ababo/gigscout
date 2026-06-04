use super::{Insight, RpcState, error};
use crate::db;
use crate::worker;
use jsonrpsee::core::RpcResult;
use log::warn;
use serde::Serialize;
use serde_json::Value;

/// Settings row id; its JSON value must be the bare worker id from `worker.list` (e.g. `"scorer"`),
/// matching `features.worker_id` — not the `worker.{id}` settings key.
const SCORER_WORKER_ID_SETTING: &str = "insight.scorer_worker_id";
const EMBEDDER_WORKER_ID_SETTING: &str = "insight.embedder_worker_id";

#[derive(Clone, Serialize)]
pub(crate) struct JobInsight {
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bids: Option<Bids>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requirement_maturity: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope_risk: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub execution_feasibility: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uniqueness: Option<f64>,
}

#[derive(Clone, Serialize)]
pub(crate) struct Bids {
    pub min: f64,
    pub avg: f64,
    pub max: f64,
    pub observed_at: String,
}

pub(super) async fn handle_get_job_insight(state: &RpcState, id: String) -> RpcResult<Insight> {
    Ok(Insight {
        job: build_job_insight(state, &id).await?,
    })
}

/// Builds the job part of an insight, or `None` when the job does not exist.
/// Reused by work-history and future contract insight handlers.
pub(super) async fn build_job_insight(
    state: &RpcState,
    job_id: &str,
) -> RpcResult<Option<JobInsight>> {
    let scorer_worker_id = db::get_setting::<String>(&state.pool, SCORER_WORKER_ID_SETTING)
        .await
        .map_err(error::database_error)?
        .map(|id| normalize_worker_id(&id))
        .unwrap_or_default();

    let source = db::get_job_insight_source(&state.pool, job_id, &scorer_worker_id)
        .await
        .map_err(error::database_error)?;

    let Some(source) = source else {
        return Ok(None);
    };

    let title = source
        .data
        .get("job")
        .and_then(Value::as_object)
        .and_then(|job| job.get("title"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let bids = build_bids(source.observation.as_ref(), source.observed_at);

    let (requirement_maturity, scope_risk, execution_feasibility) =
        extract_scores(source.scorer_data.as_ref());

    let uniqueness = compute_job_uniqueness(state, job_id).await?;

    Ok(Some(JobInsight {
        title,
        bids,
        requirement_maturity,
        scope_risk,
        execution_feasibility,
        uniqueness,
    }))
}

async fn compute_job_uniqueness(state: &RpcState, job_id: &str) -> RpcResult<Option<f64>> {
    let embedder_worker_id = db::get_setting::<String>(&state.pool, EMBEDDER_WORKER_ID_SETTING)
        .await
        .map_err(error::database_error)?
        .map(|id| worker::normalize_worker_id(&id))
        .filter(|id| !id.is_empty());

    let Some(embedder_worker_id) = embedder_worker_id else {
        return Ok(None);
    };
    let embedding_column = match worker::load_embedder_embedding_column(
        &state.pool,
        &embedder_worker_id,
    )
    .await
    {
        Ok(column) => column,
        Err(err) => {
            warn!(
                "job insight uniqueness skipped job_id={job_id} embedder_worker_id={embedder_worker_id}: {err}"
            );
            return Ok(None);
        }
    };

    let neighbor_count = match db::uniqueness_neighbor_count(&state.pool).await {
        Ok(count) => count,
        Err(db::UniquenessNeighborCountError::Missing) => {
            warn!(
                "job insight uniqueness skipped job_id={job_id}: setting \"{}\" is not set",
                db::UNIQUENESS_NEIGHBOR_COUNT_SETTING
            );
            return Ok(None);
        }
        Err(db::UniquenessNeighborCountError::Database(err)) => {
            return Err(error::database_error(err));
        }
    };

    db::compute_uniqueness(
        &state.pool,
        job_id,
        &embedder_worker_id,
        embedding_column,
        neighbor_count,
    )
    .await
    .map_err(error::database_error)
}

/// Bare worker id for `features.worker_id` (strips a mistaken `worker.` prefix from settings).
fn normalize_worker_id(id: &str) -> String {
    id.strip_prefix("worker.").unwrap_or(id).to_string()
}

fn build_bids(observation: Option<&Value>, observed_at: Option<jiff::Timestamp>) -> Option<Bids> {
    let observation = observation?.as_object()?;
    let observed_at = observed_at?;

    let min = observation.get("bidLow").and_then(Value::as_f64)?;
    let avg = observation.get("bidAverage").and_then(Value::as_f64)?;
    let max = observation.get("bidHigh").and_then(Value::as_f64)?;

    Some(Bids {
        min,
        avg,
        max,
        observed_at: observed_at.to_string(),
    })
}

fn extract_scores(scorer_data: Option<&Value>) -> (Option<f64>, Option<f64>, Option<f64>) {
    let Some(scorer_data) = scorer_data.and_then(Value::as_object) else {
        return (None, None, None);
    };

    let score = |key: &str| scorer_data.get(key).and_then(Value::as_f64);

    (
        score("requirement_maturity"),
        score("scope_risk"),
        score("execution_feasibility"),
    )
}
