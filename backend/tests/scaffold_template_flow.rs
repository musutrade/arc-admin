mod common;

pub use arc_admin_backend::access;
pub use arc_admin_backend::error;

use arc_admin_backend::access::{ActorContext, DataScope};
use common::IsolatedTestDb;
use sqlx::{AssertSqlSafe, PgPool};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

#[allow(
    dead_code,
    reason = "minimal scaffold DTOs mirror the generated template contract"
)]
pub mod models {
    use chrono::{DateTime, Utc};
    use sqlx::FromRow;

    #[derive(Debug, Clone, FromRow)]
    pub struct InvoiceRow {
        pub id: i64,
        pub organization_id: i64,
        pub department_id: Option<i64>,
        pub owner_user_id: i64,
        pub name: String,
        pub description: Option<String>,
        pub created_at: DateTime<Utc>,
        pub updated_at: DateTime<Utc>,
    }

    #[derive(Debug)]
    pub struct CreateInvoiceRequest {
        pub name: String,
        pub description: Option<String>,
    }

    #[derive(Debug)]
    pub struct UpdateInvoiceRequest {
        pub name: Option<String>,
        pub description: Option<String>,
    }

    #[derive(Debug, Default)]
    pub struct InvoiceQuery {
        pub page: Option<i64>,
        pub page_size: Option<i64>,
        pub keyword: Option<String>,
    }

    #[derive(Debug)]
    pub struct InvoiceResponse {
        pub id: i64,
        pub organization_id: i64,
        pub department_id: Option<i64>,
        pub owner_user_id: i64,
        pub name: String,
        pub description: Option<String>,
        pub created_at: DateTime<Utc>,
        pub updated_at: DateTime<Utc>,
    }

    impl From<InvoiceRow> for InvoiceResponse {
        fn from(row: InvoiceRow) -> Self {
            Self {
                id: row.id,
                organization_id: row.organization_id,
                department_id: row.department_id,
                owner_user_id: row.owner_user_id,
                name: row.name,
                description: row.description,
                created_at: row.created_at,
                updated_at: row.updated_at,
            }
        }
    }

    #[derive(Debug)]
    pub struct PageInvoice {
        pub items: Vec<InvoiceResponse>,
        pub total: i64,
        pub page: i64,
        pub page_size: i64,
    }
}

#[allow(
    dead_code,
    reason = "generated template modules expose full CRUD surface beyond list/create"
)]
pub mod repositories {
    pub use arc_admin_backend::repositories::audit_logs;

    pub mod invoices {
        include!(concat!(env!("OUT_DIR"), "/scaffold_invoices_repository.rs"));
    }
}

#[allow(
    dead_code,
    reason = "generated template modules expose full CRUD surface beyond list/create"
)]
pub mod services {
    pub mod invoices {
        include!(concat!(env!("OUT_DIR"), "/scaffold_invoices_service.rs"));
    }
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root")
        .to_path_buf()
}

async fn seed_org_actor(pool: &PgPool) -> ActorContext {
    let org_id: i64 = sqlx::query_scalar(
        "INSERT INTO organizations (code, name) VALUES ('scaffold_org', 'Scaffold Org') RETURNING id",
    )
    .fetch_one(pool)
    .await
    .expect("insert org");
    let dept_id: i64 = sqlx::query_scalar(
        "INSERT INTO departments (organization_id, code, name) VALUES ($1, 'root', '根部门') RETURNING id",
    )
    .bind(org_id)
    .fetch_one(pool)
    .await
    .expect("insert dept");
    let user_id: i64 = sqlx::query_scalar(
        "INSERT INTO users (username, password_hash, display_name, status, organization_id, department_id)
         VALUES ('scaffold_actor', 'unused', 'Scaffold Actor', 'active', $1, $2)
         RETURNING id",
    )
    .bind(org_id)
    .bind(dept_id)
    .fetch_one(pool)
    .await
    .expect("insert user");

    ActorContext {
        user_id,
        session_id: 1,
        organization_id: org_id,
        department_id: Some(dept_id),
        data_scope: DataScope::Organization,
        permission_codes: BTreeSet::new(),
    }
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn consecutive_scaffolds_run_sqlx_migrations_without_version_collision() {
    let db = IsolatedTestDb::create().await;
    let temp_root =
        std::env::temp_dir().join(format!("arc-migrations-{}", Uuid::new_v4().simple()));
    let _guard = TempDirGuard(temp_root.clone());
    let migrations_dir = temp_root.join("backend/migrations");
    fs::create_dir_all(&migrations_dir).expect("create temp migrations dir");

    let repo_migrations = repo_root().join("backend/migrations");
    for entry in fs::read_dir(&repo_migrations).expect("read repo migrations") {
        let entry = entry.expect("migration dir entry");
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("sql") {
            fs::copy(&path, migrations_dir.join(entry.file_name())).expect("copy migration");
        }
    }

    let script = r#"
        import { parseArguments, scaffoldFeature } from './scripts/scaffold-feature.mjs';
        const target = process.argv[1];
        for (const [domain, entity, second] of [['invoices', 'Invoice', 0], ['payments', 'Payment', 1]]) {
          const args = parseArguments([
            '--domain', domain,
            '--entity', entity,
            '--label', entity,
            '--permission-prefix', 'billing',
            '--target', target,
          ]);
          scaffoldFeature(args, { now: new Date(Date.UTC(2026, 11, 18, 0, 0, second)) });
        }
    "#;
    let output = Command::new("node")
        .current_dir(repo_root())
        .args([
            "--input-type=module",
            "-e",
            script,
            temp_root.to_str().expect("temp path"),
        ])
        .output()
        .expect("run scaffold-feature.mjs");
    assert!(
        output.status.success(),
        "scaffold failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let migrator = sqlx::migrate::Migrator::new(migrations_dir)
        .await
        .expect("load combined migrations");
    migrator
        .run(db.pool())
        .await
        .expect("run combined SQLx migrations without duplicate version conflict");

    db.cleanup().await;
}

#[tokio::test]
async fn scaffolded_invoice_service_filters_items_and_total_by_keyword() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();

    let table_sql = include_str!("../../templates/business_table.sql.tmpl")
        .replace("{{TABLE_NAME}}", "invoices")
        .replace("{{ENTITY_LABEL}}", "发票");
    sqlx::raw_sql(AssertSqlSafe(table_sql))
        .execute(pool)
        .await
        .expect("apply generated invoices table migration");

    let actor = seed_org_actor(pool).await;
    for name in ["Alpha", "Beta"] {
        services::invoices::create(
            pool,
            &actor,
            &models::CreateInvoiceRequest {
                name: name.to_string(),
                description: None,
            },
        )
        .await
        .expect("create invoice");
    }

    let all = services::invoices::list(
        pool,
        &actor,
        &models::InvoiceQuery {
            page: Some(1),
            page_size: Some(20),
            keyword: None,
        },
    )
    .await
    .expect("list all invoices");
    assert_eq!(all.total, 2);
    assert_eq!(
        all.items
            .iter()
            .map(|item| item.name.as_str())
            .collect::<Vec<_>>(),
        vec!["Beta", "Alpha"]
    );

    let alpha = services::invoices::list(
        pool,
        &actor,
        &models::InvoiceQuery {
            page: Some(1),
            page_size: Some(20),
            keyword: Some("Alpha".to_string()),
        },
    )
    .await
    .expect("list Alpha invoices");
    assert_eq!(alpha.total, 1);
    assert_eq!(
        alpha
            .items
            .iter()
            .map(|item| item.name.as_str())
            .collect::<Vec<_>>(),
        vec!["Alpha"]
    );

    // Out-of-range page re-query must also preserve the keyword filter.
    let alpha_clamped = services::invoices::list(
        pool,
        &actor,
        &models::InvoiceQuery {
            page: Some(5),
            page_size: Some(20),
            keyword: Some(" alpha ".to_string()),
        },
    )
    .await
    .expect("list clamped Alpha invoices");
    assert_eq!(alpha_clamped.page, 1);
    assert_eq!(alpha_clamped.total, 1);
    assert_eq!(
        alpha_clamped
            .items
            .iter()
            .map(|item| item.name.as_str())
            .collect::<Vec<_>>(),
        vec!["Alpha"]
    );

    let no_match = services::invoices::list(
        pool,
        &actor,
        &models::InvoiceQuery {
            page: Some(1),
            page_size: Some(20),
            keyword: Some("NoMatch".to_string()),
        },
    )
    .await
    .expect("list unmatched invoices");
    assert_eq!(no_match.total, 0);
    assert!(no_match.items.is_empty());

    db.cleanup().await;
}
