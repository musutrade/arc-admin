mod common;

use common::IsolatedTestDb;
use sqlx::postgres::PgPoolOptions;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

async fn database_exists(db_name: &str) -> bool {
    let admin_url = std::env::var("TEST_DATABASE_URL").expect("TEST_DATABASE_URL");
    let admin_pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&admin_url)
        .await
        .expect("connect admin pool");
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1)")
            .bind(db_name)
            .fetch_one(&admin_pool)
            .await
            .expect("query pg_database");
    admin_pool.close().await;
    exists
}

fn panic_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(msg) = payload.downcast_ref::<String>() {
        msg.clone()
    } else if let Some(msg) = payload.downcast_ref::<&str>() {
        (*msg).to_string()
    } else {
        String::new()
    }
}

#[tokio::test]
async fn implicit_drop_after_checkout_finishes_promptly_and_drops_database() {
    let db = IsolatedTestDb::create().await;
    let db_name = db.db_name().to_string();
    let connection = db.pool().acquire().await.expect("acquire connection");
    drop(connection);

    let started = Instant::now();
    drop(db);
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "implicit drop took too long: {:?}",
        started.elapsed()
    );
    assert!(
        !database_exists(&db_name).await,
        "temporary database {db_name} should be removed by implicit Drop"
    );
}

#[test]
fn panic_unwind_after_checkout_reports_original_failure_and_drops_database() {
    for (hold_connection, expected_msg) in [
        (false, "expected_original_assertion_failure"),
        (true, "held_connection_assertion_failure"),
    ] {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("build current_thread runtime");
        let created_db_name: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let recorded = Arc::clone(&created_db_name);

        let started = Instant::now();
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            runtime.block_on(async move {
                let db = IsolatedTestDb::create().await;
                *recorded.lock().expect("lock db name") = Some(db.db_name().to_string());
                let connection = db.pool().acquire().await.expect("acquire connection");
                if !hold_connection {
                    drop(connection);
                    assert_eq!(1, 2, "{expected_msg}");
                } else {
                    assert_eq!(1, 2, "{expected_msg}");
                    drop(connection);
                }
            });
        }));

        assert!(
            started.elapsed() < Duration::from_secs(5),
            "panic cleanup took too long: {:?}",
            started.elapsed()
        );
        let err = outcome.expect_err("test closure should report original panic");
        let message = panic_message(err);
        assert!(
            message.contains(expected_msg),
            "expected original panic message {expected_msg:?}, got {message:?}"
        );

        let db_name = created_db_name
            .lock()
            .expect("lock db name")
            .clone()
            .expect("db name recorded");
        let still_exists = runtime.block_on(database_exists(&db_name));
        assert!(
            !still_exists,
            "temporary database {db_name} should be cleaned up after panic unwind"
        );
    }
}
