use arc_admin_backend::db::{self, DatabasePoolConfig};
use std::env;
use std::path::{Path, PathBuf};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    run().await
}

async fn run() -> anyhow::Result<()> {
    load_dotenv(&dotenv_path())?;
    run_from_env().await
}

fn dotenv_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(".env")
}

fn load_dotenv(env_path: &Path) -> anyhow::Result<()> {
    if env_path.is_file() {
        dotenvy::from_path(env_path)?;
    }
    Ok(())
}

fn parse_database_url(value: Option<String>) -> anyhow::Result<String> {
    value.ok_or_else(missing_database_url)
}

fn missing_database_url() -> anyhow::Error {
    anyhow::anyhow!("必须设置 DATABASE_URL")
}

async fn run_from_env() -> anyhow::Result<()> {
    let database_url = parse_database_url(env::var("DATABASE_URL").ok())?;
    run_with_url(&database_url).await
}

async fn run_with_url(database_url: &str) -> anyhow::Result<()> {
    let pool_config = DatabasePoolConfig::from_env()?;
    execute_migrations(database_url, &pool_config).await
}

async fn execute_migrations(
    database_url: &str,
    pool_config: &DatabasePoolConfig,
) -> anyhow::Result<()> {
    let pool = db::init_pool_with_config(database_url, pool_config).await?;
    apply_and_close(pool).await
}

async fn apply_and_close(pool: sqlx::PgPool) -> anyhow::Result<()> {
    let status = db::run_migrations(&pool).await?;
    pool.close().await;
    println!(
        "数据库迁移完成：已应用 {}，内置 {}",
        status.applied, status.embedded
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_dotenv_when_present_and_ignores_missing_file() {
        let missing = std::env::temp_dir().join(format!(
            "arc-admin-migrate-missing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        load_dotenv(&missing).expect("missing .env should be ignored");

        let existing = std::env::temp_dir().join(format!(
            "arc-admin-migrate-existing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::write(&existing, "ARC_ADMIN_MIGRATE_TEST_KEY=1\n").expect("write temp .env");
        load_dotenv(&existing).expect("existing .env should load");
        let _ = std::fs::remove_file(&existing);
    }

    #[test]
    fn parses_database_url_requirement() {
        assert_eq!(
            parse_database_url(Some("postgres://localhost/test".to_string())).expect("valid url"),
            "postgres://localhost/test"
        );
        assert!(parse_database_url(None).is_err());
        assert!(dotenv_path().ends_with(".env"));
    }
}
