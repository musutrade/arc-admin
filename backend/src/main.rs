//! arc-admin backend server entry point.

use arc_admin_backend::auth::AuthSessionConfig;
use arc_admin_backend::config::{AppConfig, AppEnvironment, LogFormat};
use arc_admin_backend::mfa::MfaConfig;
use arc_admin_backend::telemetry::{self, TelemetryGuard, TelemetryMetadata};
use arc_admin_backend::{build_router_with_metadata_and_cors, db, AppState};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::{net::SocketAddr, sync::Arc};
use tracing::Instrument;

#[tokio::main]
async fn main() -> ExitCode {
    bootstrap_and_run().await
}

async fn bootstrap_and_run() -> ExitCode {
    let environment_result = load_dotenv(&dotenv_path());
    let Some(_telemetry_guard) = init_telemetry_or_report() else {
        return ExitCode::FAILURE;
    };
    telemetry::install_panic_hook();
    run_after_telemetry(environment_result).await
}

fn dotenv_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(".env")
}

fn load_dotenv(env_path: &Path) -> anyhow::Result<()> {
    if env_path.is_file() {
        dotenvy::from_path(env_path)
            .map(|_| ())
            .map_err(|error| anyhow::anyhow!("failed to load backend/.env: {error}"))
    } else {
        Ok(())
    }
}

fn init_telemetry_or_report() -> Option<TelemetryGuard> {
    match telemetry::init(LogFormat::bootstrap_from_env()) {
        Ok(guard) => Some(guard),
        Err(error) => {
            eprintln!("failed to initialize logging: {error}");
            None
        }
    }
}

async fn run_after_telemetry(environment_result: anyhow::Result<()>) -> ExitCode {
    if let Err(error) = environment_result {
        log_configuration_failure(&error);
        return ExitCode::FAILURE;
    }
    load_config_and_run().await
}

async fn load_config_and_run() -> ExitCode {
    match AppConfig::from_env() {
        Ok(config) => run_instrumented(config).await,
        Err(error) => {
            log_configuration_failure(&error);
            ExitCode::FAILURE
        }
    }
}

fn log_configuration_failure(error: &anyhow::Error) {
    tracing::error!(
        event = "application.configuration_failure",
        error = %format!("{error:#}"),
        "application configuration failed"
    );
}

async fn run_instrumented(config: AppConfig) -> ExitCode {
    let metadata = TelemetryMetadata::from_config(&config);
    let application_span = telemetry::application_span(&metadata);
    let result = run_and_log(config, metadata)
        .instrument(application_span)
        .await;
    exit_code_from_result(&result)
}

async fn run_and_log(config: AppConfig, metadata: TelemetryMetadata) -> anyhow::Result<()> {
    let result = run(config, metadata).await;
    if let Err(error) = &result {
        tracing::error!(
            event = "application.failure",
            error = %format!("{error:#}"),
            "application stopped with error"
        );
    }
    result
}

fn exit_code_from_result<T, E>(result: &Result<T, E>) -> ExitCode {
    if result.is_ok() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

async fn run(config: AppConfig, metadata: TelemetryMetadata) -> anyhow::Result<()> {
    let pool = db::init_pool_with_config(&config.database_url, &config.database_pool).await?;
    run_with_pool(pool, config, metadata).await
}

async fn run_with_pool(
    pool: sqlx::PgPool,
    config: AppConfig,
    metadata: TelemetryMetadata,
) -> anyhow::Result<()> {
    maybe_run_migrations(&pool, config.auto_migrate).await?;
    build_and_serve(pool, config, metadata).await
}

async fn maybe_run_migrations(pool: &sqlx::PgPool, auto_migrate: bool) -> anyhow::Result<()> {
    if !auto_migrate {
        tracing::info!("automatic database migrations disabled");
        return Ok(());
    }
    run_auto_migrations(pool).await
}

async fn run_auto_migrations(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    let migrations = db::run_migrations(pool).await?;
    tracing::info!(
        applied_migrations = migrations.applied,
        embedded_migrations = migrations.embedded,
        "database migrations ready"
    );
    Ok(())
}

async fn build_and_serve(
    pool: sqlx::PgPool,
    config: AppConfig,
    metadata: TelemetryMetadata,
) -> anyhow::Result<()> {
    let cors = config.cors_layer();
    let port = config.port;
    let state = build_app_state(pool, &config)?;
    let app = build_router_with_metadata_and_cors(state, metadata, cors);
    serve_router(app, port).await
}

fn build_app_state(pool: sqlx::PgPool, config: &AppConfig) -> anyhow::Result<AppState> {
    let mfa = MfaConfig::new(
        &config.mfa_encryption_key,
        &config.webauthn_rp_id,
        &config.webauthn_rp_origin,
        &config.webauthn_rp_name,
    )?;
    Ok(AppState {
        pool,
        auth: Arc::new(build_auth_session_config(config)),
        mfa: Arc::new(mfa),
    })
}

fn build_auth_session_config(config: &AppConfig) -> AuthSessionConfig {
    AuthSessionConfig {
        session_ttl_secs: config.session_ttl_secs,
        session_idle_timeout_secs: config.session_idle_timeout_secs,
        persistent_session_ttl_secs: config.persistent_session_ttl_secs,
        persistent_session_idle_timeout_secs: config.persistent_session_idle_timeout_secs,
        max_sessions_per_user: config.max_sessions_per_user,
        login_max_failures: config.login_max_failures,
        login_ip_max_failures: config.login_ip_max_failures,
        login_account_ip_max_failures: config.login_account_ip_max_failures,
        login_failure_window_secs: config.login_failure_window_secs,
        login_lockout_secs: config.login_lockout_secs,
        trusted_proxy_cidrs: config.trusted_proxy_cidrs.clone(),
        secure_cookies: config.environment == AppEnvironment::Production,
    }
}

async fn serve_router(app: axum::Router, port: u16) -> anyhow::Result<()> {
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!("listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    serve_listener(listener, app).await
}

async fn serve_listener(
    listener: tokio::net::TcpListener,
    app: axum::Router,
) -> anyhow::Result<()> {
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install termination handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    tracing::info!("shutdown signal received");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_dotenv_when_present_and_ignores_missing_file() {
        let missing = std::env::temp_dir().join(format!(
            "arc-admin-main-missing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        load_dotenv(&missing).expect("missing .env should be ignored");

        let existing = std::env::temp_dir().join(format!(
            "arc-admin-main-existing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::write(&existing, "ARC_ADMIN_MAIN_TEST_KEY=1\n").expect("write temp .env");
        load_dotenv(&existing).expect("existing .env should load");
        let _ = std::fs::remove_file(&existing);
        assert!(dotenv_path().ends_with(".env"));
    }

    #[test]
    fn maps_results_to_expected_exit_codes() {
        assert_eq!(exit_code_from_result::<(), ()>(&Ok(())), ExitCode::SUCCESS);
        assert_eq!(exit_code_from_result::<(), ()>(&Err(())), ExitCode::FAILURE);
    }
}
