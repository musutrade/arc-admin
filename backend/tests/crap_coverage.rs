mod common;

use arc_admin_backend::access::DataScope;
use arc_admin_backend::auth::{AuthSessionConfig, CSRF_HEADER};

const SESSION_COOKIE: &str = "arc_session";
const CSRF_COOKIE: &str = "arc_csrf";
use arc_admin_backend::mfa::MfaConfig;
use arc_admin_backend::models::{
    CreateRoleRequest, LoginStatusSchema, MfaFactorRevokeRequest,
    MfaPasskeyRegistrationStartRequest, NullablePatch, UpdateRolePermissionsRequest,
    UpdateRoleRequest, UserResponse,
};
use arc_admin_backend::services::auth::LoginContext;
use arc_admin_backend::{build_router, repositories, services, AppState};
use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use common::IsolatedTestDb;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::net::SocketAddr;
use std::sync::Arc;
use totp_rs::Secret;
use tower::ServiceExt;
use uuid::Uuid;
use webauthn_rs::prelude::{PublicKeyCredential, RegisterPublicKeyCredential};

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
    format!("TestPass-{}!", Uuid::new_v4().simple())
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
            40000,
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
    display_name: &str,
) -> i64 {
    let (org_id, dept_id) = repositories::organizations::default_assignment(pool)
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
    .bind(display_name)
    .bind(format!("{username}@example.com"))
    .bind(org_id)
    .bind(dept_id)
    .fetch_one(&mut *tx)
    .await
    .expect("insert user");
    tx.commit().await.expect("commit user");
    id
}

async fn enroll_totp_for_user(
    pool: &sqlx::PgPool,
    mfa: &MfaConfig,
    user_id: i64,
    username: &str,
) -> Vec<u8> {
    let secret_bytes = Secret::generate().as_ref().to_vec();
    let encrypted = mfa
        .encrypt_totp_secret(user_id, &secret_bytes)
        .expect("encrypt totp");
    let mut tx = pool.begin().await.expect("begin tx");
    repositories::mfa::ensure_settings(&mut tx, user_id, Uuid::new_v4())
        .await
        .expect("ensure mfa settings");
    repositories::mfa::enable_totp(&mut tx, user_id, &encrypted)
        .await
        .expect("enable totp");
    tx.commit().await.expect("commit totp");
    let _ = mfa
        .totp(username, secret_bytes.clone())
        .expect("build totp");
    secret_bytes
}

fn current_totp_code(mfa: &MfaConfig, username: &str, secret_bytes: &[u8]) -> String {
    mfa.totp(username, secret_bytes.to_vec())
        .expect("totp")
        .generate_current()
        .to_string()
}

#[tokio::test]
async fn batch_user_endpoints_and_role_permissions_delete_lifecycle() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let state = AppState {
        pool: pool.clone(),
        auth: test_auth_config(),
        mfa: test_mfa_config(),
    };
    let app = build_router(state);

    let password = runtime_test_password();
    let operator_id = create_active_user(pool, "batch_operator", &password, "批量操作员").await;

    let all_permission_ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM permissions ORDER BY id")
        .fetch_all(pool)
        .await
        .expect("fetch permission ids");
    let operator_role = services::roles::create(
        pool,
        None,
        DataScope::All,
        &CreateRoleRequest {
            code: "batch_operator_role".to_string(),
            name: "批量操作角色".to_string(),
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
    .expect("create operator role");

    let mut tx = pool.begin().await.expect("begin role tx");
    repositories::users::assign_roles(&mut tx, operator_id, &[operator_role.id])
        .await
        .expect("assign operator role");
    tx.commit().await.expect("commit operator role");

    // Login as non-super-admin operator (no MFA required, password step-up only)
    let (status, headers, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        None,
        None,
        Some(json!({
            "username": "batch_operator",
            "password": password,
            "remember": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (cookie, csrf) = extract_cookies(&headers);

    // Create a custom role, update its data scope, read & assign permissions
    let custom_role = services::roles::create(
        pool,
        Some(operator_id),
        DataScope::All,
        &CreateRoleRequest {
            code: "temp_auditor".to_string(),
            name: "临时审计员".to_string(),
            category: Some("custom".to_string()),
            icon: None,
            color: Some("neutral".to_string()),
            description: None,
            data_scope: Some("self".to_string()),
            permission_ids: None,
        },
        true,
    )
    .await
    .expect("create custom role");

    let updated_role = services::roles::update(
        pool,
        Some(operator_id),
        DataScope::All,
        custom_role.id,
        &UpdateRoleRequest {
            name: Some("临时审计员-更新".to_string()),
            category: None,
            icon: NullablePatch::Missing,
            color: None,
            description: NullablePatch::Missing,
            data_scope: Some("department".to_string()),
            is_active: None,
        },
    )
    .await
    .expect("update custom role scope");
    assert_eq!(updated_role.data_scope, "department");

    let initial_perms = services::roles::get_permissions(pool, custom_role.id)
        .await
        .expect("get permissions");
    assert!(initial_perms.permission_ids.is_empty());

    let user_read_id: i64 =
        sqlx::query_scalar("SELECT id FROM permissions WHERE code = 'user:directory:read'")
            .fetch_one(pool)
            .await
            .expect("user read permission id");
    services::roles::assign_permissions(
        pool,
        Some(operator_id),
        DataScope::All,
        custom_role.id,
        &UpdateRolePermissionsRequest {
            permission_ids: vec![user_read_id],
        },
    )
    .await
    .expect("assign permissions");
    let updated_perms = services::roles::get_permissions(pool, custom_role.id)
        .await
        .expect("get updated permissions");
    assert_eq!(updated_perms.permission_ids, vec![user_read_id]);

    // Create two target users for batch role assignment and batch deletion
    let target_a = create_active_user(pool, "batch_target_a", &password, "目标A").await;
    let target_b = create_active_user(pool, "batch_target_b", &password, "目标B").await;

    // Step-up & call PUT /api/v1/users/batch-roles
    let (status, _, step_up_body) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/me/step-up",
        Some(&cookie),
        Some(&csrf),
        None,
        Some(json!({
            "scope": services::step_up::USERS_ROLES_SCOPE,
            "currentPassword": password
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let roles_step_up = step_up_body["token"].as_str().expect("roles step-up token");

    let (status, _, _) = send_json(
        &app,
        Method::PUT,
        "/api/v1/users/batch-roles",
        Some(&cookie),
        Some(&csrf),
        Some(roles_step_up),
        Some(json!({
            "userIds": [target_a, target_b],
            "roleIds": [custom_role.id]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Step-up & call POST /api/v1/users/batch-delete
    let (status, _, step_up_body) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/me/step-up",
        Some(&cookie),
        Some(&csrf),
        None,
        Some(json!({
            "scope": services::step_up::USERS_DELETE_SCOPE,
            "currentPassword": password
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let delete_step_up = step_up_body["token"]
        .as_str()
        .expect("delete step-up token");

    let (status, _, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/users/batch-delete",
        Some(&cookie),
        Some(&csrf),
        Some(delete_step_up),
        Some(json!({
            "userIds": [target_a, target_b]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Now that both targets are soft-deleted, custom_role has 0 members and can be deleted
    services::roles::delete(pool, Some(operator_id), DataScope::All, custom_role.id)
        .await
        .expect("delete unassigned role");

    db.cleanup().await;
}

// ===== Minimal RFC 8152 / WebAuthn Level 2 software authenticator for tests =====
// Uses NIST P-256 generator G with private scalar d = 1 and nonce k = 1 so that
// signature (r = Gx, s = (z + Gx) mod n) verifies under standard ECDSA-P256-SHA256
// without requiring external cryptographic crates.

const P256_GX: [u8; 32] = [
    0x6b, 0x17, 0xd1, 0xf2, 0xe1, 0x2c, 0x42, 0x47, 0xf8, 0xbc, 0xe6, 0xe5, 0x63, 0xa4, 0x40, 0xf2,
    0x77, 0x03, 0x7d, 0x81, 0x2d, 0xeb, 0x33, 0xa0, 0xf4, 0xa1, 0x39, 0x45, 0xd8, 0x98, 0xc2, 0x96,
];

const P256_GY: [u8; 32] = [
    0x4f, 0xe3, 0x42, 0xe2, 0xfe, 0x1a, 0x7f, 0x9b, 0x8e, 0xe7, 0xeb, 0x4a, 0x7c, 0x0f, 0x9e, 0x16,
    0x2b, 0xce, 0x33, 0x57, 0x6b, 0x31, 0x5e, 0xce, 0xcb, 0xb6, 0x40, 0x68, 0x37, 0xbf, 0x51, 0xf5,
];

const P256_N: [u64; 4] = [
    0xffff_ffff_0000_0000,
    0xffff_ffff_ffff_ffff,
    0xbce6_faad_a717_9e84,
    0xf3b9_cac2_fc63_2551,
];

fn bytes_to_u256(bytes: &[u8; 32]) -> [u64; 4] {
    [
        u64::from_be_bytes(bytes[0..8].try_into().expect("limb 0")),
        u64::from_be_bytes(bytes[8..16].try_into().expect("limb 1")),
        u64::from_be_bytes(bytes[16..24].try_into().expect("limb 2")),
        u64::from_be_bytes(bytes[24..32].try_into().expect("limb 3")),
    ]
}

fn u256_to_bytes(limbs: [u64; 4]) -> [u8; 32] {
    let mut out = [0_u8; 32];
    for (i, limb) in limbs.iter().enumerate() {
        out[i * 8..(i + 1) * 8].copy_from_slice(&limb.to_be_bytes());
    }
    out
}

fn u256_gte(a: [u64; 4], b: [u64; 4]) -> bool {
    for i in 0..4 {
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}

fn u256_sub(a: [u64; 4], b: [u64; 4]) -> [u64; 4] {
    let mut out = [0_u64; 4];
    let mut borrow = 0_u128;
    for i in (0..4).rev() {
        let lhs = u128::from(a[i]);
        let rhs = u128::from(b[i]) + borrow;
        if lhs >= rhs {
            out[i] = (lhs - rhs) as u64;
            borrow = 0;
        } else {
            out[i] = ((1_u128 << 64) + lhs - rhs) as u64;
            borrow = 1;
        }
    }
    out
}

fn u256_add_mod_n(a: [u64; 4], b: [u64; 4]) -> [u64; 4] {
    let mut out = [0_u64; 4];
    let mut carry = 0_u128;
    for i in (0..4).rev() {
        let sum = u128::from(a[i]) + u128::from(b[i]) + carry;
        out[i] = sum as u64;
        carry = sum >> 64;
    }
    let mut reduced = out;
    if carry > 0 || u256_gte(reduced, P256_N) {
        reduced = u256_sub(reduced, P256_N);
    }
    if u256_gte(reduced, P256_N) {
        reduced = u256_sub(reduced, P256_N);
    }
    reduced
}

fn der_uint(bytes: &[u8; 32]) -> Vec<u8> {
    let mut slice = bytes.as_slice();
    while slice.len() > 1 && slice[0] == 0 {
        slice = &slice[1..];
    }
    let needs_pad = slice[0] & 0x80 != 0;
    let mut out = Vec::with_capacity(2 + usize::from(needs_pad) + slice.len());
    out.push(0x02);
    out.push((slice.len() + usize::from(needs_pad)) as u8);
    if needs_pad {
        out.push(0x00);
    }
    out.extend_from_slice(slice);
    out
}

fn sign_p256_d1_k1_der(message: &[u8]) -> Vec<u8> {
    let digest: [u8; 32] = Sha256::digest(message).into();
    let z = bytes_to_u256(&digest);
    let r = bytes_to_u256(&P256_GX);
    let s = u256_add_mod_n(z, r);
    let s_bytes = u256_to_bytes(s);
    let r_der = der_uint(&P256_GX);
    let s_der = der_uint(&s_bytes);
    let mut der = Vec::with_capacity(2 + r_der.len() + s_der.len());
    der.push(0x30);
    der.push((r_der.len() + s_der.len()) as u8);
    der.extend_from_slice(&r_der);
    der.extend_from_slice(&s_der);
    der
}

fn build_cose_p256_public_key() -> Vec<u8> {
    let mut key = Vec::with_capacity(77);
    key.push(0xA5); // map(5)
    key.extend_from_slice(&[0x01, 0x02]); // 1 (kty): 2 (EC2)
    key.extend_from_slice(&[0x03, 0x26]); // 3 (alg): -7 (ES256)
    key.extend_from_slice(&[0x20, 0x01]); // -1 (crv): 1 (P-256)
    key.extend_from_slice(&[0x21, 0x58, 0x20]); // -2 (x): bytes(32)
    key.extend_from_slice(&P256_GX);
    key.extend_from_slice(&[0x22, 0x58, 0x20]); // -3 (y): bytes(32)
    key.extend_from_slice(&P256_GY);
    key
}

fn build_registration_credential(
    challenge_b64: &str,
    cred_id: &[u8],
) -> RegisterPublicKeyCredential {
    let client_data = json!({
        "type": "webauthn.create",
        "challenge": challenge_b64,
        "origin": "http://localhost:4200",
        "crossOrigin": false
    })
    .to_string();

    let rp_id_hash = Sha256::digest(b"localhost");
    let cose_key = build_cose_p256_public_key();
    let mut auth_data = Vec::new();
    auth_data.extend_from_slice(&rp_id_hash);
    auth_data.push(0x45); // UP | UV | AT
    auth_data.extend_from_slice(&0_u32.to_be_bytes());
    auth_data.extend_from_slice(&[0_u8; 16]); // AAGUID
    auth_data.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
    auth_data.extend_from_slice(cred_id);
    auth_data.extend_from_slice(&cose_key);

    let mut attestation = Vec::new();
    attestation.push(0xA3); // map(3)
    attestation.push(0x63);
    attestation.extend_from_slice(b"fmt");
    attestation.push(0x64);
    attestation.extend_from_slice(b"none");
    attestation.push(0x67);
    attestation.extend_from_slice(b"attStmt");
    attestation.push(0xA0); // {}
    attestation.push(0x68);
    attestation.extend_from_slice(b"authData");
    assert!(auth_data.len() <= 255);
    attestation.push(0x58);
    attestation.push(auth_data.len() as u8);
    attestation.extend_from_slice(&auth_data);

    let cred_id_b64 = URL_SAFE_NO_PAD.encode(cred_id);
    serde_json::from_value(json!({
        "id": cred_id_b64,
        "rawId": cred_id_b64,
        "type": "public-key",
        "response": {
            "attestationObject": URL_SAFE_NO_PAD.encode(attestation),
            "clientDataJSON": URL_SAFE_NO_PAD.encode(client_data.as_bytes())
        }
    }))
    .expect("valid RegisterPublicKeyCredential")
}

fn build_authentication_credential(challenge_b64: &str, cred_id: &[u8]) -> PublicKeyCredential {
    let client_data = json!({
        "type": "webauthn.get",
        "challenge": challenge_b64,
        "origin": "http://localhost:4200",
        "crossOrigin": false
    })
    .to_string();

    let rp_id_hash = Sha256::digest(b"localhost");
    let mut auth_data = Vec::with_capacity(37);
    auth_data.extend_from_slice(&rp_id_hash);
    auth_data.push(0x05); // UP | UV
    auth_data.extend_from_slice(&1_u32.to_be_bytes()); // sign_count = 1 triggers credential update

    let client_data_hash = Sha256::digest(client_data.as_bytes());
    let mut signed_payload = Vec::with_capacity(auth_data.len() + client_data_hash.len());
    signed_payload.extend_from_slice(&auth_data);
    signed_payload.extend_from_slice(&client_data_hash);
    let signature = sign_p256_d1_k1_der(&signed_payload);

    let cred_id_b64 = URL_SAFE_NO_PAD.encode(cred_id);
    serde_json::from_value(json!({
        "id": cred_id_b64,
        "rawId": cred_id_b64,
        "type": "public-key",
        "response": {
            "authenticatorData": URL_SAFE_NO_PAD.encode(auth_data),
            "clientDataJSON": URL_SAFE_NO_PAD.encode(client_data.as_bytes()),
            "signature": URL_SAFE_NO_PAD.encode(signature)
        }
    }))
    .expect("valid PublicKeyCredential")
}

#[tokio::test]
async fn mfa_recovery_regeneration_and_full_passkey_lifecycle() {
    let db = IsolatedTestDb::create().await;
    let pool = db.pool();
    let auth_cfg = test_auth_config();
    let mfa_cfg = test_mfa_config();
    let password = runtime_test_password();

    // 1) User 1: regenerate recovery codes
    let user1_id = create_active_user(pool, "mfa_recovery_user", &password, "恢复码用户").await;
    let secret1 = enroll_totp_for_user(pool, &mfa_cfg, user1_id, "mfa_recovery_user").await;
    let regenerated = services::mfa::regenerate_recovery_codes(
        pool,
        &auth_cfg,
        &mfa_cfg,
        user1_id,
        &MfaFactorRevokeRequest {
            current_password: password.to_string(),
            totp_code: current_totp_code(&mfa_cfg, "mfa_recovery_user", &secret1),
        },
    )
    .await
    .expect("regenerate recovery codes");
    assert_eq!(regenerated.codes.len(), 10);

    // 2) User 2: full passkey registration + passkey login (failure + success)
    let user2_id = create_active_user(pool, "mfa_passkey_user", &password, "通行密钥用户").await;
    let secret2 = enroll_totp_for_user(pool, &mfa_cfg, user2_id, "mfa_passkey_user").await;
    let user2_row = repositories::users::find_by_id(pool, user2_id)
        .await
        .expect("find user2")
        .expect("user2 exists");
    let user2_response = UserResponse {
        id: user2_row.id,
        username: user2_row.username.clone(),
        display_name: user2_row.display_name.clone(),
        email: user2_row.email.clone(),
        status: user2_row.status.clone(),
        department_id: user2_row.department_id,
        roles: Vec::new(),
        mfa_enabled: true,
        mfa_methods: vec![arc_admin_backend::models::UserMfaMethodSchema::Totp],
        last_login_at: user2_row.last_login_at,
        created_at: user2_row.created_at,
    };

    let reg_start = services::mfa::start_passkey_registration(
        pool,
        &auth_cfg,
        &mfa_cfg,
        &user2_response,
        &MfaPasskeyRegistrationStartRequest {
            name: "测试硬件密钥".to_string(),
            current_password: password.to_string(),
            totp_code: current_totp_code(&mfa_cfg, "mfa_passkey_user", &secret2),
        },
    )
    .await
    .expect("start passkey registration");
    let reg_challenge = reg_start.public_key["publicKey"]["challenge"]
        .as_str()
        .expect("registration challenge");
    let cred_id = b"arc-admin-cred-1";
    let reg_cred = build_registration_credential(reg_challenge, cred_id);
    let mfa_status = services::mfa::finish_passkey_registration(
        pool,
        &mfa_cfg,
        user2_id,
        &reg_start.challenge_token,
        reg_cred,
    )
    .await
    .expect("finish passkey registration");
    assert_eq!(mfa_status.passkeys.len(), 1);
    let registered_passkey_id = mfa_status.passkeys[0].id;

    // Begin login & start passkey authentication
    let login_response = services::mfa::begin_login(
        pool,
        &mfa_cfg,
        &user2_row,
        false,
        LoginContext {
            account: "a".repeat(64),
            source_ip: "b".repeat(64),
            account_ip: "c".repeat(64),
            token_version: user2_row.token_version,
        },
    )
    .await
    .expect("begin login")
    .expect("mfa required");
    let login_token = login_response
        .challenge_token
        .as_deref()
        .expect("login challenge token");

    let auth_start = services::mfa::start_passkey_authentication(pool, &mfa_cfg, login_token)
        .await
        .expect("start passkey authentication");
    let auth_challenge = auth_start.public_key["publicKey"]["challenge"]
        .as_str()
        .expect("auth challenge");

    // First try an invalid passkey assertion to cover the failure path
    let bad_auth = services::mfa::finish_passkey_authentication(
        pool,
        &auth_cfg,
        &mfa_cfg,
        &auth_start.challenge_token,
        build_authentication_credential("invalid-challenge", cred_id),
    )
    .await;
    assert!(bad_auth.is_err());

    // Now finish with a cryptographically valid ES256 assertion
    let good_cred = build_authentication_credential(auth_challenge, cred_id);
    let session = services::mfa::finish_passkey_authentication(
        pool,
        &auth_cfg,
        &mfa_cfg,
        &auth_start.challenge_token,
        good_cred,
    )
    .await
    .expect("finish passkey authentication");
    assert!(matches!(
        session.response.status,
        LoginStatusSchema::Authenticated
    ));

    // 3) User 3: revoke passkey (copy registered passkey to user3 so no TOTP counter wait is needed)
    let user3_id = create_active_user(pool, "mfa_revoke_user", &password, "吊销密钥用户").await;
    let secret3 = enroll_totp_for_user(pool, &mfa_cfg, user3_id, "mfa_revoke_user").await;
    let user2_passkeys = repositories::mfa::list_passkeys(pool, user2_id)
        .await
        .expect("list user2 passkeys");
    assert_eq!(user2_passkeys[0].id, registered_passkey_id);
    let mut tx = pool.begin().await.expect("begin copy passkey tx");
    let user3_passkey_id = repositories::mfa::create_passkey(
        &mut tx,
        user3_id,
        "待吊销密钥",
        "arc-admin-cred-copy-1",
        &user2_passkeys[0].credential.0,
    )
    .await
    .expect("seed user3 passkey");
    tx.commit().await.expect("commit user3 passkey");

    services::mfa::revoke_passkey(
        pool,
        &auth_cfg,
        &mfa_cfg,
        user3_id,
        user3_passkey_id,
        &MfaFactorRevokeRequest {
            current_password: password.to_string(),
            totp_code: current_totp_code(&mfa_cfg, "mfa_revoke_user", &secret3),
        },
    )
    .await
    .expect("revoke passkey");
    let remaining = repositories::mfa::list_passkeys(pool, user3_id)
        .await
        .expect("list user3 passkeys after revoke");
    assert!(remaining.is_empty());

    db.cleanup().await;
}
