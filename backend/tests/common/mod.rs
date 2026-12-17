use arc_admin_backend::db;
use sqlx::postgres::PgPoolOptions;
use sqlx::{AssertSqlSafe, PgPool};
use std::time::Duration;
use url::Url;
use uuid::Uuid;

/// 基于 `TEST_DATABASE_URL` 创建的逻辑隔离测试数据库。
///
/// 通过在同一个常驻 PostgreSQL 实例上创建/销毁临时逻辑库实现隔离，
/// 避免每次运行测试都拉取镜像或重建容器。
pub struct IsolatedTestDb {
    admin_url: String,
    #[allow(dead_code, reason = "read by single-connection regression tests")]
    isolated_url: String,
    db_name: String,
    pool: Option<PgPool>,
    cleaned: bool,
}

impl IsolatedTestDb {
    pub async fn create() -> Self {
        let base_url = std::env::var("TEST_DATABASE_URL")
            .expect("TEST_DATABASE_URL must point to an isolated test database");
        let parsed = validate_isolated_test_database_url(
            &base_url,
            std::env::var("DATABASE_URL").ok().as_deref(),
            allow_remote_test_database(),
        )
        .expect("invalid TEST_DATABASE_URL");

        let db_name = format!("arc_admin_it_{}_test", Uuid::new_v4().simple());
        let isolated_url = replace_database_name(&parsed, &db_name);

        let admin_pool = connect_admin_pool(&base_url).await;
        assert_safe_identifier(&db_name);
        sqlx::query(AssertSqlSafe(format!(r#"CREATE DATABASE "{db_name}""#)))
            .execute(&admin_pool)
            .await
            .expect("create isolated test database");
        admin_pool.close().await;

        let pool = db::init_pool(&isolated_url)
            .await
            .expect("isolated test pool");
        db::run_migrations(&pool)
            .await
            .expect("isolated test migrations");

        Self {
            admin_url: base_url,
            isolated_url,
            db_name,
            pool: Some(pool),
            cleaned: false,
        }
    }

    #[allow(dead_code, reason = "read by single-connection regression tests")]
    pub fn database_url(&self) -> &str {
        &self.isolated_url
    }

    #[allow(dead_code, reason = "read by isolated db cleanup regression tests")]
    pub fn db_name(&self) -> &str {
        &self.db_name
    }

    pub fn pool(&self) -> &PgPool {
        self.pool
            .as_ref()
            .expect("isolated test pool is still open")
    }

    #[allow(
        dead_code,
        reason = "explicit cleanup is optional for implicit Drop regression tests"
    )]
    pub async fn cleanup(mut self) {
        if let Some(pool) = self.pool.take() {
            pool.close().await;
        }
        drop_isolated_database(&self.admin_url, &self.db_name).await;
        self.cleaned = true;
    }
}

const DROP_POOL_CLOSE_TIMEOUT: Duration = Duration::from_millis(50);
const DROP_DATABASE_TIMEOUT: Duration = Duration::from_secs(10);
const DROP_JOIN_TIMEOUT: Duration = Duration::from_secs(12);

impl Drop for IsolatedTestDb {
    fn drop(&mut self) {
        if self.cleaned {
            return;
        }
        let pool = self.pool.take();
        let admin_url = self.admin_url.clone();
        let db_name = self.db_name.clone();
        self.cleaned = true;

        let (done_tx, done_rx) = std::sync::mpsc::channel();
        let spawn_result = std::thread::Builder::new()
            .name("isolated-test-db-drop".to_string())
            .spawn(move || {
                if let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    runtime.block_on(async move {
                        if let Some(pool) = pool {
                            // 仅在极短超时内尝试关闭池；单线程 Tokio 测试运行时若被当前 Drop 阻塞，
                            // 归还连接的异步任务无法推进，随后由管理连接强制终止后端并删库。
                            let _ =
                                tokio::time::timeout(DROP_POOL_CLOSE_TIMEOUT, pool.close()).await;
                            drop(pool);
                        }
                        let _ = tokio::time::timeout(
                            DROP_DATABASE_TIMEOUT,
                            drop_isolated_database(&admin_url, &db_name),
                        )
                        .await;
                    });
                }
                let _ = done_tx.send(());
            });
        if spawn_result.is_ok() {
            let _ = done_rx.recv_timeout(DROP_JOIN_TIMEOUT);
        }
    }
}

async fn connect_admin_pool(admin_url: &str) -> PgPool {
    PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(10))
        .connect(admin_url)
        .await
        .expect("connect test database admin pool")
}

async fn drop_isolated_database(admin_url: &str, db_name: &str) {
    let Ok(admin_pool) = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect(admin_url)
        .await
    else {
        return;
    };

    assert_safe_identifier(db_name);
    let force_drop = sqlx::query(AssertSqlSafe(format!(
        r#"DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)"#
    )))
    .execute(&admin_pool)
    .await;

    if force_drop.is_err() {
        let _ = sqlx::query(
            "SELECT pg_terminate_backend(pid) \
             FROM pg_stat_activity \
             WHERE datname = $1 AND pid <> pg_backend_pid()",
        )
        .bind(db_name)
        .execute(&admin_pool)
        .await;

        let _ = sqlx::query(AssertSqlSafe(format!(
            r#"DROP DATABASE IF EXISTS "{db_name}""#
        )))
        .execute(&admin_pool)
        .await;
    }

    let _ = tokio::time::timeout(Duration::from_secs(2), admin_pool.close()).await;
}

fn assert_safe_identifier(name: &str) {
    assert!(
        !name.is_empty()
            && name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_'),
        "unexpected test database identifier: {name}"
    );
}

fn allow_remote_test_database() -> bool {
    matches!(
        std::env::var("ARC_FLOW_ALLOW_REMOTE_TEST_DATABASE").as_deref(),
        Ok("1" | "true" | "TRUE")
    ) || matches!(
        std::env::var("HARNESS_GATE_ALLOW_REMOTE_TEST_DATABASE").as_deref(),
        Ok("1" | "true" | "TRUE")
    )
}

fn replace_database_name(url: &Url, db_name: &str) -> String {
    let mut updated = url.clone();
    updated.set_path(&format!("/{db_name}"));
    updated.to_string()
}

pub fn validate_isolated_test_database_url(
    test_url: &str,
    runtime_database_url: Option<&str>,
    allow_remote: bool,
) -> Result<Url, String> {
    let parsed = Url::parse(test_url)
        .map_err(|error| format!("TEST_DATABASE_URL 不是合法的 PostgreSQL URL: {error}"))?;

    if !matches!(parsed.scheme(), "postgres" | "postgresql") {
        return Err("TEST_DATABASE_URL 必须使用 postgres:// 或 postgresql:// 协议".to_string());
    }

    if let Some(runtime_url) = runtime_database_url {
        if runtime_url.trim() == test_url.trim() {
            return Err("TEST_DATABASE_URL 不得与 DATABASE_URL 相同".to_string());
        }
    }

    let db_name = parsed.path().trim_start_matches('/');
    if db_name.is_empty() || db_name.contains('/') {
        return Err("TEST_DATABASE_URL 必须指定单个测试数据库名称".to_string());
    }
    if !(db_name.ends_with("_test") || db_name.ends_with("-test")) {
        return Err(format!(
            "TEST_DATABASE_URL 数据库名必须以 _test 或 -test 结尾，当前为 {db_name:?}"
        ));
    }

    let host = parsed.host_str().unwrap_or_default();
    let is_local = matches!(host, "127.0.0.1" | "localhost" | "::1" | "[::1]");
    if !is_local && !allow_remote {
        return Err(format!(
            "TEST_DATABASE_URL 主机必须是本地回环地址（或显式允许远程测试库），当前为 {host:?}"
        ));
    }

    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_local_isolated_test_database_url() {
        let parsed = validate_isolated_test_database_url(
            "postgres://arc_admin_test:arc_admin_test@127.0.0.1:5433/arc_admin_test",
            Some("postgres://arc_admin:dev@127.0.0.1:5432/arc_admin"),
            false,
        )
        .expect("valid local test url");
        assert_eq!(
            replace_database_name(&parsed, "arc_admin_it_123_test"),
            "postgres://arc_admin_test:arc_admin_test@127.0.0.1:5433/arc_admin_it_123_test"
        );
    }

    #[test]
    fn rejects_non_test_database_and_runtime_collision() {
        assert!(validate_isolated_test_database_url(
            "postgres://arc_admin:secret@127.0.0.1:5432/arc_admin",
            None,
            false
        )
        .is_err());

        assert!(validate_isolated_test_database_url(
            "postgres://arc_admin_test:secret@127.0.0.1:5433/arc_admin_test",
            Some("postgres://arc_admin_test:secret@127.0.0.1:5433/arc_admin_test"),
            false
        )
        .is_err());

        assert!(validate_isolated_test_database_url(
            "postgres://arc_admin_test:secret@db.prod.internal:5432/arc_admin_test",
            None,
            false
        )
        .is_err());

        assert!(validate_isolated_test_database_url(
            "postgres://arc_admin_test:secret@db.staging.internal:5432/arc_admin_test",
            None,
            true
        )
        .is_ok());
    }
}
