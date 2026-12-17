mod common;

use arc_admin_backend::access::DataScope;
use arc_admin_backend::auth::{AuthSessionConfig, CSRF_HEADER};
use arc_admin_backend::mfa::MfaConfig;
use arc_admin_backend::models::CreateRoleRequest;
use arc_admin_backend::{build_router, repositories, services, AppState};
use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::NaiveDate;
use common::IsolatedTestDb;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::sync::Arc;
use totp_rs::Secret;
use tower::ServiceExt;
use uuid::Uuid;

const SESSION_COOKIE: &str = "arc_session";
const CSRF_COOKIE: &str = "arc_csrf";

fn test_auth_config() -> Arc<AuthSessionConfig> {
    Arc::new(AuthSessionConfig {
        session_ttl_secs: 3600,
        session_idle_timeout_secs: 1800,
        persistent_session_ttl_secs: 86_400,
        persistent_session_idle_timeout_secs: 43_200,
        max_sessions_per_user: 10,
        login_max_failures: 5,
        login_ip_max_failures: 50,
        login_account_ip_max_failures: 5,
        login_failure_window_secs: 900,
        login_lockout_secs: 900,
        trusted_proxy_cidrs: Vec::new(),
        secure_cookies: false,
    })
}

fn test_mfa_config() -> Arc<MfaConfig> {
    let mut key = [0_u8; 32];
    getrandom::fill(&mut key).expect("generate random test MFA key");
    Arc::new(
        MfaConfig::new(&key, "localhost", "http://localhost:4200", "Arc Admin Test")
            .expect("valid test MFA config"),
    )
}

fn runtime_test_password() -> String {
    format!("MetricsPass-{}!", Uuid::new_v4().simple())
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    payload: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    if let Some(csrf) = csrf {
        builder = builder.header(CSRF_HEADER, csrf);
    }
    let body = match payload {
        Some(value) => Body::from(value.to_string()),
        None => Body::empty(),
    };
    let mut request = builder.body(body).expect("build request");
    request
        .extensions_mut()
        .insert(axum::extract::ConnectInfo(SocketAddr::from((
            [127, 0, 0, 1],
            40001,
        ))));
    let response = app.clone().oneshot(request).await.expect("oneshot");
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    let body_json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, headers, body_json)
}

fn extract_cookies(headers: &axum::http::HeaderMap) -> (String, String) {
    let mut session = String::new();
    let mut csrf = String::new();
    for value in headers.get_all(header::SET_COOKIE) {
        let raw = value.to_str().expect("cookie header");
        if let Some(pair) = raw.split(';').next() {
            if let Some(val) = pair.strip_prefix(&format!("{SESSION_COOKIE}=")) {
                session = val.to_string();
            } else if let Some(val) = pair.strip_prefix(&format!("{CSRF_COOKIE}=")) {
                csrf = val.to_string();
            }
        }
    }
    assert!(!session.is_empty(), "session cookie must be present");
    assert!(!csrf.is_empty(), "csrf cookie must be present");
    (
        format!("{SESSION_COOKIE}={session}; {CSRF_COOKIE}={csrf}"),
        csrf,
    )
}

async fn login_password_only(
    app: &axum::Router,
    username: &str,
    password: &str,
) -> (String, String) {
    let (status, headers, body) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        None,
        Some(json!({
            "username": username,
            "password": password,
            "remember": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "login failed: {body}");
    extract_cookies(&headers)
}

async fn seed_user(
    pool: &sqlx::PgPool,
    username: &str,
    password: &str,
    status: &str,
    org_id: i64,
    dept_id: i64,
    days_ago_created: i64,
) -> i64 {
    let password_hash = services::auth::hash_password(password).expect("hash password");
    sqlx::query_scalar(
        "INSERT INTO users (username, password_hash, display_name, email, status, organization_id, department_id, created_at)
         VALUES (
             $1, $2, $3, $4, $5, $6, $7,
             (((now() AT TIME ZONE 'UTC')::date - $8::int)::timestamp + interval '12 hours') AT TIME ZONE 'UTC'
         )
         RETURNING id",
    )
    .bind(username)
    .bind(&password_hash)
    .bind(format!("用户-{username}"))
    .bind(format!("{username}@example.com"))
    .bind(status)
    .bind(org_id)
    .bind(dept_id)
    .bind(days_ago_created as i32)
    .fetch_one(pool)
    .await
    .expect("insert user")
}

async fn seed_totp(pool: &sqlx::PgPool, mfa: &MfaConfig, user_id: i64) {
    let secret = Secret::generate().as_ref().to_vec();
    let encrypted = mfa
        .encrypt_totp_secret(user_id, &secret)
        .expect("encrypt totp");
    let mut tx = pool.begin().await.expect("begin tx");
    repositories::mfa::ensure_settings(&mut tx, user_id, Uuid::new_v4())
        .await
        .expect("ensure settings");
    repositories::mfa::enable_totp(&mut tx, user_id, &encrypted)
        .await
        .expect("enable totp");
    tx.commit().await.expect("commit totp");
}

async fn seed_passkey_row(pool: &sqlx::PgPool, user_id: i64, cred_id: &str) {
    sqlx::query(
        "INSERT INTO user_passkeys (user_id, name, credential_id, credential)
         VALUES ($1, '测试通行密钥', $2, '{}'::jsonb)",
    )
    .bind(user_id)
    .bind(cred_id)
    .execute(pool)
    .await
    .expect("insert passkey row");
}

async fn insert_login_audit(pool: &sqlx::PgPool, user_id: i64, days_ago: i32) {
    sqlx::query(
        "INSERT INTO audit_logs
             (actor_user_id, action, target_type, target_id, details, organization_id, department_id, created_at)
         SELECT
             u.id,
             'auth.login.success',
             'auth_session',
             1,
             '{}'::jsonb,
             u.organization_id,
             u.department_id,
             (((now() AT TIME ZONE 'UTC')::date - $2::int)::timestamp + interval '10 hours') AT TIME ZONE 'UTC'
         FROM users u
         WHERE u.id = $1",
    )
    .bind(user_id)
    .bind(days_ago)
    .execute(pool)
    .await
    .expect("insert login audit");
}

struct TargetAuditSeed<'a> {
    actor_user_id: i64,
    action: &'a str,
    target_type: &'a str,
    target_id: i64,
    org_id: i64,
    dept_id: i64,
    seconds_ago: i32,
}

async fn insert_target_audit(pool: &sqlx::PgPool, seed: TargetAuditSeed<'_>) {
    sqlx::query(
        "INSERT INTO audit_logs
             (actor_user_id, action, target_type, target_id, details, organization_id, department_id, created_at)
         VALUES ($1, $2, $3, $4, '{}'::jsonb, $5, $6, now() - ($7::int * interval '1 second'))",
    )
    .bind(seed.actor_user_id)
    .bind(seed.action)
    .bind(seed.target_type)
    .bind(seed.target_id)
    .bind(seed.org_id)
    .bind(seed.dept_id)
    .bind(seed.seconds_ago)
    .execute(pool)
    .await
    .expect("insert target audit");
}

fn assert_consecutive_dates(points: &[Value], expected_len: usize) {
    assert_eq!(points.len(), expected_len);
    let mut prev: Option<NaiveDate> = None;
    for point in points {
        let raw = point["date"].as_str().expect("date string");
        let parsed = NaiveDate::parse_from_str(raw, "%Y-%m-%d").expect("valid YYYY-MM-DD");
        if let Some(previous) = prev {
            assert_eq!(
                parsed.signed_duration_since(previous).num_days(),
                1,
                "dates must be consecutive without gaps"
            );
        }
        prev = Some(parsed);
    }
}

#[tokio::test]
async fn dashboard_stats_user_mfa_and_audit_target_filtering_work_end_to_end() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let mfa = test_mfa_config();
    let state = AppState {
        pool: pool.clone(),
        auth: test_auth_config(),
        mfa: mfa.clone(),
    };
    let app = build_router(state);

    // Verify all new indexes exist after migrations.
    let index_names: Vec<String> = sqlx::query_scalar(
        "SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname IN (
               'idx_audit_logs_target',
               'idx_audit_logs_login_success_created_at',
               'idx_users_created_at_active',
               'idx_user_mfa_settings_totp_enabled'
           )
         ORDER BY indexname",
    )
    .fetch_all(pool)
    .await
    .expect("query indexes");
    assert_eq!(index_names.len(), 4, "all 4 new indexes must exist");

    let (org_id, root_dept_id) = repositories::organizations::default_assignment(pool)
        .await
        .expect("default assignment");
    let root_dept_id = root_dept_id.expect("root department");

    let other_dept_id: i64 = sqlx::query_scalar(
        "INSERT INTO departments (organization_id, parent_id, code, name, status)
         VALUES ($1, $2, 'ops_metrics_dept', '运维分部', 'active')
         RETURNING id",
    )
    .bind(org_id)
    .bind(root_dept_id)
    .fetch_one(pool)
    .await
    .expect("create secondary department");

    let password = runtime_test_password();
    let all_permission_ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM permissions ORDER BY id")
        .fetch_all(pool)
        .await
        .expect("fetch permission ids");

    let all_scope_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "metrics_all_scope".to_string(),
            name: "全局指标测试角色".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("primary".to_string()),
            description: None,
            data_scope: Some("all".to_string()),
            permission_ids: Some(all_permission_ids.clone()),
        },
        true,
    )
    .await
    .expect("create all-scope role");

    let dept_scope_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "metrics_dept_scope".to_string(),
            name: "部门指标测试角色".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("neutral".to_string()),
            description: None,
            data_scope: Some("department".to_string()),
            permission_ids: Some(all_permission_ids),
        },
        true,
    )
    .await
    .expect("create dept-scope role");

    // Seed users with controlled created_at dates (created 40 days ago won't pollute 7d new users).
    let baseline_total: i64 =
        sqlx::query_scalar("SELECT count(*) FROM users WHERE deleted_at IS NULL")
            .fetch_one(pool)
            .await
            .expect("baseline total");
    let baseline_suspended: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM users WHERE deleted_at IS NULL AND status = 'suspended'",
    )
    .fetch_one(pool)
    .await
    .expect("baseline suspended");
    let baseline_new_7d: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM users
         WHERE deleted_at IS NULL
           AND created_at >= ((((now() AT TIME ZONE 'UTC')::date - 6)::timestamp) AT TIME ZONE 'UTC')",
    )
    .fetch_one(pool)
    .await
    .expect("baseline new 7d");

    let operator_id = seed_user(
        pool,
        "metrics_admin",
        &password,
        "active",
        org_id,
        root_dept_id,
        40,
    )
    .await;
    let dept_viewer_id = seed_user(
        pool,
        "metrics_dept_viewer",
        &password,
        "active",
        org_id,
        other_dept_id,
        40,
    )
    .await;
    let user_totp = seed_user(
        pool,
        "mfa_totp_only",
        &password,
        "active",
        org_id,
        root_dept_id,
        0,
    )
    .await;
    let user_passkey = seed_user(
        pool,
        "mfa_passkey_only",
        &password,
        "active",
        org_id,
        other_dept_id,
        2,
    )
    .await;
    let user_both = seed_user(
        pool,
        "mfa_both",
        &password,
        "active",
        org_id,
        root_dept_id,
        6,
    )
    .await;
    let user_none_suspended = seed_user(
        pool,
        "mfa_none_susp",
        &password,
        "suspended",
        org_id,
        root_dept_id,
        10,
    )
    .await;
    let user_deleted = seed_user(
        pool,
        "mfa_deleted",
        &password,
        "active",
        org_id,
        root_dept_id,
        0,
    )
    .await;

    let mut tx = pool.begin().await.expect("assign role tx");
    repositories::users::assign_roles(&mut tx, operator_id, &[all_scope_role.id])
        .await
        .expect("assign operator role");
    repositories::users::assign_roles(&mut tx, dept_viewer_id, &[dept_scope_role.id])
        .await
        .expect("assign dept role");
    repositories::users::soft_delete(&mut tx, user_deleted)
        .await
        .expect("soft delete user");
    tx.commit().await.expect("commit setup");

    // Configure MFA factors: TOTP only, Passkey only, both, and deleted user with TOTP.
    seed_totp(pool, &mfa, user_totp).await;
    seed_passkey_row(pool, user_passkey, "cred-passkey-only").await;
    seed_totp(pool, &mfa, user_both).await;
    seed_passkey_row(pool, user_both, "cred-both").await;
    seed_totp(pool, &mfa, user_deleted).await;

    // Seed login history:
    // Current 30d window ([today-29, today]):
    //   - today: operator logs in (below), plus user_totp logs in TWICE (deduplicated -> 2 on today)
    //   - 5 days ago: user_totp and user_passkey -> 2
    //   - 29 days ago (boundary): user_both -> 1
    //   - soft-deleted user logged in today -> must be excluded!
    //   => distinct activeUsers30d = 4 (operator_id, user_totp, user_passkey, user_both)
    // Previous 30d window ([today-59, today-30]):
    //   - 30 days ago (boundary): user_totp -> 1
    //   - 45 days ago: user_totp + user_none_suspended -> distinct total across prev 30d = 2
    //   - 60 days ago (outside): user_both -> excluded
    //   => previousActiveUsers30d = 2, change = (4 - 2) / 2 * 100 = +100.0%
    insert_login_audit(pool, user_totp, 0).await;
    insert_login_audit(pool, user_totp, 0).await;
    insert_login_audit(pool, user_deleted, 0).await;
    insert_login_audit(pool, user_totp, 5).await;
    insert_login_audit(pool, user_passkey, 5).await;
    insert_login_audit(pool, user_both, 29).await;
    insert_login_audit(pool, user_totp, 30).await;
    insert_login_audit(pool, user_totp, 45).await;
    insert_login_audit(pool, user_none_suspended, 45).await;
    insert_login_audit(pool, user_both, 60).await;

    let (admin_cookie, _) = login_password_only(&app, "metrics_admin", &password).await;
    let (dept_cookie, _) = login_password_only(&app, "metrics_dept_viewer", &password).await;
    // Note: dept_viewer_id also just logged in today! So distinct activeUsers30d = 5 (admin, dept_viewer, totp, passkey, both),
    // and today's distinct login count = 3 (admin, dept_viewer, user_totp).
    // Change percent = (5 - 2) / 2 * 100 = 150.0%.

    // 1. Verify /api/v1/dashboard/stats for all-scope admin
    let (status, _, stats) = send_json(
        &app,
        Method::GET,
        "/api/v1/dashboard/stats",
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "stats failed: {stats}");
    assert_eq!(stats["totalUsers"].as_i64(), Some(baseline_total + 6));
    assert_eq!(
        stats["suspendedUsers"].as_i64(),
        Some(baseline_suspended + 1)
    );
    assert_eq!(stats["mfaEnabledUsers"].as_i64(), Some(3));
    assert_eq!(stats["activeUsers30d"].as_i64(), Some(5));
    assert_eq!(stats["previousActiveUsers30d"].as_i64(), Some(2));
    assert_eq!(stats["activeUsers30dChangePercent"].as_f64(), Some(150.0));

    let trend = stats["dailyActiveTrend"]
        .as_array()
        .expect("dailyActiveTrend");
    assert_consecutive_dates(trend, 30);
    assert_eq!(trend[0]["count"].as_i64(), Some(1)); // 29 days ago: user_both
    assert_eq!(trend[24]["count"].as_i64(), Some(2)); // 5 days ago: user_totp + user_passkey
    assert_eq!(trend[29]["count"].as_i64(), Some(3)); // today: admin + dept_viewer + user_totp (deduped)
    assert_eq!(trend[1]["count"].as_i64(), Some(0)); // zero-filled day

    let new_users = stats["dailyNewUsers"].as_array().expect("dailyNewUsers");
    assert_consecutive_dates(new_users, 7);
    assert_eq!(stats["newUsers7d"].as_i64(), Some(baseline_new_7d + 3));
    assert_eq!(new_users[0]["count"].as_i64(), Some(1)); // 6 days ago: user_both
    assert_eq!(new_users[4]["count"].as_i64(), Some(1)); // 2 days ago: user_passkey
    assert_eq!(new_users[1]["count"].as_i64(), Some(0)); // zero-filled day
    let sum_7d: i64 = new_users
        .iter()
        .map(|point| point["count"].as_i64().unwrap_or(0))
        .sum();
    assert_eq!(Some(sum_7d), stats["newUsers7d"].as_i64());

    // 2. Verify /api/v1/dashboard/stats respects department data scope
    let (status, _, dept_stats) = send_json(
        &app,
        Method::GET,
        "/api/v1/dashboard/stats",
        Some(&dept_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "dept stats failed: {dept_stats}");
    assert_eq!(dept_stats["totalUsers"].as_i64(), Some(2)); // dept_viewer + user_passkey
    assert_eq!(dept_stats["mfaEnabledUsers"].as_i64(), Some(1)); // user_passkey only
    assert_eq!(dept_stats["activeUsers30d"].as_i64(), Some(2)); // dept_viewer + user_passkey
    assert_eq!(dept_stats["previousActiveUsers30d"].as_i64(), Some(0));
    assert!(dept_stats["activeUsers30dChangePercent"].is_null());
    assert_eq!(dept_stats["newUsers7d"].as_i64(), Some(1)); // user_passkey created 2 days ago

    // 3. Verify UserResponse MFA fields & filtering on /api/v1/users and /api/v1/users/{id}
    let (status, _, mfa_true_page) = send_json(
        &app,
        Method::GET,
        "/api/v1/users?mfaEnabled=true&pageSize=50",
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mfa_items = mfa_true_page["items"].as_array().expect("mfa true items");
    assert_eq!(mfa_items.len(), 3);
    for item in mfa_items {
        assert_eq!(item["mfaEnabled"].as_bool(), Some(true));
        let obj = item.as_object().expect("user object");
        for forbidden in [
            "passwordHash",
            "totpSecret",
            "totpSecretCiphertext",
            "credential",
            "credentialId",
            "recoveryCodes",
        ] {
            assert!(!obj.contains_key(forbidden), "must not leak {forbidden}");
        }
    }

    let (status, _, totp_detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/users/{user_totp}"),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(totp_detail["mfaEnabled"].as_bool(), Some(true));
    assert_eq!(totp_detail["mfaMethods"], json!(["totp"]));

    let (status, _, passkey_detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/users/{user_passkey}"),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(passkey_detail["mfaEnabled"].as_bool(), Some(true));
    assert_eq!(passkey_detail["mfaMethods"], json!(["passkey"]));

    let (status, _, both_detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/users/{user_both}"),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(both_detail["mfaEnabled"].as_bool(), Some(true));
    assert_eq!(both_detail["mfaMethods"], json!(["totp", "passkey"]));

    let (status, _, none_detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/users/{user_none_suspended}"),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(none_detail["mfaEnabled"].as_bool(), Some(false));
    assert_eq!(none_detail["mfaMethods"], json!([]));

    let (status, _, mfa_false_page) = send_json(
        &app,
        Method::GET,
        "/api/v1/users?mfaEnabled=false&pageSize=50",
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mfa_false_items = mfa_false_page["items"].as_array().expect("mfa false items");
    assert!(mfa_false_items
        .iter()
        .all(|item| item["mfaEnabled"].as_bool() == Some(false)));
    assert!(mfa_false_items
        .iter()
        .any(|item| item["id"].as_i64() == Some(user_none_suspended)));

    // 4. Verify audit log exact filtering by targetType & targetId + limit & cursor pagination
    for i in 0..5 {
        let action = format!("user.update.step{i}");
        insert_target_audit(
            pool,
            TargetAuditSeed {
                actor_user_id: operator_id,
                action: &action,
                target_type: "user",
                target_id: user_totp,
                org_id,
                dept_id: root_dept_id,
                seconds_ago: 100 - i * 10,
            },
        )
        .await;
    }
    insert_target_audit(
        pool,
        TargetAuditSeed {
            actor_user_id: operator_id,
            action: "user.update.other",
            target_type: "user",
            target_id: user_both,
            org_id,
            dept_id: root_dept_id,
            seconds_ago: 5,
        },
    )
    .await;
    insert_target_audit(
        pool,
        TargetAuditSeed {
            actor_user_id: operator_id,
            action: "role.update.same_id",
            target_type: "role",
            target_id: user_totp,
            org_id,
            dept_id: root_dept_id,
            seconds_ago: 3,
        },
    )
    .await;

    let (status, _, first_page) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/audit-logs?targetType=user&targetId={user_totp}&pageSize=3"),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "audit filter failed: {first_page}");
    assert_eq!(first_page["total"].as_i64(), Some(5));
    let first_items = first_page["items"].as_array().expect("first audit items");
    assert_eq!(first_items.len(), 3);
    assert_eq!(first_items[0]["action"].as_str(), Some("user.update.step4"));
    assert_eq!(first_items[1]["action"].as_str(), Some("user.update.step3"));
    assert_eq!(first_items[2]["action"].as_str(), Some("user.update.step2"));
    for item in first_items {
        assert_eq!(item["targetType"].as_str(), Some("user"));
        assert_eq!(item["targetId"].as_i64(), Some(user_totp));
    }

    let next_cursor = first_page["nextCursor"]
        .as_str()
        .expect("cursor for remaining 2 items");
    let (status, _, second_page) = send_json(
        &app,
        Method::GET,
        &format!(
            "/api/v1/audit-logs?targetType=user&targetId={user_totp}&pageSize=3&cursor={next_cursor}"
        ),
        Some(&admin_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let second_items = second_page["items"].as_array().expect("second audit items");
    assert_eq!(second_items.len(), 2);
    assert!(second_page["nextCursor"].is_null());

    let seen_ids: BTreeSet<i64> = first_items
        .iter()
        .chain(second_items.iter())
        .map(|item| item["id"].as_i64().expect("audit id"))
        .collect();
    assert_eq!(
        seen_ids.len(),
        5,
        "cursor pagination must not duplicate rows"
    );

    // Department-scoped user cannot read root-dept target user's audit logs
    let (status, _, scoped_audit) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/audit-logs?targetType=user&targetId={user_totp}&pageSize=3"),
        Some(&dept_cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(scoped_audit["total"].as_i64(), Some(0));
    assert_eq!(scoped_audit["items"].as_array().map(Vec::len), Some(0));

    // Invalid targetId rejected with 422
    for invalid_id in ["0", "-7"] {
        let (status, _, _) = send_json(
            &app,
            Method::GET,
            &format!("/api/v1/audit-logs?targetType=user&targetId={invalid_id}"),
            Some(&admin_cookie),
            None,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    db.cleanup().await;
}
