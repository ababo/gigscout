mod db;
mod error;
mod rpc;
mod server;
mod types;
mod worker;

pub use types::Fingerprint;

use sqlx::postgres::PgPoolOptions;
use std::env;
use std::net::SocketAddr;

#[tokio::main]
async fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info"))
        .format_timestamp(None)
        .init();

    let database_url = env::var("DATABASE_URL").expect("DATABASE_URL must be set");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await
        .expect("failed to connect to database");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("failed to run database migrations");

    worker::spawn_all(pool.clone()).await;

    let addr = SocketAddr::from(([127, 0, 0, 1], 3000));
    server::run(addr, pool).await;
}
