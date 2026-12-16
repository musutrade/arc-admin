use arc_admin_backend::{db, services};
use std::env;
use std::path::{Path, PathBuf};

struct BootstrapOptions {
    database_url: String,
    username: String,
    password: String,
    display_name: String,
    email: Option<String>,
}

impl BootstrapOptions {
    fn from_env() -> anyhow::Result<Self> {
        Self::from_values(
            env::var("DATABASE_URL").ok(),
            env::var("BOOTSTRAP_ADMIN_USERNAME").ok(),
            env::var("BOOTSTRAP_ADMIN_PASSWORD").ok(),
            env::var("BOOTSTRAP_ADMIN_DISPLAY_NAME").ok(),
            env::var("BOOTSTRAP_ADMIN_EMAIL").ok(),
        )
    }

    fn from_values(
        database_url: Option<String>,
        username: Option<String>,
        password: Option<String>,
        display_name: Option<String>,
        email: Option<String>,
    ) -> anyhow::Result<Self> {
        let database_url = database_url.ok_or_else(missing_database_url)?;
        let password = password.ok_or_else(missing_bootstrap_password)?;
        Ok(Self {
            database_url,
            username: username.unwrap_or_else(default_username),
            password,
            display_name: display_name.unwrap_or_else(default_display_name),
            email,
        })
    }
}

fn missing_database_url() -> anyhow::Error {
    anyhow::anyhow!("必须设置 DATABASE_URL")
}

fn missing_bootstrap_password() -> anyhow::Error {
    anyhow::anyhow!("必须设置 BOOTSTRAP_ADMIN_PASSWORD")
}

fn default_username() -> String {
    "admin".to_string()
}

fn default_display_name() -> String {
    "管理员".to_string()
}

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

async fn run_from_env() -> anyhow::Result<()> {
    let options = BootstrapOptions::from_env()?;
    execute_bootstrap(&options).await
}

async fn execute_bootstrap(options: &BootstrapOptions) -> anyhow::Result<()> {
    let pool = db::init_pool(&options.database_url).await?;
    migrate_and_bootstrap(&pool, options).await
}

async fn migrate_and_bootstrap(
    pool: &sqlx::PgPool,
    options: &BootstrapOptions,
) -> anyhow::Result<()> {
    db::run_migrations(pool).await?;
    create_super_admin(pool, options).await
}

async fn create_super_admin(pool: &sqlx::PgPool, options: &BootstrapOptions) -> anyhow::Result<()> {
    let user = services::auth::bootstrap_super_admin(
        pool,
        &options.username,
        &options.password,
        &options.display_name,
        options.email.clone(),
    )
    .await?;
    println!("管理员账号已就绪：{}（id={}）", user.username, user.id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bootstrap_options_with_defaults_and_validation() {
        let options = BootstrapOptions::from_values(
            Some("postgres://localhost/test".to_string()),
            None,
            Some("StrongPassword1234!".to_string()),
            None,
            Some("admin@example.com".to_string()),
        )
        .expect("valid bootstrap options");
        assert_eq!(options.username, "admin");
        assert_eq!(options.display_name, "管理员");
        assert_eq!(options.email.as_deref(), Some("admin@example.com"));

        assert!(BootstrapOptions::from_values(
            None,
            None,
            Some("StrongPassword1234!".to_string()),
            None,
            None,
        )
        .is_err());
        assert!(BootstrapOptions::from_values(
            Some("postgres://localhost/test".to_string()),
            None,
            None,
            None,
            None,
        )
        .is_err());
    }

    #[test]
    fn loads_dotenv_when_present_and_ignores_missing_file() {
        let missing = std::env::temp_dir().join(format!(
            "arc-admin-bootstrap-missing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        load_dotenv(&missing).expect("missing .env should be ignored");

        let existing = std::env::temp_dir().join(format!(
            "arc-admin-bootstrap-existing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::write(&existing, "ARC_ADMIN_BOOTSTRAP_TEST_KEY=1\n").expect("write temp .env");
        load_dotenv(&existing).expect("existing .env should load");
        let _ = std::fs::remove_file(&existing);
        assert!(dotenv_path().ends_with(".env"));
    }
}
