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

-- Bare worker id from worker.list (e.g. "scorer"), matching features.worker_id
INSERT INTO settings (id, value) VALUES
('insight.scorer_worker_id', '"scorer"'::jsonb);
```

Worker configs use the `worker.{id}` settings key (e.g. `worker.scorer`); feature rows use the bare id (`scorer`).

### Workers

Worker configs are written in Nickel under `backend/workers/`. To export a worker config as JSON for the `worker.<id>` setting:

```bash
nickel export --format json backend/workers/<worker_id>.ncl
# e.g.
nickel export --format json backend/workers/scorer.ncl
```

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
