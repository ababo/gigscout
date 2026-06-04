# GigScout

Chrome extension and Rust backend for job discovery and insight on Upwork.

The extension extracts structured job and work-history data from Upwork pages and sends it to the backend over JSON-RPC. The backend stores jobs, activity observations, and worker-generated features (scores, embeddings).

## Chrome extension

```bash
cd chrome
npm install
npm run build
```

Load the unpacked extension from `chrome/dist` in Chrome.

Scripts:

- `npm run build` — generate JSON schemas and bundle the extension
- `npm run serve-config` — serve layout/schemas for the config updater (default `http://localhost:3001`)
- `npm test` — run Vitest tests

The background worker connects to the backend WebSocket (default `ws://127.0.0.1:3000`). Config (selectors, extraction schemas) is downloaded from the config base URL stored in extension storage.

## Backend

Rust service built with `jsonrpsee`.

### Run

```bash
DATABASE_URL=postgres://user:password@localhost:5432/gigscout \
  cargo run --manifest-path backend/Cargo.toml
```

The server listens on `127.0.0.1:3000` and supports JSON-RPC over HTTP and WebSocket. Database migrations run automatically on startup.

### HTTP

Submit a job:

```bash
curl -X POST http://127.0.0.1:3000 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"job.submit_job","params":{"id":"1","data":{"job":{"postedAt":"just now"}},"activity_observation":{}},"id":1}'
```

### WebSocket

```text
ws://127.0.0.1:3000
```

### Settings

Runtime configuration lives in the `settings` table (`id TEXT`, `value JSONB`).

```sql
-- Ages (in minutes) at which a job activity observation is recorded (bucketed by time since posted_at)
INSERT INTO settings (id, value) VALUES
('job.observation_horizon_mins', '[1, 5, 15, 60, 360, 1440, 4320, 10080, 43200]'::jsonb);

-- Bare worker ids from worker.list (e.g. "scorer", "embedder"), matching features.worker_id
INSERT INTO settings (id, value) VALUES
('insight.scorer_worker_id', '"scorer"'::jsonb),
('insight.embedder_worker_id', '"embedder"'::jsonb),
('insight.uniqueness_neighbor_count', '5'::jsonb);

-- Uniqueness stats worker: each instance declares which embedder it maintains stats for
INSERT INTO settings (id, value) VALUES
('worker.embedder_uniqueness_stats', '{"type":"uniqueness_stats","worker_id":"embedder"}'::jsonb);
```

Worker configs use the `worker.{id}` settings key (e.g. `worker.scorer`); feature rows use the bare id (`scorer`). Insight uses `insight.scorer_worker_id` and `insight.embedder_worker_id` to select which feature rows and uniqueness stats to show. `insight.uniqueness_neighbor_count` (required) sets how many nearest embedding neighbors are used for uniqueness scoring and percentile calibration (clamped 1–100); use a smaller value when the embedder corpus is small. After changing it, let the uniqueness stats worker refresh p1/p99. Include `embedder_uniqueness_stats` in `worker.list` alongside `scorer` and `embedder`; you can run multiple uniqueness stats workers (each with its own `worker.{id}` config and `worker_id` field).

**Existing database:** add the table and settings manually:

```sql
CREATE TABLE IF NOT EXISTS uniqueness_stats (
    worker_id TEXT PRIMARY KEY,
    p1 DOUBLE PRECISION NOT NULL,
    p99 DOUBLE PRECISION NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

INSERT INTO settings (id, value) VALUES
  ('insight.embedder_worker_id', '"embedder"'::jsonb),
  ('worker.embedder_uniqueness_stats', '{"type":"uniqueness_stats","worker_id":"embedder"}'::jsonb)
ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value;
-- Also append "embedder_uniqueness_stats" to worker.list

### Workers

Worker configs are written in Nickel under `backend/workers/`. To export a worker config as JSON for the `worker.<id>` setting:

```bash
nickel export --format json backend/workers/<worker_id>.ncl
# e.g.
nickel export --format json backend/workers/scorer.ncl
nickel export --format json backend/workers/embedder_uniqueness_stats.ncl
```

The `embedder_uniqueness_stats` worker recomputes global p1/p99 percentiles once per day from embedder features and stores them in `uniqueness_stats`. Job insight includes a per-job `uniqueness` score computed on the fly from those stats.

Test an Ollama worker against sample input:

```bash
backend/workers/test-ollama.sh backend/workers/<worker_id>.ncl <data>.json
```

`test-ollama.sh` options:

- `-m, --mode <mode>` — `generate` (default) or `embedding`. `embedding` calls `/api/embeddings` and prints the vector; `generate` calls `/api/generate` and prints the response text.
- `-s, --show-request` — print the assembled JSON request payload (stderr) before the call.
- `-h, --help` — show usage.

Example (embedding mode, printing the request first):

```bash
backend/workers/test-ollama.sh -s -m embedding backend/workers/embedder.ncl $HOME/Desktop/job.json
```
