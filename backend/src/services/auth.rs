//! Authentication service: password verification, session lifecycle, throttling, and auditing.

use crate::auth::{self, AuthSessionConfig};
use crate::error::{db_error, ApiError};
use crate::mfa::MfaConfig;
use crate::models::{
    user_response, ChangePasswordRequest, LoginRequest, LoginResponse, LoginStatusSchema,
    PermissionCodes, UserResponse, UserRow,
};
use crate::repositories;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use std::net::IpAddr;
use std::sync::{Arc, OnceLock};
use tokio::sync::Semaphore;

pub const MIN_PASSWORD_LENGTH: usize = 12;
pub const MAX_PASSWORD_LENGTH: usize = 128;
const BOOTSTRAP_PASSWORD_LENGTH: usize = 16;
const ARGON2_MAX_CONCURRENCY: usize = 4;
const DUMMY_PASSWORD_HASH: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$pDDhKh46fVQNqRy3OeXTTw$+5qvGkvmKsilvsRWsskXT4k6fmmE4q35ntz6ME1UNBE";

pub enum LoginOutcome {
    Authenticated(LoginSessionOutcome),
    MfaRequired(LoginResponse),
}

pub struct LoginSessionOutcome {
    pub response: LoginResponse,
    pub session_token: String,
    pub csrf_token: String,
    pub persistent: bool,
    pub ttl_secs: i64,
}

pub(crate) struct LoginThrottleKeys {
    pub(crate) account: String,
    pub(crate) source_ip: String,
    pub(crate) account_ip: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct LoginContext {
    pub account: String,
    pub source_ip: String,
    pub account_ip: String,
    pub token_version: i64,
}

impl LoginThrottleKeys {
    fn new(username: &str, client_ip: IpAddr) -> Self {
        let username = username.to_ascii_lowercase();
        Self {
            account: auth::token_hash(&format!("account:{username}")),
            source_ip: auth::token_hash(&format!("source_ip:{client_ip}")),
            account_ip: auth::token_hash(&format!("account_ip:{username}:{client_ip}")),
        }
    }

    fn all(&self) -> [&str; 3] {
        [&self.account, &self.source_ip, &self.account_ip]
    }
}

pub async fn login(
    pool: &PgPool,
    config: &AuthSessionConfig,
    mfa: &MfaConfig,
    req: &LoginRequest,
    client_ip: IpAddr,
) -> Result<LoginOutcome, ApiError> {
    let username = req.username.trim();
    let throttle_keys = LoginThrottleKeys::new(username, client_ip);
    ensure_login_not_locked(pool, &throttle_keys).await?;
    let row =
        authenticate_credentials(pool, config, &throttle_keys, username, &req.password).await?;
    if let Some(response) = crate::services::mfa::begin_login(
        pool,
        mfa,
        &row,
        req.remember,
        LoginContext {
            account: throttle_keys.account.clone(),
            source_ip: throttle_keys.source_ip.clone(),
            account_ip: throttle_keys.account_ip.clone(),
            token_version: row.token_version,
        },
    )
    .await?
    {
        return Ok(LoginOutcome::MfaRequired(response));
    }
    Ok(LoginOutcome::Authenticated(
        create_login_session(pool, config, req.remember, throttle_keys, row).await?,
    ))
}

async fn ensure_login_not_locked(
    pool: &PgPool,
    throttle_keys: &LoginThrottleKeys,
) -> Result<(), ApiError> {
    if let Some(locked_until) = locked_until(pool, throttle_keys).await? {
        return Err(rate_limited_until(locked_until));
    }
    Ok(())
}

fn rate_limited_until(locked_until: chrono::DateTime<Utc>) -> ApiError {
    let retry_after = (locked_until - Utc::now()).num_seconds().max(1) as u64;
    ApiError::rate_limited(retry_after)
}

async fn authenticate_credentials(
    pool: &PgPool,
    config: &AuthSessionConfig,
    throttle_keys: &LoginThrottleKeys,
    username: &str,
    password: &str,
) -> Result<UserRow, ApiError> {
    let row = repositories::users::find_by_username(pool, username)
        .await
        .map_err(db_error)?;
    let password_valid = verify_bounded_login_password(password, row.as_ref()).await?;
    if let Some(user) = row.filter(|user| user.status == "active" && password_valid) {
        return Ok(user);
    }
    reject_failed_login(pool, config, throttle_keys, username).await
}

async fn verify_bounded_login_password(
    password: &str,
    row: Option<&UserRow>,
) -> Result<bool, ApiError> {
    let password_hash = row
        .map(|user| user.password_hash.as_str())
        .unwrap_or(DUMMY_PASSWORD_HASH);
    if password.chars().count() <= MAX_PASSWORD_LENGTH {
        verify_login_password(password, password_hash).await
    } else {
        Ok(false)
    }
}

async fn reject_failed_login(
    pool: &PgPool,
    config: &AuthSessionConfig,
    throttle_keys: &LoginThrottleKeys,
    username: &str,
) -> Result<UserRow, ApiError> {
    let user_id = repositories::users::find_by_username(pool, username)
        .await
        .map_err(db_error)?
        .map(|user| user.id);
    let locked_until = record_failed_login(pool, config, throttle_keys, user_id).await?;
    if let Some(locked_until) = locked_until {
        return Err(rate_limited_until(locked_until));
    }
    Err(ApiError::unauthorized())
}

pub(crate) async fn create_login_session(
    pool: &PgPool,
    config: &AuthSessionConfig,
    persistent: bool,
    throttle_keys: LoginThrottleKeys,
    row: UserRow,
) -> Result<LoginSessionOutcome, ApiError> {
    let (ttl_secs, idle_timeout_secs) = session_durations(config, persistent);
    let expires_at = Utc::now() + Duration::seconds(ttl_secs);
    let session_token = auth::random_token();
    let csrf_token = auth::random_token();
    let session = repositories::auth_sessions::NewSession {
        user_id: row.id,
        session_token_hash: auth::token_hash(&session_token),
        csrf_token_hash: auth::token_hash(&csrf_token),
        token_version: row.token_version,
        idle_timeout_secs,
        persistent,
        expires_at,
    };
    persist_login_session(pool, config, &throttle_keys, &session).await?;
    let roles = repositories::users::role_names_by_user(pool, row.id)
        .await
        .map_err(db_error)?;
    Ok(build_login_session_outcome(
        row,
        roles,
        session_token,
        csrf_token,
        persistent,
        ttl_secs,
        expires_at,
    ))
}

fn session_durations(config: &AuthSessionConfig, persistent: bool) -> (i64, i64) {
    if persistent {
        (
            config.persistent_session_ttl_secs,
            config.persistent_session_idle_timeout_secs,
        )
    } else {
        (config.session_ttl_secs, config.session_idle_timeout_secs)
    }
}

async fn persist_login_session(
    pool: &PgPool,
    config: &AuthSessionConfig,
    throttle_keys: &LoginThrottleKeys,
    session: &repositories::auth_sessions::NewSession,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    update_login_state(&mut transaction, session.user_id, throttle_keys).await?;
    let (session_id, revoked_sessions) =
        insert_and_limit_session(&mut transaction, config, session).await?;
    prune_and_audit_login(
        &mut transaction,
        session,
        session_id,
        revoked_sessions,
        &throttle_keys.source_ip[..12],
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

async fn update_login_state(
    transaction: &mut PgConnection,
    user_id: i64,
    throttle_keys: &LoginThrottleKeys,
) -> Result<(), ApiError> {
    repositories::users::update_last_login(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    repositories::auth_sessions::clear_login_failures(&mut *transaction, &throttle_keys.account)
        .await
        .map_err(db_error)?;
    repositories::auth_sessions::clear_login_failures(&mut *transaction, &throttle_keys.account_ip)
        .await
        .map_err(db_error)
}

async fn insert_and_limit_session(
    transaction: &mut PgConnection,
    config: &AuthSessionConfig,
    session: &repositories::auth_sessions::NewSession,
) -> Result<(i64, u64), ApiError> {
    let session_id = repositories::auth_sessions::create(&mut *transaction, session)
        .await
        .map_err(db_error)?;
    let revoked_sessions = repositories::auth_sessions::enforce_user_limit(
        &mut *transaction,
        session.user_id,
        config.max_sessions_per_user,
    )
    .await
    .map_err(db_error)?;
    record_session_revocation(
        &mut *transaction,
        Some(session.user_id),
        session.user_id,
        "session_limit",
        revoked_sessions,
    )
    .await?;
    Ok((session_id, revoked_sessions))
}

async fn prune_and_audit_login(
    transaction: &mut PgConnection,
    session: &repositories::auth_sessions::NewSession,
    session_id: i64,
    revoked_sessions: u64,
    source_ip_fingerprint: &str,
) -> Result<(), ApiError> {
    repositories::auth_sessions::prune(&mut *transaction)
        .await
        .map_err(db_error)?;
    repositories::audit_logs::record(
        &mut *transaction,
        Some(session.user_id),
        "auth.login.success",
        "auth_session",
        Some(session_id),
        json!({
            "persistent": session.persistent,
            "expiresAt": session.expires_at,
            "revokedBySessionLimit": revoked_sessions,
            "sourceIpFingerprint": source_ip_fingerprint,
        }),
    )
    .await
    .map_err(db_error)
}

fn build_login_session_outcome(
    row: UserRow,
    roles: Vec<String>,
    session_token: String,
    csrf_token: String,
    persistent: bool,
    ttl_secs: i64,
    expires_at: chrono::DateTime<Utc>,
) -> LoginSessionOutcome {
    LoginSessionOutcome {
        response: LoginResponse {
            status: LoginStatusSchema::Authenticated,
            expires_at: Some(expires_at),
            user: Some(user_response(row, roles)),
            challenge_token: None,
            methods: Vec::new(),
            totp_secret: None,
            totp_uri: None,
            totp_qr_code: None,
            recovery_codes: Vec::new(),
        },
        session_token,
        csrf_token,
        persistent,
        ttl_secs,
    }
}

async fn record_failed_login(
    pool: &PgPool,
    config: &AuthSessionConfig,
    throttle_keys: &LoginThrottleKeys,
    user_id: Option<i64>,
) -> Result<Option<chrono::DateTime<Utc>>, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let dimensions = [
        ("account", &throttle_keys.account, config.login_max_failures),
        (
            "source_ip",
            &throttle_keys.source_ip,
            config.login_ip_max_failures,
        ),
        (
            "account_ip",
            &throttle_keys.account_ip,
            config.login_account_ip_max_failures,
        ),
    ];
    let mut locked_until = None;
    let mut locked_dimensions = Vec::new();
    for (dimension, key, max_failures) in dimensions {
        let current_lock = repositories::auth_sessions::record_login_failure(
            &mut transaction,
            key,
            max_failures,
            config.login_failure_window_secs,
            config.login_lockout_secs,
        )
        .await
        .map_err(db_error)?;
        if let Some(current_lock) = current_lock {
            locked_dimensions.push(dimension);
            if locked_until.is_none_or(|existing| current_lock > existing) {
                locked_until = Some(current_lock);
            }
        }
    }
    repositories::audit_logs::record(
        &mut transaction,
        None,
        "auth.login.failure",
        "user",
        user_id,
        json!({
            "identifierFingerprint": &throttle_keys.account[..12],
            "sourceIpFingerprint": &throttle_keys.source_ip[..12],
            "locked": locked_until.is_some(),
            "lockedDimensions": locked_dimensions,
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(locked_until)
}

async fn locked_until(
    pool: &PgPool,
    throttle_keys: &LoginThrottleKeys,
) -> Result<Option<chrono::DateTime<Utc>>, ApiError> {
    let mut latest = None;
    for key in throttle_keys.all() {
        if let Some(current) = repositories::auth_sessions::locked_until(pool, key)
            .await
            .map_err(db_error)?
        {
            if latest.is_none_or(|existing| current > existing) {
                latest = Some(current);
            }
        }
    }
    Ok(latest)
}

pub async fn record_session_revocation(
    connection: &mut PgConnection,
    actor_user_id: Option<i64>,
    target_user_id: i64,
    reason: &str,
    revoked_session_count: u64,
) -> Result<(), ApiError> {
    if revoked_session_count == 0 {
        return Ok(());
    }
    repositories::audit_logs::record(
        connection,
        actor_user_id,
        "auth.session.revoked",
        "user",
        Some(target_user_id),
        json!({
            "reason": reason,
            "revokedSessionCount": revoked_session_count,
        }),
    )
    .await
    .map_err(db_error)
}

pub async fn logout(pool: &PgPool, user_id: i64, session_id: i64) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let revoked = repositories::auth_sessions::revoke(&mut transaction, session_id, user_id)
        .await
        .map_err(db_error)?;
    record_session_revocation(
        &mut transaction,
        Some(user_id),
        user_id,
        "logout",
        u64::from(revoked),
    )
    .await?;
    repositories::audit_logs::record(
        &mut transaction,
        Some(user_id),
        "auth.logout",
        "auth_session",
        Some(session_id),
        json!({}),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(())
}

pub async fn me(pool: &PgPool, user_id: i64) -> Result<UserResponse, ApiError> {
    let row = repositories::users::find_by_id(pool, user_id)
        .await
        .map_err(db_error)?
        .ok_or_else(|| ApiError::not_found("用户不存在"))?;
    let roles = repositories::users::role_names_by_user(pool, user_id)
        .await
        .map_err(db_error)?;
    Ok(user_response(row, roles))
}

pub async fn change_password(
    pool: &PgPool,
    config: &AuthSessionConfig,
    user_id: i64,
    req: &ChangePasswordRequest,
) -> Result<(), ApiError> {
    validate_password_change(req)?;
    verify_current_password(pool, config, user_id, &req.current_password).await?;
    let password_hash = hash_password_async(&req.new_password).await?;
    persist_password_change(pool, user_id, &password_hash).await
}

fn validate_password_change(req: &ChangePasswordRequest) -> Result<(), ApiError> {
    if req.current_password.is_empty() {
        return Err(ApiError::validation("当前密码不能为空"));
    }
    validate_password(&req.new_password)?;
    if req.current_password == req.new_password {
        return Err(ApiError::validation("新密码不能与当前密码相同"));
    }
    Ok(())
}

async fn persist_password_change(
    pool: &PgPool,
    user_id: i64,
    password_hash: &str,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    repositories::users::update_password(&mut transaction, user_id, password_hash)
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    let revoked_sessions = revoke_and_record_password_change(&mut transaction, user_id).await?;
    repositories::audit_logs::record(
        &mut transaction,
        Some(user_id),
        "user.password.change",
        "user",
        Some(user_id),
        json!({
            "revokedExistingSessions": true,
            "revokedSessionCount": revoked_sessions,
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)
}

async fn revoke_and_record_password_change(
    transaction: &mut PgConnection,
    user_id: i64,
) -> Result<u64, ApiError> {
    repositories::auth_sessions::clear_login_failures(
        &mut *transaction,
        &reauth_throttle_key(user_id),
    )
    .await
    .map_err(db_error)?;
    repositories::mfa::consume_login_challenges_for_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    let revoked_sessions =
        repositories::auth_sessions::revoke_all_for_user(&mut *transaction, user_id)
            .await
            .map_err(db_error)?;
    record_session_revocation(
        &mut *transaction,
        Some(user_id),
        user_id,
        "password_change",
        revoked_sessions,
    )
    .await?;
    Ok(revoked_sessions)
}

pub(crate) fn reauth_throttle_key(user_id: i64) -> String {
    auth::token_hash(&format!("reauth:{user_id}"))
}

pub(crate) async fn ensure_reauth_not_locked(pool: &PgPool, user_id: i64) -> Result<(), ApiError> {
    let key = reauth_throttle_key(user_id);
    if let Some(locked_until) = repositories::auth_sessions::locked_until(pool, &key)
        .await
        .map_err(db_error)?
    {
        return Err(rate_limited_until(locked_until));
    }
    Ok(())
}

pub(crate) async fn reject_reauth_failure(
    pool: &PgPool,
    config: &AuthSessionConfig,
    user_id: i64,
    factor: &str,
    fallback_error: ApiError,
) -> Result<(), ApiError> {
    let key = reauth_throttle_key(user_id);
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let locked_until = repositories::auth_sessions::record_login_failure(
        &mut transaction,
        &key,
        config.login_max_failures,
        config.login_failure_window_secs,
        config.login_lockout_secs,
    )
    .await
    .map_err(db_error)?;
    repositories::audit_logs::record(
        &mut transaction,
        Some(user_id),
        "auth.reauth.failure",
        "user",
        Some(user_id),
        json!({
            "factor": factor,
            "locked": locked_until.is_some(),
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    if let Some(locked_until) = locked_until {
        return Err(rate_limited_until(locked_until));
    }
    Err(fallback_error)
}

pub(crate) async fn clear_reauth_failures(pool: &PgPool, user_id: i64) -> Result<(), ApiError> {
    let key = reauth_throttle_key(user_id);
    let mut transaction = pool.begin().await.map_err(db_error)?;
    repositories::auth_sessions::clear_login_failures(&mut transaction, &key)
        .await
        .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)
}

pub async fn verify_current_password(
    pool: &PgPool,
    config: &AuthSessionConfig,
    user_id: i64,
    password: &str,
) -> Result<(), ApiError> {
    ensure_reauth_not_locked(pool, user_id).await?;
    if password.chars().count() > MAX_PASSWORD_LENGTH {
        return reject_reauth_failure(
            pool,
            config,
            user_id,
            "password",
            ApiError::validation("当前密码不正确"),
        )
        .await;
    }
    let row = repositories::users::find_by_id(pool, user_id)
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    let password_matches = verify_password_hash(password, &row.password_hash).await?;
    if password_matches {
        Ok(())
    } else {
        reject_reauth_failure(
            pool,
            config,
            user_id,
            "password",
            ApiError::validation("当前密码不正确"),
        )
        .await
    }
}

pub async fn permission_codes(pool: &PgPool, user_id: i64) -> Result<PermissionCodes, ApiError> {
    let codes = repositories::permissions::permission_codes_by_user(pool, user_id)
        .await
        .map_err(db_error)?;
    Ok(PermissionCodes { codes })
}

struct BootstrapPrerequisites {
    role_id: i64,
    existing: Option<UserRow>,
    organization_id: i64,
    department_id: Option<i64>,
}

pub async fn bootstrap_super_admin(
    pool: &PgPool,
    username: &str,
    password: &str,
    display_name: &str,
    email: Option<String>,
) -> Result<UserResponse, ApiError> {
    let (username, display_name) = validate_bootstrap_inputs(username, password, display_name)?;
    let prereqs = load_bootstrap_prerequisites(pool, username).await?;
    let password_hash = hash_password_async(password).await?;
    let row = persist_bootstrap_admin(pool, prereqs, username, password_hash, display_name, email)
        .await?;
    let roles = repositories::users::role_names_by_user(pool, row.id)
        .await
        .map_err(db_error)?;
    Ok(user_response(row, roles))
}

fn validate_bootstrap_inputs<'a>(
    username: &'a str,
    password: &str,
    display_name: &'a str,
) -> Result<(&'a str, &'a str), ApiError> {
    let username = validate_bootstrap_username(username)?;
    validate_password(password)?;
    if password.chars().count() < BOOTSTRAP_PASSWORD_LENGTH {
        return Err(ApiError::validation("引导管理员密码不能少于 16 位"));
    }
    let display_name = display_name.trim();
    if display_name.is_empty() || display_name.len() > 128 {
        return Err(ApiError::validation("显示名称长度需在 1-128 个字符之间"));
    }
    Ok((username, display_name))
}

fn validate_bootstrap_username(username: &str) -> Result<&str, ApiError> {
    let username = username.trim();
    let valid = (3..=64).contains(&username.len())
        && username.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '_' || character == '-'
        });
    if !valid {
        return Err(ApiError::validation(
            "管理员用户名需为 3-64 位字母、数字、下划线或连字符",
        ));
    }
    Ok(username)
}

async fn load_bootstrap_prerequisites(
    pool: &PgPool,
    username: &str,
) -> Result<BootstrapPrerequisites, ApiError> {
    let role_id = repositories::roles::id_by_code(pool, "super_admin")
        .await
        .map_err(db_error)?
        .ok_or_else(missing_super_admin_role)?;
    let existing = repositories::users::find_by_username(pool, username)
        .await
        .map_err(db_error)?;
    let (organization_id, department_id) = repositories::organizations::default_assignment(pool)
        .await
        .map_err(db_error)?;
    Ok(BootstrapPrerequisites {
        role_id,
        existing,
        organization_id,
        department_id,
    })
}

fn missing_super_admin_role() -> ApiError {
    ApiError::internal("缺少内置超级管理员角色")
}

async fn persist_bootstrap_admin(
    pool: &PgPool,
    prereqs: BootstrapPrerequisites,
    username: &str,
    password_hash: String,
    display_name: &str,
    email: Option<String>,
) -> Result<UserRow, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let row = upsert_bootstrap_user(
        &mut transaction,
        prereqs.existing,
        username,
        password_hash,
        display_name,
        email,
        prereqs.organization_id,
        prereqs.department_id,
    )
    .await?;
    finalize_bootstrap_user(&mut transaction, row.id, username, prereqs.role_id).await?;
    transaction.commit().await.map_err(db_error)?;
    Ok(row)
}

#[allow(
    clippy::too_many_arguments,
    reason = "bootstrap user creation inputs map directly to DB columns"
)]
async fn upsert_bootstrap_user(
    transaction: &mut PgConnection,
    existing: Option<UserRow>,
    username: &str,
    password_hash: String,
    display_name: &str,
    email: Option<String>,
    organization_id: i64,
    department_id: Option<i64>,
) -> Result<UserRow, ApiError> {
    if let Some(existing) = existing {
        repositories::users::activate_bootstrap_account(
            transaction,
            existing.id,
            &password_hash,
            display_name,
            email,
        )
        .await
        .map_err(db_error)
    } else {
        let user = repositories::users::NewUser {
            username: username.to_string(),
            password_hash,
            display_name: display_name.to_string(),
            email,
            status: "active".to_string(),
            organization_id,
            department_id,
        };
        repositories::users::create(transaction, &user)
            .await
            .map_err(db_error)
    }
}

async fn finalize_bootstrap_user(
    transaction: &mut PgConnection,
    user_id: i64,
    username: &str,
    role_id: i64,
) -> Result<(), ApiError> {
    repositories::users::assign_roles(&mut *transaction, user_id, &[role_id])
        .await
        .map_err(db_error)?;
    repositories::mfa::consume_login_challenges_for_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    let revoked_sessions =
        repositories::auth_sessions::revoke_all_for_user(&mut *transaction, user_id)
            .await
            .map_err(db_error)?;
    record_session_revocation(
        &mut *transaction,
        None,
        user_id,
        "bootstrap_reactivation",
        revoked_sessions,
    )
    .await?;
    repositories::audit_logs::record(
        &mut *transaction,
        None,
        "user.bootstrap_super_admin",
        "user",
        Some(user_id),
        json!({ "username": username, "roleId": role_id }),
    )
    .await
    .map_err(db_error)
}

pub fn validate_password(password: &str) -> Result<(), ApiError> {
    let length = password.chars().count();
    if !(MIN_PASSWORD_LENGTH..=MAX_PASSWORD_LENGTH).contains(&length) {
        return Err(ApiError::validation("密码长度需在 12-128 个字符之间"));
    }
    Ok(())
}

/// Argon2 password hash in PHC format with a cryptographically random salt.
pub fn hash_password(password: &str) -> Result<String, ApiError> {
    let salt = auth::password_salt();
    Argon2::default()
        .hash_password_with_salt(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|error| ApiError::internal(error.to_string()))
}

pub async fn hash_password_async(password: &str) -> Result<String, ApiError> {
    let password = password.to_string();
    run_argon2_task(move || hash_password(&password)).await
}

pub(crate) async fn verify_password_hash(
    password: &str,
    encoded_hash: &str,
) -> Result<bool, ApiError> {
    let password = password.to_string();
    let encoded_hash = encoded_hash.to_string();
    run_argon2_task(move || {
        let parsed = PasswordHash::new(&encoded_hash).map_err(|error| {
            ApiError::internal(format!("invalid stored password hash: {error}"))
        })?;
        Ok(Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok())
    })
    .await
}

async fn verify_login_password(password: &str, encoded_hash: &str) -> Result<bool, ApiError> {
    let password = password.to_string();
    let encoded_hash = encoded_hash.to_string();
    run_argon2_task(move || {
        Ok(PasswordHash::new(&encoded_hash).ok().is_some_and(|parsed| {
            Argon2::default()
                .verify_password(password.as_bytes(), &parsed)
                .is_ok()
        }))
    })
    .await
}

pub(crate) async fn run_argon2_task<T, F>(task: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, ApiError> + Send + 'static,
{
    static LIMITER: OnceLock<Arc<Semaphore>> = OnceLock::new();
    let limiter = LIMITER
        .get_or_init(|| {
            let permits = std::thread::available_parallelism()
                .map(usize::from)
                .unwrap_or(1)
                .clamp(1, ARGON2_MAX_CONCURRENCY);
            Arc::new(Semaphore::new(permits))
        })
        .clone();
    let permit = limiter
        .acquire_owned()
        .await
        .map_err(|error| ApiError::internal(format!("Argon2 limiter closed: {error}")))?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        task()
    })
    .await
    .map_err(|error| ApiError::internal(format!("Argon2 worker failed: {error}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime_secret(len: usize) -> String {
        let mut raw = String::new();
        while raw.len() < len {
            raw.push_str(&uuid::Uuid::new_v4().simple().to_string());
        }
        raw.chars().take(len).collect()
    }

    #[test]
    fn validates_bootstrap_and_password_change_inputs() {
        let strong = runtime_secret(18);
        let short = runtime_secret(12);
        let current = runtime_secret(16);
        let replacement = runtime_secret(18);

        assert_eq!(
            validate_bootstrap_inputs(" admin_1 ", &strong, " 管理员 ")
                .expect("valid bootstrap inputs"),
            ("admin_1", "管理员")
        );
        assert!(validate_bootstrap_inputs("ab", &strong, "管理员").is_err());
        assert!(validate_bootstrap_inputs("admin!", &strong, "管理员").is_err());
        assert!(validate_bootstrap_inputs("admin", &short, "管理员").is_err());
        assert!(validate_bootstrap_inputs("admin", &strong, "   ").is_err());

        assert!(validate_password_change(&ChangePasswordRequest {
            current_password: String::new(),
            new_password: replacement.clone(),
        })
        .is_err());
        assert!(validate_password_change(&ChangePasswordRequest {
            current_password: current.clone(),
            new_password: current.clone(),
        })
        .is_err());
        assert!(validate_password_change(&ChangePasswordRequest {
            current_password: current,
            new_password: replacement,
        })
        .is_ok());
    }
}
