//! Runtime configuration and production safety checks.

use crate::auth::CSRF_HEADER;
use crate::db::{DatabasePoolConfig, DatabasePoolConfigValues};
use crate::services::step_up::STEP_UP_HEADER;
use crate::telemetry::REQUEST_ID_HEADER;
use anyhow::{bail, Context};
use axum::http::header::CONTENT_TYPE;
use axum::http::{HeaderValue, Method};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use ipnet::IpNet;
use sha2::{Digest, Sha256};
use tower_http::cors::{AllowOrigin, CorsLayer};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppEnvironment {
    Development,
    Test,
    Production,
}

impl AppEnvironment {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Test => "test",
            Self::Production => "production",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogFormat {
    Pretty,
    Json,
}

impl LogFormat {
    pub fn bootstrap_from_env() -> Self {
        Self::resolve_bootstrap(
            std::env::var("LOG_FORMAT").ok().as_deref(),
            std::env::var("APP_ENV").ok().as_deref(),
        )
    }

    fn resolve_bootstrap(log_format: Option<&str>, app_env: Option<&str>) -> Self {
        match log_format {
            Some("json") => Self::Json,
            Some("pretty") => Self::Pretty,
            _ if matches!(app_env, Some("production" | "prod")) => Self::Json,
            _ => Self::Pretty,
        }
    }
}

pub struct AppConfig {
    pub database_url: String,
    pub database_pool: DatabasePoolConfig,
    pub auto_migrate: bool,
    pub port: u16,
    pub session_ttl_secs: i64,
    pub session_idle_timeout_secs: i64,
    pub persistent_session_ttl_secs: i64,
    pub persistent_session_idle_timeout_secs: i64,
    pub max_sessions_per_user: i64,
    pub login_max_failures: i32,
    pub login_ip_max_failures: i32,
    pub login_account_ip_max_failures: i32,
    pub login_failure_window_secs: i64,
    pub login_lockout_secs: i64,
    pub trusted_proxy_cidrs: Vec<IpNet>,
    pub environment: AppEnvironment,
    pub log_format: LogFormat,
    pub service_name: String,
    pub mfa_encryption_key: Vec<u8>,
    pub webauthn_rp_id: String,
    pub webauthn_rp_origin: String,
    pub webauthn_rp_name: String,
    allowed_origins: Vec<HeaderValue>,
}

#[derive(Default)]
struct ConfigValues {
    database_url: Option<String>,
    db_max_connections: Option<String>,
    db_min_connections: Option<String>,
    db_acquire_timeout_secs: Option<String>,
    db_connect_timeout_secs: Option<String>,
    db_idle_timeout_secs: Option<String>,
    db_max_lifetime_secs: Option<String>,
    db_statement_timeout_ms: Option<String>,
    auto_migrate: Option<String>,
    port: Option<String>,
    session_ttl_secs: Option<String>,
    session_idle_timeout_secs: Option<String>,
    persistent_session_ttl_secs: Option<String>,
    persistent_session_idle_timeout_secs: Option<String>,
    max_sessions_per_user: Option<String>,
    login_max_failures: Option<String>,
    login_ip_max_failures: Option<String>,
    login_account_ip_max_failures: Option<String>,
    login_failure_window_secs: Option<String>,
    login_lockout_secs: Option<String>,
    trusted_proxy_cidrs: Option<String>,
    app_env: Option<String>,
    cors_allowed_origins: Option<String>,
    log_format: Option<String>,
    service_name: Option<String>,
    mfa_encryption_key: Option<String>,
    webauthn_rp_id: Option<String>,
    webauthn_rp_origin: Option<String>,
    webauthn_rp_name: Option<String>,
}

impl AppConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_values(ConfigValues {
            database_url: std::env::var("DATABASE_URL").ok(),
            db_max_connections: std::env::var("DB_MAX_CONNECTIONS").ok(),
            db_min_connections: std::env::var("DB_MIN_CONNECTIONS").ok(),
            db_acquire_timeout_secs: std::env::var("DB_ACQUIRE_TIMEOUT_SECS").ok(),
            db_connect_timeout_secs: std::env::var("DB_CONNECT_TIMEOUT_SECS").ok(),
            db_idle_timeout_secs: std::env::var("DB_IDLE_TIMEOUT_SECS").ok(),
            db_max_lifetime_secs: std::env::var("DB_MAX_LIFETIME_SECS").ok(),
            db_statement_timeout_ms: std::env::var("DB_STATEMENT_TIMEOUT_MS").ok(),
            auto_migrate: std::env::var("AUTO_MIGRATE").ok(),
            port: std::env::var("PORT").ok(),
            session_ttl_secs: std::env::var("SESSION_TTL_SECS").ok(),
            session_idle_timeout_secs: std::env::var("SESSION_IDLE_TIMEOUT_SECS").ok(),
            persistent_session_ttl_secs: std::env::var("PERSISTENT_SESSION_TTL_SECS").ok(),
            persistent_session_idle_timeout_secs: std::env::var(
                "PERSISTENT_SESSION_IDLE_TIMEOUT_SECS",
            )
            .ok(),
            max_sessions_per_user: std::env::var("MAX_SESSIONS_PER_USER").ok(),
            login_max_failures: std::env::var("LOGIN_MAX_FAILURES").ok(),
            login_ip_max_failures: std::env::var("LOGIN_IP_MAX_FAILURES").ok(),
            login_account_ip_max_failures: std::env::var("LOGIN_ACCOUNT_IP_MAX_FAILURES").ok(),
            login_failure_window_secs: std::env::var("LOGIN_FAILURE_WINDOW_SECS").ok(),
            login_lockout_secs: std::env::var("LOGIN_LOCKOUT_SECS").ok(),
            trusted_proxy_cidrs: std::env::var("TRUSTED_PROXY_CIDRS").ok(),
            app_env: std::env::var("APP_ENV").ok(),
            cors_allowed_origins: std::env::var("CORS_ALLOWED_ORIGINS").ok(),
            log_format: std::env::var("LOG_FORMAT").ok(),
            service_name: std::env::var("SERVICE_NAME").ok(),
            mfa_encryption_key: std::env::var("MFA_ENCRYPTION_KEY").ok(),
            webauthn_rp_id: std::env::var("WEBAUTHN_RP_ID").ok(),
            webauthn_rp_origin: std::env::var("WEBAUTHN_RP_ORIGIN").ok(),
            webauthn_rp_name: std::env::var("WEBAUTHN_RP_NAME").ok(),
        })
    }

    fn from_values(values: ConfigValues) -> anyhow::Result<Self> {
        let core = parse_core_config(&values)?;
        let auth_limits = parse_auth_limits(&values)?;
        let observability = parse_observability_config(core.environment, &values)?;
        let mfa = parse_mfa_settings(core.environment, &values)?;

        Ok(Self {
            database_url: core.database_url,
            database_pool: core.database_pool,
            auto_migrate: core.auto_migrate,
            port: core.port,
            session_ttl_secs: auth_limits.session_ttl_secs,
            session_idle_timeout_secs: auth_limits.session_idle_timeout_secs,
            persistent_session_ttl_secs: auth_limits.persistent_session_ttl_secs,
            persistent_session_idle_timeout_secs: auth_limits.persistent_session_idle_timeout_secs,
            max_sessions_per_user: auth_limits.max_sessions_per_user,
            login_max_failures: auth_limits.login_max_failures,
            login_ip_max_failures: auth_limits.login_ip_max_failures,
            login_account_ip_max_failures: auth_limits.login_account_ip_max_failures,
            login_failure_window_secs: auth_limits.login_failure_window_secs,
            login_lockout_secs: auth_limits.login_lockout_secs,
            trusted_proxy_cidrs: auth_limits.trusted_proxy_cidrs,
            environment: core.environment,
            log_format: observability.log_format,
            service_name: observability.service_name,
            mfa_encryption_key: mfa.mfa_encryption_key,
            webauthn_rp_id: mfa.webauthn_rp_id,
            webauthn_rp_origin: mfa.webauthn_rp_origin,
            webauthn_rp_name: mfa.webauthn_rp_name,
            allowed_origins: observability.allowed_origins,
        })
    }

    pub fn cors_layer(&self) -> CorsLayer {
        if self.allowed_origins.is_empty() {
            return CorsLayer::permissive();
        }

        CorsLayer::new()
            .allow_origin(AllowOrigin::list(self.allowed_origins.clone()))
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([CONTENT_TYPE, CSRF_HEADER, REQUEST_ID_HEADER, STEP_UP_HEADER])
            .expose_headers([REQUEST_ID_HEADER])
            .allow_credentials(true)
    }
}

struct CoreConfig {
    database_url: String,
    database_pool: DatabasePoolConfig,
    auto_migrate: bool,
    port: u16,
    environment: AppEnvironment,
}

struct SessionTimeouts {
    session_ttl_secs: i64,
    session_idle_timeout_secs: i64,
    persistent_session_ttl_secs: i64,
    persistent_session_idle_timeout_secs: i64,
}

struct LoginThrottleSettings {
    login_max_failures: i32,
    login_ip_max_failures: i32,
    login_account_ip_max_failures: i32,
    login_failure_window_secs: i64,
    login_lockout_secs: i64,
}

struct AuthLimitsConfig {
    session_ttl_secs: i64,
    session_idle_timeout_secs: i64,
    persistent_session_ttl_secs: i64,
    persistent_session_idle_timeout_secs: i64,
    max_sessions_per_user: i64,
    login_max_failures: i32,
    login_ip_max_failures: i32,
    login_account_ip_max_failures: i32,
    login_failure_window_secs: i64,
    login_lockout_secs: i64,
    trusted_proxy_cidrs: Vec<IpNet>,
}

struct ObservabilityConfig {
    allowed_origins: Vec<HeaderValue>,
    log_format: LogFormat,
    service_name: String,
}

struct MfaSettingsConfig {
    mfa_encryption_key: Vec<u8>,
    webauthn_rp_id: String,
    webauthn_rp_origin: String,
    webauthn_rp_name: String,
}

fn parse_core_config(values: &ConfigValues) -> anyhow::Result<CoreConfig> {
    let database_url = values.database_url.clone().context(
        "DATABASE_URL is required; configure it in backend/.env or the process environment",
    )?;
    let environment = parse_environment(values.app_env.as_deref())?;
    let database_pool = DatabasePoolConfig::from_values(DatabasePoolConfigValues {
        max_connections: values.db_max_connections.clone(),
        min_connections: values.db_min_connections.clone(),
        acquire_timeout_secs: values.db_acquire_timeout_secs.clone(),
        connect_timeout_secs: values.db_connect_timeout_secs.clone(),
        idle_timeout_secs: values.db_idle_timeout_secs.clone(),
        max_lifetime_secs: values.db_max_lifetime_secs.clone(),
        statement_timeout_ms: values.db_statement_timeout_ms.clone(),
    })?;
    let auto_migrate = parse_bool(
        "AUTO_MIGRATE",
        values.auto_migrate.clone(),
        environment != AppEnvironment::Production,
    )?;
    let port = parse_port(values.port.as_deref())?;
    Ok(CoreConfig {
        database_url,
        database_pool,
        auto_migrate,
        port,
        environment,
    })
}

fn parse_environment(value: Option<&str>) -> anyhow::Result<AppEnvironment> {
    match value.unwrap_or("development") {
        "development" | "dev" => Ok(AppEnvironment::Development),
        "test" => Ok(AppEnvironment::Test),
        "production" | "prod" => Ok(AppEnvironment::Production),
        other => bail!("APP_ENV must be development, test, or production; got {other:?}"),
    }
}

fn parse_port(value: Option<&str>) -> anyhow::Result<u16> {
    let port = value
        .unwrap_or("8080")
        .parse::<u16>()
        .context("PORT must be an integer between 1 and 65535")?;
    if port == 0 {
        bail!("PORT must be an integer between 1 and 65535");
    }
    Ok(port)
}

fn parse_auth_limits(values: &ConfigValues) -> anyhow::Result<AuthLimitsConfig> {
    let timeouts = parse_session_timeouts(values)?;
    let throttle = parse_login_throttle(values)?;
    let max_sessions_per_user = positive_i64(
        "MAX_SESSIONS_PER_USER",
        values.max_sessions_per_user.clone(),
        10,
    )?;
    let trusted_proxy_cidrs = parse_trusted_proxy_cidrs(values.trusted_proxy_cidrs.clone())?;
    Ok(AuthLimitsConfig {
        session_ttl_secs: timeouts.session_ttl_secs,
        session_idle_timeout_secs: timeouts.session_idle_timeout_secs,
        persistent_session_ttl_secs: timeouts.persistent_session_ttl_secs,
        persistent_session_idle_timeout_secs: timeouts.persistent_session_idle_timeout_secs,
        max_sessions_per_user,
        login_max_failures: throttle.login_max_failures,
        login_ip_max_failures: throttle.login_ip_max_failures,
        login_account_ip_max_failures: throttle.login_account_ip_max_failures,
        login_failure_window_secs: throttle.login_failure_window_secs,
        login_lockout_secs: throttle.login_lockout_secs,
        trusted_proxy_cidrs,
    })
}

fn parse_session_timeouts(values: &ConfigValues) -> anyhow::Result<SessionTimeouts> {
    let session_ttl_secs =
        positive_i64("SESSION_TTL_SECS", values.session_ttl_secs.clone(), 28_800)?;
    let session_idle_timeout_secs = positive_i64(
        "SESSION_IDLE_TIMEOUT_SECS",
        values.session_idle_timeout_secs.clone(),
        1_800,
    )?;
    let persistent_session_ttl_secs = positive_i64(
        "PERSISTENT_SESSION_TTL_SECS",
        values.persistent_session_ttl_secs.clone(),
        2_592_000,
    )?;
    let persistent_session_idle_timeout_secs = positive_i64(
        "PERSISTENT_SESSION_IDLE_TIMEOUT_SECS",
        values.persistent_session_idle_timeout_secs.clone(),
        604_800,
    )?;
    if session_idle_timeout_secs > session_ttl_secs {
        bail!("SESSION_IDLE_TIMEOUT_SECS cannot exceed SESSION_TTL_SECS");
    }
    if persistent_session_idle_timeout_secs > persistent_session_ttl_secs {
        bail!("PERSISTENT_SESSION_IDLE_TIMEOUT_SECS cannot exceed PERSISTENT_SESSION_TTL_SECS");
    }
    Ok(SessionTimeouts {
        session_ttl_secs,
        session_idle_timeout_secs,
        persistent_session_ttl_secs,
        persistent_session_idle_timeout_secs,
    })
}

fn parse_login_throttle(values: &ConfigValues) -> anyhow::Result<LoginThrottleSettings> {
    Ok(LoginThrottleSettings {
        login_max_failures: positive_i32(
            "LOGIN_MAX_FAILURES",
            values.login_max_failures.clone(),
            5,
        )?,
        login_ip_max_failures: positive_i32(
            "LOGIN_IP_MAX_FAILURES",
            values.login_ip_max_failures.clone(),
            50,
        )?,
        login_account_ip_max_failures: positive_i32(
            "LOGIN_ACCOUNT_IP_MAX_FAILURES",
            values.login_account_ip_max_failures.clone(),
            5,
        )?,
        login_failure_window_secs: positive_i64(
            "LOGIN_FAILURE_WINDOW_SECS",
            values.login_failure_window_secs.clone(),
            900,
        )?,
        login_lockout_secs: positive_i64(
            "LOGIN_LOCKOUT_SECS",
            values.login_lockout_secs.clone(),
            900,
        )?,
    })
}

fn parse_observability_config(
    environment: AppEnvironment,
    values: &ConfigValues,
) -> anyhow::Result<ObservabilityConfig> {
    let allowed_origins = parse_origins(values.cors_allowed_origins.clone())?;
    if environment == AppEnvironment::Production && allowed_origins.is_empty() {
        bail!("production requires CORS_ALLOWED_ORIGINS with at least one explicit origin");
    }
    let log_format = parse_log_format(environment, values.log_format.as_deref())?;
    let service_name = parse_service_name(values.service_name.clone())?;
    Ok(ObservabilityConfig {
        allowed_origins,
        log_format,
        service_name,
    })
}

fn parse_log_format(environment: AppEnvironment, value: Option<&str>) -> anyhow::Result<LogFormat> {
    match value {
        Some("pretty") => Ok(LogFormat::Pretty),
        Some("json") => Ok(LogFormat::Json),
        Some(other) => bail!("LOG_FORMAT must be pretty or json; got {other:?}"),
        None if environment == AppEnvironment::Production => Ok(LogFormat::Json),
        None => Ok(LogFormat::Pretty),
    }
}

fn parse_service_name(value: Option<String>) -> anyhow::Result<String> {
    let service_name = value.unwrap_or_else(default_service_name);
    if !is_valid_service_name(&service_name) {
        bail!("SERVICE_NAME must be 1-64 ASCII letters, digits, '.', '_' or '-'");
    }
    Ok(service_name)
}

fn default_service_name() -> String {
    "arc-admin-backend".to_string()
}

fn is_valid_service_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
}

fn parse_mfa_settings(
    environment: AppEnvironment,
    values: &ConfigValues,
) -> anyhow::Result<MfaSettingsConfig> {
    let mfa_encryption_key =
        parse_mfa_encryption_key(environment, values.mfa_encryption_key.clone())?;
    let (webauthn_rp_id, webauthn_rp_origin, webauthn_rp_name) = parse_webauthn_settings(
        environment,
        values.webauthn_rp_id.clone(),
        values.webauthn_rp_origin.clone(),
        values.webauthn_rp_name.clone(),
    )?;
    Ok(MfaSettingsConfig {
        mfa_encryption_key,
        webauthn_rp_id,
        webauthn_rp_origin,
        webauthn_rp_name,
    })
}

fn parse_mfa_encryption_key(
    environment: AppEnvironment,
    value: Option<String>,
) -> anyhow::Result<Vec<u8>> {
    let key = match value.filter(|raw| !raw.is_empty()) {
        Some(raw) => STANDARD
            .decode(raw)
            .context("MFA_ENCRYPTION_KEY must be base64 encoded")?,
        None if environment == AppEnvironment::Production => {
            bail!("production requires MFA_ENCRYPTION_KEY from the secret manager")
        }
        None => Sha256::digest(b"arc-admin-development-only-mfa-key").to_vec(),
    };
    if key.len() != 32 {
        bail!("MFA_ENCRYPTION_KEY must decode to exactly 32 bytes");
    }
    Ok(key)
}

fn parse_webauthn_settings(
    environment: AppEnvironment,
    rp_id: Option<String>,
    rp_origin: Option<String>,
    rp_name: Option<String>,
) -> anyhow::Result<(String, String, String)> {
    let rp_id = resolve_webauthn_rp_id(environment, rp_id)?;
    let rp_origin = resolve_webauthn_rp_origin(environment, rp_origin)?;
    let rp_name = rp_name.unwrap_or_else(default_rp_name);
    if rp_name.trim().is_empty() {
        bail!("WEBAUTHN_RP_NAME must not be empty");
    }
    Ok((rp_id, rp_origin, rp_name))
}

fn resolve_webauthn_rp_id(
    environment: AppEnvironment,
    value: Option<String>,
) -> anyhow::Result<String> {
    let rp_id = match value {
        Some(raw) => raw.trim().to_string(),
        None if environment == AppEnvironment::Production => {
            bail!("production requires explicit WEBAUTHN_RP_ID")
        }
        None => default_rp_id(),
    };
    if rp_id.is_empty() {
        bail!("WEBAUTHN_RP_ID must not be empty");
    }
    Ok(rp_id)
}

fn resolve_webauthn_rp_origin(
    environment: AppEnvironment,
    value: Option<String>,
) -> anyhow::Result<String> {
    let rp_origin = match value {
        Some(raw) => raw.trim().to_string(),
        None if environment == AppEnvironment::Production => {
            bail!("production requires explicit WEBAUTHN_RP_ORIGIN")
        }
        None => default_rp_origin(),
    };
    if rp_origin.is_empty() {
        bail!("WEBAUTHN_RP_ORIGIN must not be empty");
    }
    if environment == AppEnvironment::Production && !rp_origin.starts_with("https://") {
        bail!("production WEBAUTHN_RP_ORIGIN must use https://");
    }
    Ok(rp_origin)
}

fn default_rp_id() -> String {
    "localhost".to_string()
}

fn default_rp_origin() -> String {
    "http://localhost:4200".to_string()
}

fn default_rp_name() -> String {
    "Arc Admin".to_string()
}

fn positive_i64(name: &str, value: Option<String>, default: i64) -> anyhow::Result<i64> {
    let value = value
        .as_deref()
        .map(str::parse::<i64>)
        .transpose()
        .with_context(|| format!("{name} must be a positive integer"))?
        .unwrap_or(default);
    if value <= 0 {
        bail!("{name} must be a positive integer");
    }
    Ok(value)
}

fn positive_i32(name: &str, value: Option<String>, default: i32) -> anyhow::Result<i32> {
    let value = value
        .as_deref()
        .map(str::parse::<i32>)
        .transpose()
        .with_context(|| format!("{name} must be a positive integer"))?
        .unwrap_or(default);
    if value <= 0 {
        bail!("{name} must be a positive integer");
    }
    Ok(value)
}

fn parse_bool(name: &str, value: Option<String>, default: bool) -> anyhow::Result<bool> {
    match value.as_deref() {
        None => Ok(default),
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        Some(value) => bail!("{name} must be true or false; got {value:?}"),
    }
}

fn parse_origins(value: Option<String>) -> anyhow::Result<Vec<HeaderValue>> {
    value
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(|origin| {
            if origin == "*" {
                bail!("CORS_ALLOWED_ORIGINS must contain explicit origins, not '*'");
            }
            origin
                .parse::<HeaderValue>()
                .with_context(|| format!("invalid CORS origin {origin:?}"))
        })
        .collect()
}

fn parse_trusted_proxy_cidrs(value: Option<String>) -> anyhow::Result<Vec<IpNet>> {
    value
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|cidr| !cidr.is_empty())
        .map(|cidr| {
            cidr.parse::<IpNet>()
                .with_context(|| format!("invalid trusted proxy CIDR {cidr:?}"))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(environment: &str, origins: Option<&str>) -> anyhow::Result<AppConfig> {
        let is_prod = matches!(environment, "production" | "prod");
        let mut key = [0_u8; 32];
        getrandom::fill(&mut key).expect("generate test key");
        AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            app_env: Some(environment.to_string()),
            cors_allowed_origins: origins.map(str::to_string),
            mfa_encryption_key: Some(STANDARD.encode(key)),
            webauthn_rp_id: is_prod.then(|| "admin.example.com".to_string()),
            webauthn_rp_origin: is_prod.then(|| "https://admin.example.com".to_string()),
            ..ConfigValues::default()
        })
    }

    #[test]
    fn development_has_safe_local_defaults() {
        let config = config("development", None).expect("development config");

        assert_eq!(config.environment, AppEnvironment::Development);
        assert_eq!(config.log_format, LogFormat::Pretty);
        assert_eq!(config.session_ttl_secs, 28_800);
        assert_eq!(config.login_max_failures, 5);
        assert_eq!(config.login_ip_max_failures, 50);
        assert!(config.auto_migrate);
        assert!(config.trusted_proxy_cidrs.is_empty());
    }

    #[test]
    fn empty_mfa_encryption_key_uses_non_production_default() {
        let config = AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            app_env: Some("test".to_string()),
            mfa_encryption_key: Some(String::new()),
            ..ConfigValues::default()
        })
        .expect("empty non-production MFA key should use the default");

        assert_eq!(
            config.mfa_encryption_key,
            Sha256::digest(b"arc-admin-development-only-mfa-key").to_vec()
        );
    }

    #[test]
    fn production_requires_explicit_cors_origins() {
        let error = config("production", None)
            .err()
            .expect("missing origins must fail");

        assert!(error.to_string().contains("CORS_ALLOWED_ORIGINS"));
    }

    #[test]
    fn production_uses_json_logs_by_default() {
        let config =
            config("production", Some("https://admin.example.com")).expect("production config");

        assert_eq!(config.log_format, LogFormat::Json);
        assert!(!config.auto_migrate);
    }

    #[test]
    fn idle_timeout_cannot_exceed_absolute_session_ttl() {
        let error = AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            session_ttl_secs: Some("60".to_string()),
            session_idle_timeout_secs: Some("61".to_string()),
            ..ConfigValues::default()
        })
        .err()
        .expect("invalid session timeouts must fail");

        assert!(error.to_string().contains("SESSION_IDLE_TIMEOUT_SECS"));
    }

    #[test]
    fn trusted_proxy_cidrs_are_validated() {
        let config = AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            trusted_proxy_cidrs: Some("10.0.0.0/8, 2001:db8::/32".to_string()),
            ..ConfigValues::default()
        })
        .expect("valid trusted proxy CIDRs");
        assert_eq!(config.trusted_proxy_cidrs.len(), 2);

        let error = AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            trusted_proxy_cidrs: Some("not-a-cidr".to_string()),
            ..ConfigValues::default()
        })
        .err()
        .expect("invalid trusted proxy CIDR must fail");
        assert!(error.to_string().contains("trusted proxy CIDR"));
    }

    #[test]
    fn environment_and_bootstrap_log_format_helpers_cover_all_variants() {
        assert_eq!(AppEnvironment::Development.as_str(), "development");
        assert_eq!(AppEnvironment::Test.as_str(), "test");
        assert_eq!(AppEnvironment::Production.as_str(), "production");

        assert_eq!(
            LogFormat::resolve_bootstrap(Some("json"), None),
            LogFormat::Json
        );
        assert_eq!(
            LogFormat::resolve_bootstrap(Some("pretty"), Some("production")),
            LogFormat::Pretty
        );
        assert_eq!(
            LogFormat::resolve_bootstrap(None, Some("production")),
            LogFormat::Json
        );
        assert_eq!(
            LogFormat::resolve_bootstrap(None, Some("prod")),
            LogFormat::Json
        );
        assert_eq!(
            LogFormat::resolve_bootstrap(None, Some("development")),
            LogFormat::Pretty
        );
        let _ = LogFormat::bootstrap_from_env();
    }

    #[test]
    fn validates_port_environment_log_format_service_name_mfa_and_webauthn() {
        assert!(parse_environment(Some("dev")).is_ok());
        assert!(parse_environment(Some("invalid")).is_err());
        assert!(parse_port(Some("0")).is_err());
        assert!(parse_port(Some("not-a-port")).is_err());
        assert!(parse_log_format(AppEnvironment::Development, Some("pretty")).is_ok());
        assert!(parse_log_format(AppEnvironment::Development, Some("json")).is_ok());
        assert!(parse_log_format(AppEnvironment::Development, Some("xml")).is_err());
        assert!(parse_service_name(Some(String::new())).is_err());
        assert!(parse_service_name(Some("bad name".to_string())).is_err());
        assert!(parse_mfa_encryption_key(AppEnvironment::Production, None).is_err());
        assert!(parse_mfa_encryption_key(
            AppEnvironment::Development,
            Some(STANDARD.encode([1_u8; 16]))
        )
        .is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Development,
            Some(String::new()),
            None,
            None
        )
        .is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Development,
            None,
            Some(String::new()),
            None
        )
        .is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Development,
            None,
            None,
            Some(String::new())
        )
        .is_err());
        assert!(parse_webauthn_settings(AppEnvironment::Production, None, None, None).is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Production,
            Some("admin.example.com".to_string()),
            None,
            None
        )
        .is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Production,
            Some("admin.example.com".to_string()),
            Some("http://admin.example.com".to_string()),
            None
        )
        .is_err());
        assert!(parse_webauthn_settings(
            AppEnvironment::Production,
            Some("admin.example.com".to_string()),
            Some("https://admin.example.com".to_string()),
            None
        )
        .is_ok());
        assert!(parse_origins(Some("*".to_string())).is_err());
        assert!(parse_bool("AUTO_MIGRATE", Some("maybe".to_string()), true).is_err());
        assert!(AppConfig::from_values(ConfigValues {
            database_url: Some("postgres://localhost/test".to_string()),
            persistent_session_ttl_secs: Some("60".to_string()),
            persistent_session_idle_timeout_secs: Some("61".to_string()),
            ..ConfigValues::default()
        })
        .is_err());
    }

    #[tokio::test]
    async fn cors_layer_allows_step_up_header_on_preflight() {
        use axum::body::Body;
        use axum::http::{header, Request, StatusCode};
        use tower::ServiceExt;

        let origin = "https://admin.example.com";
        let config = config("production", Some(origin)).expect("production config");
        let app = axum::Router::new()
            .route("/api/v1/healthz", axum::routing::get(|| async { "ok" }))
            .layer(config.cors_layer());
        let request = Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/v1/healthz")
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "POST")
            .header(
                header::ACCESS_CONTROL_REQUEST_HEADERS,
                "content-type, x-csrf-token, x-step-up-token",
            )
            .body(Body::empty())
            .expect("preflight request");
        let response = app.oneshot(request).await.expect("preflight response");
        assert_eq!(response.status(), StatusCode::OK);
        let allowed = response
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
            .and_then(|value| value.to_str().ok())
            .expect("Access-Control-Allow-Headers");
        assert!(
            allowed.to_ascii_lowercase().contains("x-step-up-token"),
            "expected x-step-up-token in {allowed:?}"
        );
    }
}
