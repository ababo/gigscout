CREATE TABLE jobs (
    id BIGINT PRIMARY KEY,
    created TIMESTAMPTZ NOT NULL,
    observed_data JSONB NOT NULL
);
