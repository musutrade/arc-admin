//! MFA service: policy enforcement, TOTP, recovery codes, and passkeys.

use crate::auth::{self as session_auth, AuthSessionConfig};
use crate::error::{db_error, ApiError};
use crate::mfa::MfaConfig;
use crate::models::{
    LoginResponse, LoginStatusSchema, MfaFactorRevokeRequest, MfaMethodSchema,
    MfaPasskeyRegistrationStartRequest, MfaPasskeyResponse, MfaStatusResponse,
    MfaWebauthnChallengeResponse, RecoveryCodesResponse, UserResponse, UserRow,
};
use crate::repositories;
use crate::services::auth::{self as auth_service, LoginContext, LoginSessionOutcome};
use argon2::{Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier, Version};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgExecutor, PgPool};
use totp_rs::{Secret, Totp};
use uuid::Uuid;
use webauthn_rs::prelude::{
    AuthenticationResult, Passkey, PasskeyAuthentication, PasskeyRegistration, PublicKeyCredential,
    RegisterPublicKeyCredential,
};

const CHALLENGE_TTL_SECS: i64 = 300;
const RECOVERY_CODE_COUNT: usize = 10;

#[derive(Debug, Serialize, Deserialize)]
struct EnrollmentState {
    login: LoginContext,
    encrypted_secret: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct PasskeyAuthenticationState {
    login: LoginContext,
    authentication: PasskeyAuthentication,
}

#[derive(Debug, Serialize, Deserialize)]
struct PasskeyRegistrationState {
    name: String,
    registration: PasskeyRegistration,
}

pub async fn begin_login(
    pool: &PgPool,
    mfa: &MfaConfig,
    user: &UserRow,
    persistent: bool,
    login: LoginContext,
) -> Result<Option<LoginResponse>, ApiError> {
    let summary = repositories::mfa::summary(pool, user.id)
        .await
        .map_err(db_error)?;
    if !requires_mfa_step(&summary) {
        return Ok(None);
    }

    let token = session_auth::random_token();
    let expires_at = Utc::now() + Duration::seconds(CHALLENGE_TTL_SECS);
    if summary.required && !summary.totp_enabled {
        let response =
            begin_totp_enrollment(pool, mfa, user, persistent, login, token, expires_at).await?;
        return Ok(Some(response));
    }
    let response = begin_mfa_challenge(
        pool, user.id, &summary, persistent, login, token, expires_at,
    )
    .await?;
    Ok(Some(response))
}

fn requires_mfa_step(summary: &repositories::mfa::MfaSummaryRow) -> bool {
    summary.required || summary.totp_enabled || summary.passkey_count > 0
}

fn available_mfa_methods(summary: &repositories::mfa::MfaSummaryRow) -> Vec<MfaMethodSchema> {
    let mut methods = Vec::new();
    if summary.totp_enabled {
        methods.push(MfaMethodSchema::Totp);
    }
    if summary.passkey_count > 0 {
        methods.push(MfaMethodSchema::Passkey);
    }
    if summary.recovery_codes_remaining > 0 {
        methods.push(MfaMethodSchema::RecoveryCode);
    }
    methods
}

async fn begin_challenge_tx(
    pool: &PgPool,
    user_id: i64,
) -> Result<sqlx::Transaction<'_, sqlx::Postgres>, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    repositories::mfa::prune_challenges(&mut transaction)
        .await
        .map_err(db_error)?;
    repositories::mfa::consume_login_challenges_for_user(&mut transaction, user_id)
        .await
        .map_err(db_error)?;
    Ok(transaction)
}

async fn begin_totp_enrollment(
    pool: &PgPool,
    mfa: &MfaConfig,
    user: &UserRow,
    persistent: bool,
    login: LoginContext,
    token: String,
    expires_at: DateTime<Utc>,
) -> Result<LoginResponse, ApiError> {
    let secret_bytes = Secret::generate().as_ref().to_vec();
    let encrypted = mfa
        .encrypt_totp_secret(user.id, &secret_bytes)
        .map_err(ApiError::internal)?;
    let state = serde_json::to_value(EnrollmentState {
        login,
        encrypted_secret: STANDARD.encode(encrypted),
    })
    .map_err(ApiError::internal)?;
    persist_totp_enrollment_challenge(pool, user.id, &token, persistent, &state, expires_at)
        .await?;
    build_totp_enrollment_response(mfa, &user.username, secret_bytes, token)
}

async fn persist_totp_enrollment_challenge(
    pool: &PgPool,
    user_id: i64,
    token: &str,
    persistent: bool,
    state: &Value,
    expires_at: DateTime<Utc>,
) -> Result<(), ApiError> {
    let mut transaction = begin_challenge_tx(pool, user_id).await?;
    repositories::mfa::ensure_settings(&mut transaction, user_id, Uuid::new_v4())
        .await
        .map_err(db_error)?;
    repositories::mfa::create_challenge(
        &mut transaction,
        &session_auth::token_hash(token),
        user_id,
        "totp_enrollment",
        persistent,
        state,
        expires_at,
    )
    .await
    .map_err(db_error)?;
    record_mfa_audit(
        &mut transaction,
        user_id,
        "auth.mfa.enrollment.started",
        json!({"factor": "totp"}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

fn build_totp_enrollment_response(
    mfa: &MfaConfig,
    username: &str,
    secret_bytes: Vec<u8>,
    token: String,
) -> Result<LoginResponse, ApiError> {
    let totp = mfa
        .totp(username, secret_bytes)
        .map_err(ApiError::internal)?;
    Ok(LoginResponse {
        status: LoginStatusSchema::MfaEnrollmentRequired,
        expires_at: None,
        user: None,
        challenge_token: Some(token),
        methods: vec![MfaMethodSchema::Totp],
        totp_secret: Some(totp.secret().to_base32()),
        totp_uri: Some(totp.to_url().map_err(ApiError::internal)?),
        totp_qr_code: Some(totp.to_qr_base64().map_err(ApiError::internal)?),
        recovery_codes: Vec::new(),
    })
}

async fn begin_mfa_challenge(
    pool: &PgPool,
    user_id: i64,
    summary: &repositories::mfa::MfaSummaryRow,
    persistent: bool,
    login: LoginContext,
    token: String,
    expires_at: DateTime<Utc>,
) -> Result<LoginResponse, ApiError> {
    let methods = available_mfa_methods(summary);
    let state = serde_json::to_value(&login).map_err(ApiError::internal)?;
    let mut transaction = begin_challenge_tx(pool, user_id).await?;
    repositories::mfa::create_challenge(
        &mut transaction,
        &session_auth::token_hash(&token),
        user_id,
        "login",
        persistent,
        &state,
        expires_at,
    )
    .await
    .map_err(db_error)?;
    record_mfa_audit(
        &mut transaction,
        user_id,
        "auth.mfa.challenge.issued",
        json!({"methods": methods.iter().map(|method| format!("{method:?}")).collect::<Vec<_>>()}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)?;
    Ok(LoginResponse {
        status: LoginStatusSchema::MfaRequired,
        expires_at: None,
        user: None,
        challenge_token: Some(token),
        methods,
        totp_secret: None,
        totp_uri: None,
        totp_qr_code: None,
        recovery_codes: Vec::new(),
    })
}

pub async fn verify_totp_login(
    pool: &PgPool,
    config: &AuthSessionConfig,
    mfa: &MfaConfig,
    challenge_token: &str,
    code: &str,
) -> Result<LoginSessionOutcome, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let challenge = load_challenge_for_update(&mut transaction, challenge_token, "login").await?;
    let login: LoginContext = decode_challenge_state(&challenge)?;
    let user = load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(login.token_version),
    )
    .await?;
    if !verify_and_consume_login_totp(&mut transaction, mfa, &user, code).await? {
        return Err(record_failed_challenge(transaction, &challenge, "totp").await?);
    }
    complete_verified_challenge(transaction, &challenge, "totp").await?;
    complete_login_session(pool, config, challenge.persistent, login, user).await
}

async fn verify_and_consume_login_totp(
    transaction: &mut PgConnection,
    mfa: &MfaConfig,
    user: &UserRow,
    code: &str,
) -> Result<bool, ApiError> {
    let Some(counter) = check_stored_totp_code(&mut *transaction, mfa, user, code).await? else {
        return Ok(false);
    };
    repositories::mfa::consume_reauth_totp_counter(&mut *transaction, user.id, counter)
        .await
        .map_err(db_error)
}

async fn check_stored_totp_code(
    transaction: &mut PgConnection,
    mfa: &MfaConfig,
    user: &UserRow,
    code: &str,
) -> Result<Option<i64>, ApiError> {
    let encrypted = repositories::mfa::totp_secret_for_update(transaction, user.id)
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    verify_encrypted_totp(mfa, &user.username, user.id, &encrypted, code)
}

fn verify_encrypted_totp(
    mfa: &MfaConfig,
    username: &str,
    user_id: i64,
    encrypted: &[u8],
    code: &str,
) -> Result<Option<i64>, ApiError> {
    let secret = mfa
        .decrypt_totp_secret(user_id, encrypted)
        .map_err(ApiError::internal)?;
    let totp = mfa.totp(username, secret).map_err(ApiError::internal)?;
    matching_totp_counter(&totp, code)
}

pub async fn verify_totp(
    pool: &PgPool,
    config: &AuthSessionConfig,
    mfa: &MfaConfig,
    challenge_token: &str,
    code: &str,
) -> Result<LoginSessionOutcome, ApiError> {
    let kind = repositories::mfa::challenge_kind(pool, &session_auth::token_hash(challenge_token))
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    if kind == "totp_enrollment" {
        return verify_totp_enrollment(pool, config, mfa, challenge_token, code).await;
    }
    verify_totp_login(pool, config, mfa, challenge_token, code).await
}

async fn verify_totp_enrollment(
    pool: &PgPool,
    config: &AuthSessionConfig,
    mfa: &MfaConfig,
    challenge_token: &str,
    code: &str,
) -> Result<LoginSessionOutcome, ApiError> {
    let (encrypted, counter) =
        verify_enrollment_totp_code(pool, mfa, challenge_token, code).await?;
    let recovery_codes = generate_recovery_codes();
    let hashes = hash_recovery_codes(&recovery_codes).await?;
    let (user, persistent, login) = persist_totp_enrollment(
        pool,
        challenge_token,
        &encrypted,
        counter,
        &hashes,
        recovery_codes.len(),
    )
    .await?;
    let mut outcome = complete_login_session(pool, config, persistent, login, user).await?;
    outcome.response.recovery_codes = recovery_codes;
    Ok(outcome)
}

async fn verify_enrollment_totp_code(
    pool: &PgPool,
    mfa: &MfaConfig,
    challenge_token: &str,
    code: &str,
) -> Result<(Vec<u8>, i64), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let (challenge, user, encrypted) =
        load_enrollment_verification_context(&mut transaction, challenge_token).await?;
    let Some(counter) = verify_encrypted_totp(mfa, &user.username, user.id, &encrypted, code)?
    else {
        return Err(record_failed_challenge(transaction, &challenge, "totp_enrollment").await?);
    };
    transaction.rollback().await.map_err(db_error)?;
    Ok((encrypted, counter))
}

async fn load_enrollment_verification_context(
    transaction: &mut PgConnection,
    challenge_token: &str,
) -> Result<(repositories::mfa::ChallengeRow, UserRow, Vec<u8>), ApiError> {
    let challenge =
        load_challenge_for_update(&mut *transaction, challenge_token, "totp_enrollment").await?;
    let state: EnrollmentState = decode_challenge_state(&challenge)?;
    let encrypted = decode_encrypted_secret(&state.encrypted_secret)?;
    let user = load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(state.login.token_version),
    )
    .await?;
    Ok((challenge, user, encrypted))
}

fn decode_encrypted_secret(encoded: &str) -> Result<Vec<u8>, ApiError> {
    STANDARD
        .decode(encoded)
        .map_err(|_| ApiError::unauthorized())
}

async fn persist_totp_enrollment(
    pool: &PgPool,
    challenge_token: &str,
    encrypted: &[u8],
    counter: i64,
    hashes: &[String],
    recovery_code_count: usize,
) -> Result<(UserRow, bool, LoginContext), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let challenge =
        load_challenge_for_update(&mut transaction, challenge_token, "totp_enrollment").await?;
    let state: EnrollmentState = decode_challenge_state(&challenge)?;
    let user = load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(state.login.token_version),
    )
    .await?;
    enable_totp_and_recovery_codes(
        &mut transaction,
        challenge.user_id,
        encrypted,
        counter,
        hashes,
    )
    .await?;
    consume_and_audit_challenge(
        &mut transaction,
        challenge.id,
        challenge.user_id,
        "auth.mfa.enrollment.completed",
        json!({"factor": "totp", "recoveryCodeCount": recovery_code_count}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)?;
    Ok((user, challenge.persistent, state.login))
}

async fn enable_totp_and_recovery_codes(
    transaction: &mut PgConnection,
    user_id: i64,
    encrypted: &[u8],
    counter: i64,
    hashes: &[String],
) -> Result<(), ApiError> {
    repositories::mfa::enable_totp(&mut *transaction, user_id, encrypted)
        .await
        .map_err(db_error)?;
    let consumed =
        repositories::mfa::consume_reauth_totp_counter(&mut *transaction, user_id, counter)
            .await
            .map_err(db_error)?;
    if !consumed {
        return Err(ApiError::unauthorized());
    }
    repositories::mfa::replace_recovery_codes(&mut *transaction, user_id, hashes)
        .await
        .map_err(db_error)
}

pub async fn verify_recovery_login(
    pool: &PgPool,
    config: &AuthSessionConfig,
    challenge_token: &str,
    recovery_code: &str,
) -> Result<LoginSessionOutcome, ApiError> {
    let matching_id =
        find_matching_recovery_code_for_challenge(pool, challenge_token, recovery_code).await?;
    let (user, persistent, login) =
        consume_recovery_login_challenge(pool, challenge_token, matching_id).await?;
    complete_login_session(pool, config, persistent, login, user).await
}

async fn find_matching_recovery_code_for_challenge(
    pool: &PgPool,
    challenge_token: &str,
    recovery_code: &str,
) -> Result<Option<i64>, ApiError> {
    let token_hash = session_auth::token_hash(challenge_token);
    let challenge = repositories::mfa::challenge(pool, &token_hash, "login")
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    let codes = repositories::mfa::recovery_codes(pool, challenge.user_id)
        .await
        .map_err(db_error)?;
    matching_recovery_code(recovery_code, codes).await
}

async fn consume_recovery_login_challenge(
    pool: &PgPool,
    challenge_token: &str,
    matching_id: Option<i64>,
) -> Result<(UserRow, bool, LoginContext), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let challenge = load_challenge_for_update(&mut transaction, challenge_token, "login").await?;
    let login: LoginContext = decode_challenge_state(&challenge)?;
    let user = load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(login.token_version),
    )
    .await?;
    if !consume_matched_recovery_code(&mut transaction, challenge.user_id, matching_id).await? {
        return Err(record_failed_challenge(transaction, &challenge, "recovery_code").await?);
    }
    finalize_recovery_login_tx(&mut transaction, &challenge).await?;
    transaction.commit().await.map_err(db_error)?;
    Ok((user, challenge.persistent, login))
}

async fn consume_matched_recovery_code(
    transaction: &mut PgConnection,
    user_id: i64,
    matching_id: Option<i64>,
) -> Result<bool, ApiError> {
    let Some(matching_id) = matching_id else {
        return Ok(false);
    };
    repositories::mfa::consume_recovery_code(transaction, user_id, matching_id)
        .await
        .map_err(db_error)
}

async fn finalize_recovery_login_tx(
    transaction: &mut PgConnection,
    challenge: &repositories::mfa::ChallengeRow,
) -> Result<(), ApiError> {
    repositories::mfa::consume_challenge(&mut *transaction, challenge.id)
        .await
        .map_err(db_error)?;
    let revoked =
        revoke_user_sessions_with_audit(&mut *transaction, challenge.user_id, "mfa_recovery_code")
            .await?;
    record_mfa_audit(
        &mut *transaction,
        challenge.user_id,
        "auth.mfa.recovery_code.used",
        json!({"revokedSessionCount": revoked}),
    )
    .await
}

pub async fn status(pool: &PgPool, user_id: i64) -> Result<MfaStatusResponse, ApiError> {
    let summary = repositories::mfa::summary(pool, user_id)
        .await
        .map_err(db_error)?;
    let passkeys = repositories::mfa::list_passkeys(pool, user_id)
        .await
        .map_err(db_error)?
        .into_iter()
        .map(|key| MfaPasskeyResponse {
            id: key.id,
            name: key.name,
            created_at: key.created_at,
            last_used_at: key.last_used_at,
        })
        .collect();
    Ok(MfaStatusResponse {
        required: summary.required,
        totp_enabled: summary.totp_enabled,
        recovery_codes_remaining: summary.recovery_codes_remaining,
        passkeys,
    })
}

pub async fn start_passkey_authentication(
    pool: &PgPool,
    mfa: &MfaConfig,
    challenge_token: &str,
) -> Result<MfaWebauthnChallengeResponse, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let challenge = load_challenge_for_update(&mut transaction, challenge_token, "login").await?;
    let login: LoginContext = decode_challenge_state(&challenge)?;
    load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(login.token_version),
    )
    .await?;
    let credentials = load_passkey_credentials(&mut *transaction, challenge.user_id).await?;
    let (public_key, authentication) = begin_webauthn_authentication(mfa, &credentials)?;
    let token = persist_passkey_auth_challenge(
        transaction,
        &challenge,
        PasskeyAuthenticationState {
            login,
            authentication,
        },
    )
    .await?;
    build_webauthn_challenge_response(token, public_key)
}

async fn load_passkey_credentials<'e>(
    executor: impl PgExecutor<'e>,
    user_id: i64,
) -> Result<Vec<Passkey>, ApiError> {
    let passkeys = repositories::mfa::list_passkeys(executor, user_id)
        .await
        .map_err(db_error)?;
    Ok(passkeys.into_iter().map(|key| key.credential.0).collect())
}

fn begin_webauthn_authentication(
    mfa: &MfaConfig,
    credentials: &[Passkey],
) -> Result<
    (
        webauthn_rs::prelude::RequestChallengeResponse,
        PasskeyAuthentication,
    ),
    ApiError,
> {
    mfa.webauthn()
        .start_passkey_authentication(credentials)
        .map_err(|error| {
            ApiError::internal(format!("failed to start passkey authentication: {error}"))
        })
}

async fn persist_passkey_auth_challenge(
    mut transaction: sqlx::Transaction<'_, sqlx::Postgres>,
    challenge: &repositories::mfa::ChallengeRow,
    state: PasskeyAuthenticationState,
) -> Result<String, ApiError> {
    let token = session_auth::random_token();
    let encoded_state = serde_json::to_value(state).map_err(ApiError::internal)?;
    repositories::mfa::consume_challenge(&mut transaction, challenge.id)
        .await
        .map_err(db_error)?;
    repositories::mfa::create_challenge(
        &mut transaction,
        &session_auth::token_hash(&token),
        challenge.user_id,
        "passkey_authentication",
        challenge.persistent,
        &encoded_state,
        Utc::now() + Duration::seconds(CHALLENGE_TTL_SECS),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(token)
}

pub async fn finish_passkey_authentication(
    pool: &PgPool,
    config: &AuthSessionConfig,
    mfa: &MfaConfig,
    challenge_token: &str,
    credential: PublicKeyCredential,
) -> Result<LoginSessionOutcome, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let (challenge, state, user, passkeys) =
        load_passkey_auth_context(&mut transaction, challenge_token).await?;
    let Some(result) = verify_passkey_assertion(mfa, &state.authentication, credential) else {
        return Err(record_failed_challenge(transaction, &challenge, "passkey").await?);
    };
    complete_passkey_authentication_tx(transaction, &challenge, &passkeys, &result).await?;
    complete_login_session(pool, config, challenge.persistent, state.login, user).await
}

async fn load_passkey_auth_context(
    transaction: &mut PgConnection,
    challenge_token: &str,
) -> Result<
    (
        repositories::mfa::ChallengeRow,
        PasskeyAuthenticationState,
        UserRow,
        Vec<repositories::mfa::PasskeyRow>,
    ),
    ApiError,
> {
    let challenge =
        load_challenge_for_update(&mut *transaction, challenge_token, "passkey_authentication")
            .await?;
    let state: PasskeyAuthenticationState = decode_challenge_state(&challenge)?;
    let user = load_user_for_mfa(
        &mut *transaction,
        challenge.user_id,
        Some(state.login.token_version),
    )
    .await?;
    let passkeys = repositories::mfa::list_passkeys(&mut *transaction, challenge.user_id)
        .await
        .map_err(db_error)?;
    Ok((challenge, state, user, passkeys))
}

fn verify_passkey_assertion(
    mfa: &MfaConfig,
    authentication: &PasskeyAuthentication,
    credential: PublicKeyCredential,
) -> Option<AuthenticationResult> {
    mfa.webauthn()
        .finish_passkey_authentication(&credential, authentication)
        .ok()
}

async fn complete_passkey_authentication_tx(
    mut transaction: sqlx::Transaction<'_, sqlx::Postgres>,
    challenge: &repositories::mfa::ChallengeRow,
    passkeys: &[repositories::mfa::PasskeyRow],
    result: &AuthenticationResult,
) -> Result<(), ApiError> {
    let (passkey_id, updated_credential) = find_and_update_matching_passkey(passkeys, result)?;
    repositories::mfa::update_passkey_after_use(&mut transaction, passkey_id, &updated_credential)
        .await
        .map_err(db_error)?;
    complete_verified_challenge(transaction, challenge, "passkey").await
}

fn find_and_update_matching_passkey(
    passkeys: &[repositories::mfa::PasskeyRow],
    result: &AuthenticationResult,
) -> Result<(i64, Passkey), ApiError> {
    let credential_id = encode_credential_id(result.cred_id());
    let row = passkeys
        .iter()
        .find(|row| encode_credential_id(row.credential.0.cred_id()) == credential_id)
        .ok_or_else(ApiError::unauthorized)?;
    let mut credential = row.credential.0.clone();
    if result.needs_update() {
        credential.update_credential(result);
    }
    Ok((row.id, credential))
}

pub async fn start_passkey_registration(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user: &UserResponse,
    req: &MfaPasskeyRegistrationStartRequest,
) -> Result<MfaWebauthnChallengeResponse, ApiError> {
    let name = validate_passkey_name(&req.name)?;
    verify_password_and_totp(
        pool,
        auth_config,
        mfa,
        user.id,
        &req.current_password,
        &req.totp_code,
    )
    .await?;
    let exclude = existing_credential_ids(pool, user.id).await?;
    let (token, public_key) =
        persist_passkey_registration_challenge(pool, mfa, user, name, exclude).await?;
    build_webauthn_challenge_response(token, public_key)
}

fn validate_passkey_name(value: &str) -> Result<String, ApiError> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(ApiError::validation("通行密钥名称长度必须为 1-80 个字符"));
    }
    Ok(name.to_string())
}

async fn existing_credential_ids(
    pool: &PgPool,
    user_id: i64,
) -> Result<Vec<webauthn_rs::prelude::CredentialID>, ApiError> {
    let existing = repositories::mfa::list_passkeys(pool, user_id)
        .await
        .map_err(db_error)?;
    Ok(existing
        .into_iter()
        .map(|key| key.credential.0.cred_id().clone())
        .collect())
}

async fn persist_passkey_registration_challenge(
    pool: &PgPool,
    mfa: &MfaConfig,
    user: &UserResponse,
    name: String,
    exclude: Vec<webauthn_rs::prelude::CredentialID>,
) -> Result<(String, webauthn_rs::prelude::CreationChallengeResponse), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let webauthn_user_id =
        repositories::mfa::ensure_settings(&mut transaction, user.id, Uuid::new_v4())
            .await
            .map_err(db_error)?;
    let (public_key, registration) =
        begin_webauthn_registration(mfa, webauthn_user_id, user, exclude)?;
    let token =
        record_passkey_registration_challenge(&mut transaction, user.id, name, registration)
            .await?;
    transaction.commit().await.map_err(db_error)?;
    Ok((token, public_key))
}

fn begin_webauthn_registration(
    mfa: &MfaConfig,
    webauthn_user_id: Uuid,
    user: &UserResponse,
    exclude: Vec<webauthn_rs::prelude::CredentialID>,
) -> Result<
    (
        webauthn_rs::prelude::CreationChallengeResponse,
        PasskeyRegistration,
    ),
    ApiError,
> {
    mfa.webauthn()
        .start_passkey_registration(
            webauthn_user_id,
            &user.username,
            &user.display_name,
            Some(exclude),
        )
        .map_err(|error| {
            ApiError::internal(format!("failed to start passkey registration: {error}"))
        })
}

async fn record_passkey_registration_challenge(
    transaction: &mut PgConnection,
    user_id: i64,
    name: String,
    registration: PasskeyRegistration,
) -> Result<String, ApiError> {
    let token = session_auth::random_token();
    let state = serde_json::to_value(PasskeyRegistrationState { name, registration })
        .map_err(ApiError::internal)?;
    repositories::mfa::create_challenge(
        &mut *transaction,
        &session_auth::token_hash(&token),
        user_id,
        "passkey_registration",
        false,
        &state,
        Utc::now() + Duration::seconds(CHALLENGE_TTL_SECS),
    )
    .await
    .map_err(db_error)?;
    record_mfa_audit(
        &mut *transaction,
        user_id,
        "auth.mfa.enrollment.started",
        json!({"factor": "passkey"}),
    )
    .await?;
    Ok(token)
}

pub async fn finish_passkey_registration(
    pool: &PgPool,
    mfa: &MfaConfig,
    user_id: i64,
    challenge_token: &str,
    credential: RegisterPublicKeyCredential,
) -> Result<MfaStatusResponse, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let challenge =
        load_user_registration_challenge(&mut transaction, user_id, challenge_token).await?;
    let state: PasskeyRegistrationState = decode_challenge_state(&challenge)?;
    let passkey = verify_passkey_registration(mfa, &state.registration, credential)?;
    persist_new_passkey(
        &mut transaction,
        user_id,
        challenge.id,
        &state.name,
        &passkey,
    )
    .await?;
    transaction.commit().await.map_err(db_error)?;
    status(pool, user_id).await
}

async fn load_user_registration_challenge(
    transaction: &mut PgConnection,
    user_id: i64,
    challenge_token: &str,
) -> Result<repositories::mfa::ChallengeRow, ApiError> {
    repositories::mfa::challenge_for_update(
        transaction,
        &session_auth::token_hash(challenge_token),
        "passkey_registration",
    )
    .await
    .map_err(db_error)?
    .filter(|challenge| challenge.user_id == user_id)
    .ok_or_else(ApiError::unauthorized)
}

fn verify_passkey_registration(
    mfa: &MfaConfig,
    registration: &PasskeyRegistration,
    credential: RegisterPublicKeyCredential,
) -> Result<Passkey, ApiError> {
    mfa.webauthn()
        .finish_passkey_registration(&credential, registration)
        .map_err(|_| ApiError::validation("通行密钥注册失败，请重试"))
}

async fn persist_new_passkey(
    transaction: &mut PgConnection,
    user_id: i64,
    challenge_id: i64,
    name: &str,
    passkey: &Passkey,
) -> Result<(), ApiError> {
    let credential_id = encode_credential_id(passkey.cred_id());
    repositories::mfa::create_passkey(&mut *transaction, user_id, name, &credential_id, passkey)
        .await
        .map_err(db_error)?;
    consume_and_audit_challenge(
        &mut *transaction,
        challenge_id,
        user_id,
        "auth.mfa.enrollment.completed",
        json!({"factor": "passkey"}),
    )
    .await
}

pub async fn revoke_passkey(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user_id: i64,
    passkey_id: i64,
    req: &MfaFactorRevokeRequest,
) -> Result<(), ApiError> {
    verify_password_and_totp(
        pool,
        auth_config,
        mfa,
        user_id,
        &req.current_password,
        &req.totp_code,
    )
    .await?;
    persist_passkey_revocation(pool, user_id, passkey_id).await
}

async fn persist_passkey_revocation(
    pool: &PgPool,
    user_id: i64,
    passkey_id: i64,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let deleted = repositories::mfa::delete_passkey(&mut transaction, user_id, passkey_id)
        .await
        .map_err(db_error)?;
    if !deleted {
        return Err(ApiError::not_found("通行密钥不存在"));
    }
    let revoked =
        revoke_user_sessions_with_audit(&mut transaction, user_id, "mfa_factor_revoked").await?;
    record_mfa_audit(
        &mut transaction,
        user_id,
        "auth.mfa.factor.revoked",
        json!({"factor": "passkey", "revokedSessionCount": revoked}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

pub fn encode_credential_id(id: &webauthn_rs::prelude::CredentialID) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(id.as_ref())
}

fn generate_recovery_codes() -> Vec<String> {
    (0..RECOVERY_CODE_COUNT)
        .map(|_| {
            let raw = session_auth::random_token()[..20].to_ascii_uppercase();
            raw.as_bytes()
                .chunks(4)
                .map(|chunk| std::str::from_utf8(chunk).unwrap_or_default())
                .collect::<Vec<_>>()
                .join("-")
        })
        .collect()
}

fn hash_recovery_code(code: &str) -> Result<String, ApiError> {
    // Codes have about 120 bits of generated entropy; this bounded profile keeps
    // ten salted hashes responsive without treating them as low-entropy passwords.
    let params = Params::new(4 * 1024, 1, 1, None)
        .map_err(|error| ApiError::internal(format!("invalid recovery hash profile: {error}")))?;
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_with_salt(code.as_bytes(), &session_auth::password_salt())
        .map(|hash| hash.to_string())
        .map_err(|error| ApiError::internal(format!("failed to hash recovery code: {error}")))
}

async fn hash_recovery_codes(codes: &[String]) -> Result<Vec<String>, ApiError> {
    let codes = codes.to_vec();
    auth_service::run_argon2_task(move || {
        codes.iter().map(|code| hash_recovery_code(code)).collect()
    })
    .await
}

async fn matching_recovery_code(
    recovery_code: &str,
    codes: Vec<repositories::mfa::RecoveryCodeRow>,
) -> Result<Option<i64>, ApiError> {
    let normalized = recovery_code.trim().to_ascii_uppercase();
    auth_service::run_argon2_task(move || {
        for code in codes {
            let parsed = PasswordHash::new(&code.code_hash).map_err(ApiError::internal)?;
            if Argon2::default()
                .verify_password(normalized.as_bytes(), &parsed)
                .is_ok()
            {
                return Ok(Some(code.id));
            }
        }
        Ok(None)
    })
    .await
}

pub(crate) async fn verify_totp_code(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user_id: i64,
    code: &str,
) -> Result<(), ApiError> {
    let user = load_user_for_mfa(pool, user_id, None).await?;
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let totp = load_reauth_totp(&mut transaction, mfa, user_id, &user.username).await?;
    let Some(counter) = matching_totp_counter(&totp, code)? else {
        drop(transaction);
        return auth_service::reject_reauth_failure(
            pool,
            auth_config,
            user_id,
            "totp",
            ApiError::validation("身份验证器验证码不正确"),
        )
        .await;
    };
    consume_reauth_totp_counter(&mut transaction, user_id, counter).await?;
    transaction.commit().await.map_err(db_error)
}

async fn load_reauth_totp(
    transaction: &mut PgConnection,
    mfa: &MfaConfig,
    user_id: i64,
    username: &str,
) -> Result<Totp, ApiError> {
    let encrypted = repositories::mfa::totp_secret_for_update(transaction, user_id)
        .await
        .map_err(db_error)?
        .ok_or_else(totp_not_enrolled_error)?;
    let secret = mfa
        .decrypt_totp_secret(user_id, &encrypted)
        .map_err(ApiError::internal)?;
    mfa.totp(username, secret).map_err(ApiError::internal)
}

fn totp_not_enrolled_error() -> ApiError {
    ApiError::forbidden("该账号尚未完成 TOTP 注册")
}

async fn consume_reauth_totp_counter(
    transaction: &mut PgConnection,
    user_id: i64,
    counter: i64,
) -> Result<(), ApiError> {
    let consumed = repositories::mfa::consume_reauth_totp_counter(transaction, user_id, counter)
        .await
        .map_err(db_error)?;
    if !consumed {
        return Err(ApiError::validation(
            "验证码已使用或已过期，请输入最新验证码",
        ));
    }
    Ok(())
}

fn matching_totp_counter(totp: &Totp, code: &str) -> Result<Option<i64>, ApiError> {
    totp.check_current(code.trim())
        .map(|counter| i64::try_from(counter).map_err(ApiError::internal))
        .transpose()
}

pub(crate) async fn verify_reauthentication(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user_id: i64,
    password: &str,
    code: Option<&str>,
) -> Result<(), ApiError> {
    auth_service::verify_current_password(pool, auth_config, user_id, password).await?;
    let summary = repositories::mfa::summary(pool, user_id)
        .await
        .map_err(db_error)?;
    if summary.totp_enabled || summary.required {
        let code = code
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| ApiError::forbidden("该操作需要身份验证器验证码"))?;
        verify_totp_code(pool, auth_config, mfa, user_id, code).await?;
    }
    auth_service::clear_reauth_failures(pool, user_id).await
}

pub(crate) async fn verify_password_and_totp(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user_id: i64,
    password: &str,
    code: &str,
) -> Result<(), ApiError> {
    auth_service::verify_current_password(pool, auth_config, user_id, password).await?;
    verify_totp_code(pool, auth_config, mfa, user_id, code).await?;
    auth_service::clear_reauth_failures(pool, user_id).await
}

pub async fn regenerate_recovery_codes(
    pool: &PgPool,
    auth_config: &AuthSessionConfig,
    mfa: &MfaConfig,
    user_id: i64,
    req: &MfaFactorRevokeRequest,
) -> Result<RecoveryCodesResponse, ApiError> {
    verify_password_and_totp(
        pool,
        auth_config,
        mfa,
        user_id,
        &req.current_password,
        &req.totp_code,
    )
    .await?;
    let codes = generate_recovery_codes();
    let hashes = hash_recovery_codes(&codes).await?;
    persist_regenerated_recovery_codes(pool, user_id, &hashes, codes.len()).await?;
    Ok(RecoveryCodesResponse { codes })
}

async fn persist_regenerated_recovery_codes(
    pool: &PgPool,
    user_id: i64,
    hashes: &[String],
    code_count: usize,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    repositories::mfa::replace_recovery_codes(&mut transaction, user_id, hashes)
        .await
        .map_err(db_error)?;
    let revoked =
        revoke_user_sessions_with_audit(&mut transaction, user_id, "mfa_recovery_regenerated")
            .await?;
    record_mfa_audit(
        &mut transaction,
        user_id,
        "auth.mfa.recovery_codes.generated",
        json!({"count": code_count, "revokedSessionCount": revoked}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

async fn load_challenge_for_update(
    transaction: &mut PgConnection,
    challenge_token: &str,
    kind: &str,
) -> Result<repositories::mfa::ChallengeRow, ApiError> {
    repositories::mfa::challenge_for_update(
        transaction,
        &session_auth::token_hash(challenge_token),
        kind,
    )
    .await
    .map_err(db_error)?
    .ok_or_else(ApiError::unauthorized)
}

fn decode_challenge_state<T: for<'de> Deserialize<'de>>(
    challenge: &repositories::mfa::ChallengeRow,
) -> Result<T, ApiError> {
    serde_json::from_value(challenge.state.0.clone()).map_err(ApiError::internal)
}

async fn load_user_for_mfa<'e>(
    executor: impl PgExecutor<'e>,
    user_id: i64,
    expected_token_version: Option<i64>,
) -> Result<UserRow, ApiError> {
    let user = repositories::users::find_by_id(executor, user_id)
        .await
        .map_err(db_error)?
        .ok_or_else(ApiError::unauthorized)?;
    if user.status != "active"
        || expected_token_version.is_some_and(|version| user.token_version != version)
    {
        return Err(ApiError::unauthorized());
    }
    Ok(user)
}

async fn record_failed_challenge(
    mut transaction: sqlx::Transaction<'_, sqlx::Postgres>,
    challenge: &repositories::mfa::ChallengeRow,
    factor: &str,
) -> Result<ApiError, ApiError> {
    let locked = repositories::mfa::record_challenge_failure(&mut transaction, challenge.id)
        .await
        .map_err(db_error)?;
    record_mfa_audit(
        &mut transaction,
        challenge.user_id,
        "auth.mfa.verify.failure",
        json!({"factor": factor, "locked": locked}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)?;
    Ok(if locked {
        ApiError::rate_limited(CHALLENGE_TTL_SECS as u64)
    } else {
        ApiError::unauthorized()
    })
}

async fn complete_verified_challenge(
    mut transaction: sqlx::Transaction<'_, sqlx::Postgres>,
    challenge: &repositories::mfa::ChallengeRow,
    factor: &str,
) -> Result<(), ApiError> {
    consume_and_audit_challenge(
        &mut transaction,
        challenge.id,
        challenge.user_id,
        "auth.mfa.verify.success",
        json!({"factor": factor}),
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

async fn consume_and_audit_challenge(
    transaction: &mut PgConnection,
    challenge_id: i64,
    user_id: i64,
    action: &str,
    metadata: Value,
) -> Result<(), ApiError> {
    repositories::mfa::consume_challenge(&mut *transaction, challenge_id)
        .await
        .map_err(db_error)?;
    record_mfa_audit(&mut *transaction, user_id, action, metadata).await
}

async fn revoke_user_sessions_with_audit(
    transaction: &mut PgConnection,
    user_id: i64,
    reason: &str,
) -> Result<u64, ApiError> {
    let revoked = repositories::auth_sessions::revoke_all_for_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    auth_service::record_session_revocation(
        &mut *transaction,
        Some(user_id),
        user_id,
        reason,
        revoked,
    )
    .await?;
    Ok(revoked)
}

async fn record_mfa_audit(
    transaction: &mut PgConnection,
    user_id: i64,
    action: &str,
    metadata: Value,
) -> Result<(), ApiError> {
    repositories::audit_logs::record(
        transaction,
        Some(user_id),
        action,
        "user",
        Some(user_id),
        metadata,
    )
    .await
    .map_err(db_error)
}

fn build_webauthn_challenge_response<T: Serialize>(
    token: String,
    public_key: T,
) -> Result<MfaWebauthnChallengeResponse, ApiError> {
    Ok(MfaWebauthnChallengeResponse {
        challenge_token: token,
        public_key: serde_json::to_value(public_key).map_err(ApiError::internal)?,
    })
}

async fn complete_login_session(
    pool: &PgPool,
    config: &AuthSessionConfig,
    persistent: bool,
    login: LoginContext,
    user: UserRow,
) -> Result<LoginSessionOutcome, ApiError> {
    auth_service::create_login_session(
        pool,
        config,
        persistent,
        auth_service::LoginThrottleKeys {
            account: login.account,
            source_ip: login.source_ip,
            account_ip: login.account_ip,
        },
        user,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_passkey_names_and_available_methods() {
        assert_eq!(
            validate_passkey_name(" MacBook Touch ID ").expect("valid name"),
            "MacBook Touch ID"
        );
        assert!(validate_passkey_name("   ").is_err());
        assert!(validate_passkey_name(&"a".repeat(81)).is_err());

        let summary = repositories::mfa::MfaSummaryRow {
            required: true,
            webauthn_user_id: None,
            totp_enabled: true,
            recovery_codes_remaining: 5,
            passkey_count: 1,
        };
        assert!(requires_mfa_step(&summary));
        assert_eq!(available_mfa_methods(&summary).len(), 3);

        let empty = repositories::mfa::MfaSummaryRow {
            required: false,
            webauthn_user_id: None,
            totp_enabled: false,
            recovery_codes_remaining: 0,
            passkey_count: 0,
        };
        assert!(!requires_mfa_step(&empty));
        assert!(available_mfa_methods(&empty).is_empty());
    }
}
