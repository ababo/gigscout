use super::{RpcState, error};
use crate::db;
use jiff::{SignedDuration, Timestamp};
use jsonrpsee::core::RpcResult;
use log::{debug, info, warn};
use serde_json::Value;

const OBSERVATION_HORIZON_SETTING: &str = "job.observation_horizon_mins";

pub(super) async fn handle_submit_job(
    state: &RpcState,
    id: String,
    data: Value,
    activity_observation: Value,
    preview: Option<bool>,
) -> RpcResult<db::Job> {
    let preview = preview.unwrap_or(false);

    let posted_at_text = data
        .get("job")
        .and_then(Value::as_object)
        .and_then(|job| job.get("postedAt"))
        .and_then(Value::as_str)
        .ok_or_else(|| error::invalid_params("missing data.job.postedAt"))?;
    let age_secs = parse_posted_at_age_secs(posted_at_text).ok_or_else(|| {
        warn!("invalid data.job.postedAt value ({:?})", posted_at_text);
        error::invalid_params("invalid data.job.postedAt")
    })?;

    let now = Timestamp::now();
    let posted_at = now
        .checked_sub(SignedDuration::from_secs(age_secs))
        .map_err(|_| error::invalid_params("data.job.postedAt too far in the past"))?;

    let job = db::Job {
        id: id.clone(),
        created_at: now,
        posted_at,
        data,
        preview,
    };

    let mutated_job = db::upsert_job(&state.pool, &job, |existing| {
        let upgrade = match existing {
            None => true,
            Some(e) => e.preview && !job.preview,
        };
        upgrade.then_some(job.clone())
    })
    .await
    .map_err(error::database_error)?;
    if mutated_job {
        info!("job.submit_job mutated id={id} preview={preview}");
    }

    let horizons = db::get_setting::<Vec<u32>>(&state.pool, OBSERVATION_HORIZON_SETTING)
        .await
        .map_err(error::database_error)?;
    let Some(horizons) = horizons else {
        info!(
            "job.submit_job activity skipped job_id={} reason=setting_missing setting_id={OBSERVATION_HORIZON_SETTING}",
            job.id,
        );
        return Ok(job);
    };
    if horizons.is_empty() {
        info!(
            "job.submit_job activity skipped job_id={} reason=setting_empty setting_id={OBSERVATION_HORIZON_SETTING}",
            job.id,
        );
        return Ok(job);
    }

    let age_seconds = (now.as_second() - job.posted_at.as_second()).max(0);
    let age_mins = (age_seconds / 60) as u32;
    debug!(
        "job.submit_job activity horizons job_id={} age_mins={age_mins} (since posted_at) horizons={horizons:?}",
        job.id,
    );
    let maybe_horizon = horizons.iter().copied().filter(|h| *h <= age_mins).max();
    let Some(observation_horizon_mins) = maybe_horizon else {
        info!(
            "job.submit_job activity skipped job_id={} reason=no_matching_horizon age_mins={age_mins} horizons={horizons:?}",
            job.id,
        );
        return Ok(job);
    };

    let activity = db::JobActivity {
        job_id: id.clone(),
        observation_horizon_mins,
        created_at: now,
        observation: activity_observation,
        preview,
    };
    let mutated_activity = db::upsert_job_activity(&state.pool, &activity, |existing| {
        let upgrade = match existing {
            None => true,
            Some(e) => {
                !activity.preview
                    && (e.preview || (!has_bids(&e.observation) && has_bids(&activity.observation)))
            }
        };
        upgrade.then_some(activity.clone())
    })
    .await
    .map_err(error::database_error)?;
    if mutated_activity {
        info!(
            "job.submit_job activity mutated job_id={} horizon_mins={observation_horizon_mins} preview={preview}",
            job.id,
        );
    } else {
        info!(
            "job.submit_job activity skipped job_id={} reason=lower_priority horizon_mins={observation_horizon_mins}",
            job.id,
        );
    }

    info!(
        "job.submit_job done job_id={} job_mutated={mutated_job} preview={preview} activity_horizon_mins={observation_horizon_mins} activity_mutated={mutated_activity}",
        job.id,
    );
    Ok(job)
}

fn has_bids(observation: &Value) -> bool {
    observation
        .as_object()
        .map(|obj| {
            obj.contains_key("bidHigh")
                || obj.contains_key("bidAverage")
                || obj.contains_key("bidLow")
        })
        .unwrap_or(false)
}

/// Age in seconds since posting. Uses fixed-length units so it can be subtracted from [`Timestamp`].
fn parse_posted_at_age_secs(input: &str) -> Option<i64> {
    const SECS_PER_SECOND: i64 = 1;
    const SECS_PER_MINUTE: i64 = 60;
    const SECS_PER_HOUR: i64 = 60 * SECS_PER_MINUTE;
    const SECS_PER_DAY: i64 = 24 * SECS_PER_HOUR;
    const SECS_PER_WEEK: i64 = 7 * SECS_PER_DAY;
    const SECS_PER_MONTH: i64 = 30 * SECS_PER_DAY;
    const SECS_PER_QUARTER: i64 = 3 * SECS_PER_MONTH;
    const SECS_PER_YEAR: i64 = 365 * SECS_PER_DAY;

    let value = input.trim().to_lowercase();
    if value == "just now" {
        return Some(0);
    }
    if value == "yesterday" {
        return Some(SECS_PER_DAY);
    }
    if let Some(secs) = parse_last_unit_age_secs(&value) {
        return Some(secs);
    }

    let mut parts = value.split_whitespace();
    let amount = parts.next()?.parse::<i64>().ok()?;
    let unit = parts.next()?;
    let ago = parts.next()?;
    if ago != "ago" || parts.next().is_some() {
        return None;
    }

    let secs_per_unit = match unit {
        "second" | "seconds" => SECS_PER_SECOND,
        "minute" | "minutes" => SECS_PER_MINUTE,
        "hour" | "hours" => SECS_PER_HOUR,
        "day" | "days" => SECS_PER_DAY,
        "week" | "weeks" => SECS_PER_WEEK,
        "month" | "months" => SECS_PER_MONTH,
        "quarter" | "quarters" => SECS_PER_QUARTER,
        "year" | "years" => SECS_PER_YEAR,
        _ => return None,
    };
    amount.checked_mul(secs_per_unit)
}

/// Upwork-style phrases such as "last week" (one unit ago, no numeric prefix).
fn parse_last_unit_age_secs(value: &str) -> Option<i64> {
    const SECS_PER_SECOND: i64 = 1;
    const SECS_PER_MINUTE: i64 = 60;
    const SECS_PER_HOUR: i64 = 60 * SECS_PER_MINUTE;
    const SECS_PER_DAY: i64 = 24 * SECS_PER_HOUR;
    const SECS_PER_WEEK: i64 = 7 * SECS_PER_DAY;
    const SECS_PER_MONTH: i64 = 30 * SECS_PER_DAY;
    const SECS_PER_QUARTER: i64 = 3 * SECS_PER_MONTH;
    const SECS_PER_YEAR: i64 = 365 * SECS_PER_DAY;

    let mut parts = value.split_whitespace();
    if parts.next()? != "last" {
        return None;
    }
    let unit = parts.next()?;
    if parts.next().is_some() {
        return None;
    }

    match unit {
        "second" | "seconds" => Some(SECS_PER_SECOND),
        "minute" | "minutes" => Some(SECS_PER_MINUTE),
        "hour" | "hours" => Some(SECS_PER_HOUR),
        "day" | "days" => Some(SECS_PER_DAY),
        "week" | "weeks" => Some(SECS_PER_WEEK),
        "month" | "months" => Some(SECS_PER_MONTH),
        "quarter" | "quarters" => Some(SECS_PER_QUARTER),
        "year" | "years" => Some(SECS_PER_YEAR),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::parse_posted_at_age_secs;

    #[test]
    fn posted_at_last_week() {
        assert_eq!(
            parse_posted_at_age_secs("last week"),
            Some(7 * 24 * 60 * 60)
        );
    }

    #[test]
    fn posted_at_phrases() {
        assert_eq!(parse_posted_at_age_secs("just now"), Some(0));
        assert_eq!(parse_posted_at_age_secs("yesterday"), Some(24 * 60 * 60));
        assert_eq!(parse_posted_at_age_secs("10 seconds ago"), Some(10));
        assert_eq!(parse_posted_at_age_secs("1 minute ago"), Some(60));
        assert_eq!(
            parse_posted_at_age_secs("5 days ago"),
            Some(5 * 24 * 60 * 60)
        );
        assert_eq!(
            parse_posted_at_age_secs("3 quarters ago"),
            Some(3 * 3 * 30 * 24 * 60 * 60)
        );
        assert_eq!(
            parse_posted_at_age_secs("last month"),
            Some(30 * 24 * 60 * 60)
        );
        assert_eq!(
            parse_posted_at_age_secs("last quarter"),
            Some(3 * 30 * 24 * 60 * 60)
        );
    }

    #[test]
    fn posted_at_rejects_unknown() {
        assert_eq!(parse_posted_at_age_secs("last week ago"), None);
        assert_eq!(parse_posted_at_age_secs("recently"), None);
    }
}
