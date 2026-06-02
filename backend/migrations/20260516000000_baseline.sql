CREATE OR REPLACE FUNCTION set_modified_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.modified_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    posted_at TIMESTAMPTZ NOT NULL,
    data JSONB NOT NULL
);

CREATE TABLE work_history_items (
    fingerprint BIGINT PRIMARY KEY,
    job TEXT NOT NULL,
    freelancer_id TEXT,
    is_job_hidden BOOLEAN NOT NULL,
    data JSONB NOT NULL
);

CREATE TABLE other_job_items (
    job_id TEXT PRIMARY KEY,
    parent_job_id TEXT NOT NULL
);

CREATE TABLE settings (
    id TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER settings_set_modified_at
    BEFORE UPDATE ON settings
    FOR EACH ROW
    EXECUTE FUNCTION set_modified_at();

CREATE TABLE job_activities (
    job_id TEXT NOT NULL REFERENCES jobs(id),
    observation_horizon_mins INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    observation JSONB NOT NULL,
    PRIMARY KEY (job_id, observation_horizon_mins)
);

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE features (
    worker_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    data JSONB,
    embedding_1024 halfvec(1024),
    PRIMARY KEY (worker_id, target_id)
);

CREATE TABLE uniqueness_stats (
    worker_id TEXT PRIMARY KEY,
    p1 DOUBLE PRECISION NOT NULL,
    p99 DOUBLE PRECISION NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);
