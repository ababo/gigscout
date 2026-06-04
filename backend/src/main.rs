mod db;
mod rpc;
mod types;
mod worker;

pub use types::Fingerprint;

use jsonrpsee::server::ServerBuilder;
use log::info;
use sqlx::{migrate::Migrator, postgres::PgPoolOptions};
use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();

    let database_url = env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await
        .expect("failed to connect to database");

    let migrations_path = std::env::var("MIGRATIONS_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("migrations"));
    let migrator = Migrator::new(migrations_path)
        .await
        .expect("failed to load database migrations");
    migrator
        .run(&pool)
        .await
        .expect("failed to run database migrations");

    worker::spawn_all(pool.clone()).await;

    let addr = SocketAddr::from(([127, 0, 0, 1], 3000));
    let server = ServerBuilder::default()
        .build(addr)
        .await
        .expect("failed to build JSON-RPC server");

    let local_addr = server
        .local_addr()
        .expect("failed to read JSON-RPC server address");

    info!("JSON-RPC HTTP and WS listening on {local_addr}");
    let handle = server.start(rpc::module(pool));
    handle.stopped().await;
}
