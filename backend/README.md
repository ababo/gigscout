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

Add a job:

```bash
curl -X POST http://127.0.0.1:3000 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"job.add","params":{"id":1,"observed_data":{"title":"Example job"}},"id":1}'
```

Get a job by ID:

```bash
curl -X POST http://127.0.0.1:3000 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"job.get","params":{"id":1},"id":2}'
```

## WebSocket

Connect a JSON-RPC WebSocket client to:

```text
ws://127.0.0.1:3000
```
