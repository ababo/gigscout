# GigScout Backend

Rust backend service built with `jsonrpsee`.

## Run

```bash
DATABASE_URL=postgres://user:password@localhost:5432/gigscout \
  cargo run --manifest-path backend/Cargo.toml
```

The server listens on `127.0.0.1:3000` and supports JSON-RPC over both HTTP and WebSocket.
Database migrations run automatically on startup.
Job IDs are stored as PostgreSQL `BIGINT`, so IDs must fit in the signed 64-bit range.

## HTTP

Submit a job:

```bash
curl -X POST http://127.0.0.1:3000 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"job.submit_job","params":{"id":"1","data":{"job":{"postedAt":"just now"}},"activity_observation":{}},"id":1}'
```

## WebSocket

Connect a JSON-RPC WebSocket client to:

```text
ws://127.0.0.1:3000
```

## Settings

Runtime configuration lives in the `settings` table (`id TEXT`, `value JSONB`).
Typical settings:

```sql
-- Ages (in minutes) at which a job activity observation is recorded
INSERT INTO settings (id, value) VALUES
('job.observation_horizon_mins', '[1, 5, 15, 60, 360, 1440, 4320, 10080, 43200]'::jsonb);
```

## Workers

Worker configs are written in Nickel under `backend/workers/`. To generate an
Ollama worker config as JSON (to store in the `worker.<id>` setting):

```bash
nickel export --format json backend/workers/<worker_id>.ncl
# e.g.
nickel export --format json backend/workers/scorer.ncl
```

To test an Ollama worker's output against a sample input:

```bash
backend/workers/test-ollama.sh backend/workers/<worker_id>.ncl <data>.json
```

`test-ollama.sh` options:

- `-m, --mode <mode>` — `generate` (default) or `embedding`. `embedding` calls
  `/api/embeddings` and prints the vector; `generate` calls `/api/generate` and prints
  the response text.
- `-s, --show-request` — print the assembled JSON request payload (stderr) before the call.
- `-h, --help` — show usage.

Example (embedding mode, printing the request first):

```bash
backend/workers/test-ollama.sh -s -m embedding backend/workers/embedder.ncl $HOME/Desktop/job.json
```
