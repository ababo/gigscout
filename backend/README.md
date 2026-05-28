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
