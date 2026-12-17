mod common;

use arc_admin_backend::access::{ActorContext, DataScope};
use arc_admin_backend::auth::{self, AuthSessionConfig, CSRF_HEADER};
use arc_admin_backend::mfa::MfaConfig;
use arc_admin_backend::models::{
    AssignRolesRequest, AuditLogQuery, BatchAssignRolesRequest, BatchUserIdsRequest,
    ChangePasswordRequest, CreateDepartmentRequest, CreateRoleRequest, CreateUserRequest,
    NullablePatch, PageQuery, UpdateDepartmentRequest, UpdateRolePermissionsRequest,
    UpdateRoleRequest, UpdateUserRequest,
};
use arc_admin_backend::services::auth::LoginContext;
use arc_admin_backend::{build_router, repositories, services, ApiError, AppState};
use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use common::IsolatedTestDb;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use std::collections::BTreeSet;
use std::net::SocketAddr;
use std::sync::Arc;
use totp_rs::Secret;
use tower::ServiceExt;
use uuid::Uuid;

const SESSION_COOKIE: &str = "arc_session";
const CSRF_COOKIE: &str = "arc_csrf";

fn runtime_password() -> String {
    format!("RegPass-{}!", Uuid::new_v4().simple())
}

fn test_auth_config(max_failures: i32) -> Arc<AuthSessionConfig> {
    Arc::new(AuthSessionConfig {
        session_ttl_secs: 3_600,
        session_idle_timeout_secs: 1_800,
        persistent_session_ttl_secs: 86_400,
        persistent_session_idle_timeout_secs: 43_200,
        max_sessions_per_user: 10,
        login_max_failures: max_failures,
        login_ip_max_failures: 50,
        login_account_ip_max_failures: max_failures,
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

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    step_up: Option<&str>,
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
    if let Some(step_up) = step_up {
        builder = builder.header("x-step-up-token", step_up);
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
            40_123,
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

async fn create_active_user(
    pool: &sqlx::PgPool,
    username: &str,
    password: &str,
    department_id: Option<i64>,
) -> i64 {
    let (org_id, default_dept) = repositories::organizations::default_assignment(pool)
        .await
        .expect("default assignment");
    let password_hash = services::auth::hash_password(password).expect("hash password");
    let mut tx = pool.begin().await.expect("begin tx");
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO users (username, password_hash, display_name, email, status, organization_id, department_id)
         VALUES ($1, $2, $3, $4, 'active', $5, $6)
         RETURNING id",
    )
    .bind(username)
    .bind(&password_hash)
    .bind(username)
    .bind(format!("{username}@example.com"))
    .bind(org_id)
    .bind(department_id.or(default_dept))
    .fetch_one(&mut *tx)
    .await
    .expect("insert user");
    tx.commit().await.expect("commit user");
    id
}

async fn assign_roles_raw(pool: &sqlx::PgPool, user_id: i64, role_ids: &[i64]) {
    let mut tx = pool.begin().await.expect("begin tx");
    repositories::users::assign_roles(&mut tx, user_id, role_ids)
        .await
        .expect("assign roles");
    tx.commit().await.expect("commit");
}

async fn enroll_totp(pool: &sqlx::PgPool, mfa: &MfaConfig, user_id: i64) -> Vec<u8> {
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
    tx.commit().await.expect("commit");
    secret
}

#[tokio::test]
async fn rbac_dominance_data_scope_and_role_mutation_regressions() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let (org_id, root_dept_id) = repositories::organizations::default_assignment(pool)
        .await
        .expect("default assignment");
    let password = runtime_password();

    let user_read_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'user:directory:read'")
            .fetch_one(pool)
            .await
            .expect("user read");
    let user_write_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'user:write'")
            .fetch_one(pool)
            .await
            .expect("user write");
    let user_roles_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'user:roles:write'")
            .fetch_one(pool)
            .await
            .expect("user roles");
    let user_deact_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'user:admin:deactivate'")
            .fetch_one(pool)
            .await
            .expect("user deact");
    let role_read_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'role:directory:read'")
            .fetch_one(pool)
            .await
            .expect("role read");
    let role_write_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'role:write'")
            .fetch_one(pool)
            .await
            .expect("role write");
    let role_perm_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'role:permissions:write'")
            .fetch_one(pool)
            .await
            .expect("role perm");
    let perm_read_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'permission:directory:read'")
            .fetch_one(pool)
            .await
            .expect("perm read");
    let audit_read_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'audit:logs:read'")
            .fetch_one(pool)
            .await
            .expect("audit read");

    // Create a department-scoped manager role (without audit:logs:read or super_admin:grant)
    let dept_mgr_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "dept_mgr_reg".to_string(),
            name: "部门管理员".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("primary".to_string()),
            description: None,
            data_scope: Some("department".to_string()),
            permission_ids: Some(vec![
                user_read_id,
                user_write_id,
                user_roles_id,
                user_deact_id,
                role_read_id,
                role_write_id,
                role_perm_id,
                perm_read_id,
            ]),
        },
        true,
    )
    .await
    .expect("dept mgr role");

    // Higher-scope role (organization) with fewer permissions (only user:directory:read)
    let org_reader_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "org_reader_reg".to_string(),
            name: "组织查看员".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("neutral".to_string()),
            description: None,
            data_scope: Some("organization".to_string()),
            permission_ids: Some(vec![user_read_id]),
        },
        true,
    )
    .await
    .expect("org reader role");

    // Same-scope role holding an extra permission absent from dept_mgr (audit:logs:read)
    let auditor_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "dept_auditor_reg".to_string(),
            name: "部门审计员".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("neutral".to_string()),
            description: None,
            data_scope: Some("department".to_string()),
            permission_ids: Some(vec![audit_read_id]),
        },
        true,
    )
    .await
    .expect("auditor role");

    // Low-privilege role for self-role-assignment check
    let basic_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "basic_reg".to_string(),
            name: "基础角色".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("neutral".to_string()),
            description: None,
            data_scope: Some("self".to_string()),
            permission_ids: Some(vec![user_read_id]),
        },
        true,
    )
    .await
    .expect("basic role");

    let mgr_id = create_active_user(pool, "reg_dept_mgr", &password, root_dept_id).await;
    let org_user_id = create_active_user(pool, "reg_org_user", &password, root_dept_id).await;
    let auditor_user_id = create_active_user(pool, "reg_auditor", &password, root_dept_id).await;
    let plain_user_id = create_active_user(pool, "reg_plain", &password, root_dept_id).await;

    assign_roles_raw(pool, mgr_id, &[dept_mgr_role.id]).await;
    assign_roles_raw(pool, org_user_id, &[org_reader_role.id]).await;
    assign_roles_raw(pool, auditor_user_id, &[auditor_role.id]).await;

    let mgr_perms: BTreeSet<String> =
        repositories::permissions::permission_codes_by_user(pool, mgr_id)
            .await
            .expect("mgr perms")
            .into_iter()
            .collect();
    let mgr_actor = ActorContext {
        user_id: mgr_id,
        session_id: 1,
        organization_id: org_id,
        department_id: root_dept_id,
        data_scope: DataScope::Department,
        permission_codes: mgr_perms,
    };

    // Finding #1: dominance check blocks update/delete/batch-delete/assign_roles/batch-assign on
    // targets with higher data_scope or extra permissions
    let update_req = UpdateUserRequest {
        display_name: Some("篡改名".to_string()),
        email: NullablePatch::Missing,
        status: None,
        department_id: None,
        password: None,
    };
    assert!(matches!(
        services::users::update(
            pool,
            org_user_id,
            Some(&mgr_actor),
            &update_req,
            false,
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::update(
            pool,
            auditor_user_id,
            Some(&mgr_actor),
            &update_req,
            false,
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::delete(pool, org_user_id, Some(&mgr_actor)).await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::delete_many(
            pool,
            Some(&mgr_actor),
            &BatchUserIdsRequest {
                user_ids: vec![auditor_user_id]
            }
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::assign_roles(
            pool,
            Some(&mgr_actor),
            auditor_user_id,
            &AssignRolesRequest {
                role_ids: vec![basic_role.id]
            },
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::assign_roles_many(
            pool,
            Some(&mgr_actor),
            &BatchAssignRolesRequest {
                user_ids: vec![org_user_id],
                role_ids: vec![basic_role.id]
            },
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));

    // Finding #2: data-scope escalation via role assignment & self-role assignment blocked
    assert!(matches!(
        services::users::assign_roles(
            pool,
            Some(&mgr_actor),
            mgr_id,
            &AssignRolesRequest {
                role_ids: vec![basic_role.id]
            },
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::assign_roles(
            pool,
            Some(&mgr_actor),
            plain_user_id,
            &AssignRolesRequest {
                role_ids: vec![org_reader_role.id]
            },
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::users::create(
            pool,
            &mgr_actor,
            &CreateUserRequest {
                username: "esc_user".to_string(),
                password: runtime_password(),
                display_name: "Esc".to_string(),
                email: Some("   ".to_string()),
                status: None,
                department_id: None,
                role_ids: Some(vec![org_reader_role.id]),
            },
            false,
            false
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));

    // Finding #2: role mutation blocked if role data_scope or existing permissions exceed actor
    assert!(matches!(
        services::roles::update(
            pool,
            Some(mgr_id),
            DataScope::Department,
            org_reader_role.id,
            &UpdateRoleRequest {
                name: Some("越权改名".to_string()),
                category: None,
                icon: NullablePatch::Missing,
                color: None,
                description: NullablePatch::Missing,
                data_scope: None,
                is_active: None,
            }
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::roles::assign_permissions(
            pool,
            Some(mgr_id),
            DataScope::Department,
            org_reader_role.id,
            &UpdateRolePermissionsRequest {
                permission_ids: vec![user_read_id],
            }
        )
        .await,
        Err(ApiError::Forbidden(_))
    ));
    assert!(matches!(
        services::roles::delete(pool, Some(mgr_id), DataScope::Department, auditor_role.id).await,
        Err(ApiError::Forbidden(_))
    ));

    // Finding #13: whitespace-only email trimmed to None on create
    let created_plain = services::users::create(
        pool,
        &mgr_actor,
        &CreateUserRequest {
            username: "trim_email_user".to_string(),
            password: runtime_password(),
            display_name: "Trim Email".to_string(),
            email: Some("   ".to_string()),
            status: None,
            department_id: None,
            role_ids: Some(vec![basic_role.id]),
        },
        false,
        false,
    )
    .await
    .expect("create user with whitespace email");
    assert_eq!(created_plain.email, None);

    // Finding #14: inactive roles filtered from role_names_by_user
    services::roles::update(
        pool,
        None,
        DataScope::All,
        basic_role.id,
        &UpdateRoleRequest {
            name: None,
            category: None,
            icon: NullablePatch::Missing,
            color: None,
            description: NullablePatch::Missing,
            data_scope: None,
            is_active: Some(false),
        },
    )
    .await
    .expect("deactivate basic role");
    let visible_roles = repositories::users::role_names_by_user(pool, created_plain.id)
        .await
        .expect("role names");
    assert!(
        visible_roles.is_empty(),
        "deactivated role must be filtered out: {visible_roles:?}"
    );

    db.cleanup().await;
}

#[tokio::test]
async fn mfa_challenge_invalidation_totp_replay_reauth_throttle_and_single_conn_pool() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let auth_cfg = test_auth_config(2);
    let mfa_cfg = test_mfa_config();
    let password = runtime_password();

    // Finding #15: record_login_failure locks on initial INSERT when max_failures == 1
    let mut tx = pool.begin().await.expect("begin tx");
    let lock = repositories::auth_sessions::record_login_failure(
        &mut tx,
        &auth::token_hash("first-try-lock"),
        1,
        900,
        600,
    )
    .await
    .expect("record failure");
    tx.commit().await.expect("commit");
    assert!(lock.is_some(), "max_failures=1 must lock on initial INSERT");

    // Finding #3 & #4: MFA challenge invalidation & TOTP login replay protection
    let user_id = create_active_user(pool, "mfa_sec_user", &password, None).await;
    let secret = enroll_totp(pool, &mfa_cfg, user_id).await;
    let user_row = repositories::users::find_by_id(pool, user_id)
        .await
        .expect("find")
        .expect("exists");

    // Issue pending MFA challenge, then change password -> challenge must be invalidated
    let challenge = services::mfa::begin_login(
        pool,
        &mfa_cfg,
        &user_row,
        false,
        LoginContext {
            account: auth::token_hash("acc1"),
            source_ip: auth::token_hash("ip1"),
            account_ip: auth::token_hash("accip1"),
            token_version: user_row.token_version,
        },
    )
    .await
    .expect("begin login")
    .expect("mfa challenge");
    let token_before_pw_change = challenge.challenge_token.expect("challenge token");

    let new_password = runtime_password();
    services::auth::change_password(
        pool,
        &auth_cfg,
        user_id,
        &ChangePasswordRequest {
            current_password: password.clone(),
            new_password: new_password.clone(),
        },
    )
    .await
    .expect("change password");

    let code = mfa_cfg
        .totp("mfa_sec_user", secret.clone())
        .expect("totp")
        .generate_current()
        .to_string();
    assert!(matches!(
        services::mfa::verify_totp(pool, &auth_cfg, &mfa_cfg, &token_before_pw_change, &code).await,
        Err(ApiError::Unauthorized)
    ));

    // Also verify stale token_version inside challenge state is rejected even if unconsumed
    let updated_user = repositories::users::find_by_id(pool, user_id)
        .await
        .expect("find")
        .expect("exists");
    assert!(updated_user.token_version > user_row.token_version);
    let stale_challenge = services::mfa::begin_login(
        pool,
        &mfa_cfg,
        &updated_user,
        false,
        LoginContext {
            account: auth::token_hash("acc2"),
            source_ip: auth::token_hash("ip2"),
            account_ip: auth::token_hash("accip2"),
            token_version: user_row.token_version, // stale version
        },
    )
    .await
    .expect("begin login")
    .expect("mfa challenge");
    assert!(matches!(
        services::mfa::verify_totp(
            pool,
            &auth_cfg,
            &mfa_cfg,
            stale_challenge.challenge_token.as_deref().expect("token"),
            &code
        )
        .await,
        Err(ApiError::Unauthorized)
    ));

    // Issue fresh challenge and verify TOTP login on a 1-connection pool (Finding #7 + #4)
    let single_conn_pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(5))
        .connect(db.database_url())
        .await
        .expect("connect 1-conn pool");

    let fresh_challenge = services::mfa::begin_login(
        &single_conn_pool,
        &mfa_cfg,
        &updated_user,
        false,
        LoginContext {
            account: auth::token_hash("acc3"),
            source_ip: auth::token_hash("ip3"),
            account_ip: auth::token_hash("accip3"),
            token_version: updated_user.token_version,
        },
    )
    .await
    .expect("begin login")
    .expect("mfa challenge");
    let first_login = services::mfa::verify_totp(
        &single_conn_pool,
        &auth_cfg,
        &mfa_cfg,
        fresh_challenge.challenge_token.as_deref().expect("token"),
        &code,
    )
    .await
    .expect("first TOTP login must succeed without deadlocking single-conn pool");
    assert!(first_login.response.user.is_some());

    // Replaying the exact same TOTP code on a second login challenge must fail!
    let replay_challenge = services::mfa::begin_login(
        pool,
        &mfa_cfg,
        &updated_user,
        false,
        LoginContext {
            account: auth::token_hash("acc4"),
            source_ip: auth::token_hash("ip4"),
            account_ip: auth::token_hash("accip4"),
            token_version: updated_user.token_version,
        },
    )
    .await
    .expect("begin replay login")
    .expect("mfa challenge");
    assert!(matches!(
        services::mfa::verify_totp(
            pool,
            &auth_cfg,
            &mfa_cfg,
            replay_challenge.challenge_token.as_deref().expect("token"),
            &code
        )
        .await,
        Err(ApiError::Unauthorized)
    ));

    // Deactivating user invalidates pending MFA challenge
    let active_challenge = services::mfa::begin_login(
        pool,
        &mfa_cfg,
        &updated_user,
        false,
        LoginContext {
            account: auth::token_hash("acc5"),
            source_ip: auth::token_hash("ip5"),
            account_ip: auth::token_hash("accip5"),
            token_version: updated_user.token_version,
        },
    )
    .await
    .expect("begin login")
    .expect("mfa challenge");
    services::users::update(
        pool,
        user_id,
        None,
        &UpdateUserRequest {
            display_name: None,
            email: NullablePatch::Missing,
            status: Some("suspended".to_string()),
            department_id: None,
            password: None,
        },
        true,
        false,
    )
    .await
    .expect("suspend user");
    assert!(matches!(
        services::mfa::verify_totp(
            pool,
            &auth_cfg,
            &mfa_cfg,
            active_challenge.challenge_token.as_deref().expect("token"),
            &code
        )
        .await,
        Err(ApiError::Unauthorized)
    ));

    // Finding #10: authenticated re-auth throttling + password length bound + audit log
    let throttle_user_id = create_active_user(pool, "reauth_throttle_user", &password, None).await;
    let oversized_password = "x".repeat(services::auth::MAX_PASSWORD_LENGTH + 1);
    let err1 = services::auth::verify_current_password(
        pool,
        &auth_cfg,
        throttle_user_id,
        &oversized_password,
    )
    .await;
    assert!(matches!(err1, Err(ApiError::Validation(_))));
    let wrong_pw = runtime_password();
    let err2 =
        services::auth::verify_current_password(pool, &auth_cfg, throttle_user_id, &wrong_pw).await;
    assert!(matches!(err2, Err(ApiError::RateLimited { .. })));
    // Even the correct password is now locked out!
    let err3 =
        services::auth::verify_current_password(pool, &auth_cfg, throttle_user_id, &password).await;
    assert!(matches!(err3, Err(ApiError::RateLimited { .. })));

    let audit_count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_logs WHERE actor_user_id = $1 AND action = 'auth.reauth.failure'",
    )
    .bind(throttle_user_id)
    .fetch_one(pool)
    .await
    .expect("count reauth audit logs");
    assert_eq!(audit_count, 2);

    single_conn_pool.close().await;
    db.cleanup().await;
}

#[tokio::test]
async fn department_delete_with_audit_logs_cycle_guard_and_audit_log_page_bounds() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let (org_id, root_dept_id) = repositories::organizations::default_assignment(pool)
        .await
        .expect("default assignment");
    let root_dept_id = root_dept_id.expect("root dept");
    let password = runtime_password();

    let all_permission_ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM permissions ORDER BY id")
        .fetch_all(pool)
        .await
        .expect("perms");
    let ops_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "ops_all_reg".to_string(),
            name: "运维总管".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("primary".to_string()),
            description: None,
            data_scope: Some("all".to_string()),
            permission_ids: Some(all_permission_ids),
        },
        true,
    )
    .await
    .expect("ops role");

    let admin_id = create_active_user(pool, "dept_ops_admin", &password, Some(root_dept_id)).await;
    assign_roles_raw(pool, admin_id, &[ops_role.id]).await;

    let all_perms: BTreeSet<String> =
        repositories::permissions::permission_codes_by_user(pool, admin_id)
            .await
            .expect("perms")
            .into_iter()
            .collect();
    let actor = ActorContext {
        user_id: admin_id,
        session_id: 1,
        organization_id: org_id,
        department_id: Some(root_dept_id),
        data_scope: DataScope::All,
        permission_codes: all_perms,
    };

    // Finding #6: create department, move user in, record audit log tied to that dept, move user out, delete dept
    let temp_dept = services::departments::create(
        pool,
        &actor,
        &CreateDepartmentRequest {
            parent_id: root_dept_id,
            code: "temp_audit_dept".to_string(),
            name: "临时审计部门".to_string(),
            status: Some("active".to_string()),
        },
    )
    .await
    .expect("create temp dept");

    let member_id =
        create_active_user(pool, "dept_audit_member", &password, Some(temp_dept.id)).await;
    let mut tx = pool.begin().await.expect("begin tx");
    repositories::audit_logs::record(
        &mut tx,
        Some(member_id),
        "department.test.event",
        "user",
        Some(member_id),
        json!({"ok": true}),
    )
    .await
    .expect("record audit log");
    tx.commit().await.expect("commit");

    // Move member back to root so temp_dept is empty
    services::users::update(
        pool,
        member_id,
        Some(&actor),
        &UpdateUserRequest {
            display_name: None,
            email: NullablePatch::Missing,
            status: None,
            department_id: Some(root_dept_id),
            password: None,
        },
        true,
        true,
    )
    .await
    .expect("move member back to root");

    // Deleting the empty department MUST succeed even though audit_logs references its ID!
    services::departments::delete(pool, &actor, temp_dept.id)
        .await
        .expect("deleting empty dept with historical audit logs must succeed");

    // Finding #8: department hierarchy cycle rejected inside transaction too
    let parent_dept = services::departments::create(
        pool,
        &actor,
        &CreateDepartmentRequest {
            parent_id: root_dept_id,
            code: "cycle_parent".to_string(),
            name: "父部门".to_string(),
            status: Some("active".to_string()),
        },
    )
    .await
    .expect("parent dept");
    let child_dept = services::departments::create(
        pool,
        &actor,
        &CreateDepartmentRequest {
            parent_id: parent_dept.id,
            code: "cycle_child".to_string(),
            name: "子部门".to_string(),
            status: Some("active".to_string()),
        },
    )
    .await
    .expect("child dept");
    assert!(matches!(
        services::departments::update(
            pool,
            &actor,
            parent_dept.id,
            &UpdateDepartmentRequest {
                parent_id: Some(child_dept.id),
                code: None,
                name: None,
                status: None,
            }
        )
        .await,
        Err(ApiError::Validation(_))
    ));

    // Finding #9: audit_logs huge page returns 422 recommending cursor
    let app = build_router(AppState {
        pool: pool.clone(),
        auth: test_auth_config(5),
        mfa: test_mfa_config(),
    });
    let (status, headers, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        None,
        None,
        Some(json!({
            "username": "dept_ops_admin",
            "password": password,
            "remember": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (cookie, csrf) = extract_cookies(&headers);

    let (status, _, body) = send_json(
        &app,
        Method::GET,
        "/api/v1/audit-logs?page=10001",
        Some(&cookie),
        Some(&csrf),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"]["code"], "VALIDATION_ERROR");
    assert!(body["error"]["message"]
        .as_str()
        .expect("message")
        .contains("cursor"));

    let (status, _, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/audit-logs?page={}", i64::MAX),
        Some(&cookie),
        Some(&csrf),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    db.cleanup().await;
}

async fn seed_org_dept_user(
    pool: &sqlx::PgPool,
    org_code: &str,
    dept_code: &str,
    username: &str,
) -> (i64, i64, i64) {
    let org_id: i64 =
        sqlx::query_scalar("INSERT INTO organizations (code, name) VALUES ($1, $1) RETURNING id")
            .bind(org_code)
            .fetch_one(pool)
            .await
            .expect("insert org");
    let dept_id: i64 = sqlx::query_scalar(
        "INSERT INTO departments (organization_id, code, name) VALUES ($1, $2, $2) RETURNING id",
    )
    .bind(org_id)
    .bind(dept_code)
    .fetch_one(pool)
    .await
    .expect("insert dept");
    let password_hash = services::auth::hash_password(&runtime_password()).expect("hash password");
    let user_id: i64 = sqlx::query_scalar(
        "INSERT INTO users (username, password_hash, display_name, email, status, organization_id, department_id)
         VALUES ($1, $2, $1, $3, 'active', $4, $5)
         RETURNING id",
    )
    .bind(username)
    .bind(&password_hash)
    .bind(format!("{username}@example.com"))
    .bind(org_id)
    .bind(dept_id)
    .fetch_one(pool)
    .await
    .expect("insert user");
    (org_id, dept_id, user_id)
}

#[tokio::test]
async fn audit_logs_cursor_pagination_exceeds_page_10000_and_preserves_previous_page() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();

    let (org_id, dept_id, admin_id) =
        seed_org_dept_user(pool, "org_audit_deep", "root", "audit_deep_admin").await;
    let actor = ActorContext {
        user_id: admin_id,
        session_id: 1,
        organization_id: org_id,
        department_id: Some(dept_id),
        data_scope: DataScope::All,
        permission_codes: BTreeSet::from(["audit:logs:read".to_string()]),
    };

    for idx in 1..=5_i64 {
        let mut tx = pool.begin().await.expect("begin tx");
        repositories::audit_logs::record(
            &mut tx,
            Some(admin_id),
            "audit.deep.pagination",
            "user",
            Some(idx),
            json!({ "seq": idx }),
        )
        .await
        .expect("record audit log");
        tx.commit().await.expect("commit tx");
    }

    let page_1 = services::audit_logs::list(
        pool,
        &actor,
        &AuditLogQuery {
            page: Some(1),
            page_size: Some(2),
            keyword: None,
            action: Some("audit.deep.pagination".to_string()),
            target_type: None,
            target_id: None,
            cursor: None,
        },
    )
    .await
    .expect("first page");
    assert_eq!(page_1.total, 5);
    assert_eq!(page_1.items.len(), 2);
    let cursor_2 = page_1.next_cursor.clone().expect("cursor to page 2");

    let page_2_with_huge_page = services::audit_logs::list(
        pool,
        &actor,
        &AuditLogQuery {
            page: Some(10_001),
            page_size: Some(2),
            keyword: None,
            action: Some("audit.deep.pagination".to_string()),
            target_type: None,
            target_id: None,
            cursor: Some(cursor_2.clone()),
        },
    )
    .await
    .expect("cursor page past 10000 must succeed");
    assert_eq!(page_2_with_huge_page.total, 5);
    assert_eq!(page_2_with_huge_page.items.len(), 2);
    let cursor_3 = page_2_with_huge_page
        .next_cursor
        .clone()
        .expect("cursor to page 3");

    let page_2_cursor_only = services::audit_logs::list(
        pool,
        &actor,
        &AuditLogQuery {
            page: None,
            page_size: Some(2),
            keyword: None,
            action: Some("audit.deep.pagination".to_string()),
            target_type: None,
            target_id: None,
            cursor: Some(cursor_2.clone()),
        },
    )
    .await
    .expect("cursor-only page must succeed");
    assert_eq!(
        page_2_cursor_only
            .items
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
        page_2_with_huge_page
            .items
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
    );

    let last_page = services::audit_logs::list(
        pool,
        &actor,
        &AuditLogQuery {
            page: Some(10_001),
            page_size: Some(2),
            keyword: None,
            action: Some("audit.deep.pagination".to_string()),
            target_type: None,
            target_id: None,
            cursor: Some(cursor_3),
        },
    )
    .await
    .expect("last page with cursor past 10000");
    assert_eq!(last_page.items.len(), 1);
    assert_eq!(last_page.next_cursor, None);

    // Navigating back using the previous page's cursor returns the exact page 2 records.
    let back_to_page_2 = services::audit_logs::list(
        pool,
        &actor,
        &AuditLogQuery {
            page: None,
            page_size: Some(2),
            keyword: None,
            action: Some("audit.deep.pagination".to_string()),
            target_type: None,
            target_id: None,
            cursor: Some(cursor_2),
        },
    )
    .await
    .expect("previous page via saved cursor");
    assert_eq!(
        back_to_page_2
            .items
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
        page_2_with_huge_page
            .items
            .iter()
            .map(|item| item.id)
            .collect::<Vec<_>>(),
    );

    // Without cursor, page > 10000 is still rejected; with invalid cursor, validation error is returned.
    assert!(matches!(
        services::audit_logs::list(
            pool,
            &actor,
            &AuditLogQuery {
                page: Some(10_001),
                page_size: Some(2),
                keyword: None,
                action: Some("audit.deep.pagination".to_string()),
                target_type: None,
                target_id: None,
                cursor: None,
            },
        )
        .await,
        Err(ApiError::Validation(_))
    ));
    assert!(matches!(
        services::audit_logs::list(
            pool,
            &actor,
            &AuditLogQuery {
                page: Some(10_001),
                page_size: Some(2),
                keyword: None,
                action: Some("audit.deep.pagination".to_string()),
                target_type: None,
                target_id: None,
                cursor: Some("invalid-cursor".to_string()),
            },
        )
        .await,
        Err(ApiError::Validation(_))
    ));

    db.cleanup().await;
}

#[tokio::test]
async fn user_search_treats_lowercase_all_same_as_uppercase_all() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();

    let (org_id, dept_id, admin_id) =
        seed_org_dept_user(pool, "org_user_kw", "root", "kw_admin").await;
    let hash = services::auth::hash_password(&runtime_password()).expect("hash");
    for (username, display_name, email) in [
        ("operator", "Operator", "operator@example.com"),
        ("sally", "Sally", "sally@example.com"),
        ("bob", "Bob", "bob@example.com"),
    ] {
        sqlx::query(
            "INSERT INTO users (username, password_hash, display_name, email, status, organization_id, department_id)
             VALUES ($1, $2, $3, $4, 'active', $5, $6)",
        )
        .bind(username)
        .bind(&hash)
        .bind(display_name)
        .bind(email)
        .bind(org_id)
        .bind(dept_id)
        .execute(pool)
        .await
        .expect("insert user");
    }

    let actor = ActorContext {
        user_id: admin_id,
        session_id: 1,
        organization_id: org_id,
        department_id: Some(dept_id),
        data_scope: DataScope::Organization,
        permission_codes: BTreeSet::from(["user:directory:read".to_string()]),
    };

    for keyword in ["all", "ALL", "sally"] {
        let page = services::users::list(
            pool,
            &actor,
            &PageQuery {
                page: Some(1),
                page_size: Some(20),
                keyword: Some(keyword.to_string()),
                status: None,
                role: None,
                mfa_enabled: None,
                sort_by: None,
                sort_direction: None,
            },
        )
        .await
        .expect("list users by keyword");
        assert_eq!(page.total, 1, "keyword {keyword:?} total");
        let usernames: Vec<&str> = page.items.iter().map(|u| u.username.as_str()).collect();
        assert_eq!(usernames, vec!["sally"], "keyword {keyword:?} items");
    }

    let unfiltered = services::users::list(
        pool,
        &actor,
        &PageQuery {
            page: Some(1),
            page_size: Some(20),
            keyword: None,
            status: Some("all".to_string()),
            role: Some("all".to_string()),
            mfa_enabled: None,
            sort_by: None,
            sort_direction: None,
        },
    )
    .await
    .expect("list users with select all filters");
    assert_eq!(unfiltered.total, 4);
    assert_eq!(unfiltered.items.len(), 4);

    db.cleanup().await;
}
