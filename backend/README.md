# GigScout Backend

Rust backend service built with `jsonrpsee`.

## Run

```bash
cargo run --manifest-path backend/Cargo.toml
```

The server listens on `127.0.0.1:3000` and supports JSON-RPC over both HTTP and WebSocket.

## HTTP

Example request shape:

```bash
curl -X POST http://127.0.0.1:3000 \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"your.method","params":{},"id":1}'
```

## WebSocket

Connect a JSON-RPC WebSocket client to:

```text
ws://127.0.0.1:3000
```
