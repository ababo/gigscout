CREATE OR REPLACE FUNCTION set_modified_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.modified_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    observed_data JSONB NOT NULL
);

CREATE TRIGGER jobs_set_modified_at
    BEFORE UPDATE ON jobs
    FOR EACH ROW
    EXECUTE FUNCTION set_modified_at();

CREATE TABLE work_history_items (
    fingerprint BIGINT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    job TEXT NOT NULL,
    freelancer_id TEXT,
    is_job_hidden BOOLEAN NOT NULL,
    observed_data JSONB NOT NULL
);

CREATE TRIGGER work_history_items_set_modified_at
    BEFORE UPDATE ON work_history_items
    FOR EACH ROW
    EXECUTE FUNCTION set_modified_at();

CREATE TABLE other_job_items (
    job_id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    parent_job_id TEXT NOT NULL
);

CREATE TRIGGER other_job_items_set_modified_at
    BEFORE UPDATE ON other_job_items
    FOR EACH ROW
    EXECUTE FUNCTION set_modified_at();
