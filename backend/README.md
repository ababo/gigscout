# Gigscout Backend

Rust backend service built with Axum and JSON-RPC 2.0 boilerplate.

## Run

```bash
cargo run
```

The server listens on `http://127.0.0.1:3000`.

## Endpoints

- `GET /health` returns a simple health payload.
- `POST /rpc` accepts JSON-RPC 2.0 requests.

Example request shape:

```bash
curl -X POST http://127.0.0.1:3000/rpc \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"your.method","params":{},"id":1}'
```
