//! 统一 API 错误：thiserror 定义 + axum IntoResponse 映射为安全错误契约。

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("未认证或登录已过期")]
    Unauthorized,
    #[error("{0}")]
    Forbidden(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Conflict(String),
    #[error("{0}")]
    Validation(String),
    #[error("CSRF 校验失败，请刷新页面后重试")]
    CsrfInvalid,
    #[error("登录尝试过于频繁，请稍后再试")]
    RateLimited { retry_after_secs: u64 },
    #[error(transparent)]
    Internal(#[from] anyhow::Error),
}

impl ApiError {
    pub fn unauthorized() -> Self {
        Self::Unauthorized
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::Forbidden(message.into())
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::NotFound(message.into())
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::Conflict(message.into())
    }

    pub fn validation(message: impl Into<String>) -> Self {
        Self::Validation(message.into())
    }

    pub fn csrf_invalid() -> Self {
        Self::CsrfInvalid
    }

    pub fn rate_limited(retry_after_secs: u64) -> Self {
        Self::RateLimited { retry_after_secs }
    }

    pub fn internal(error: impl std::fmt::Display) -> Self {
        Self::Internal(anyhow::anyhow!("{error}"))
    }
}

impl ApiError {
    fn status_and_code(&self) -> (StatusCode, &'static str) {
        match self {
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
            Self::Forbidden(_) => (StatusCode::FORBIDDEN, "FORBIDDEN"),
            Self::NotFound(_) => (StatusCode::NOT_FOUND, "NOT_FOUND"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "CONFLICT"),
            Self::Validation(_) => (StatusCode::UNPROCESSABLE_ENTITY, "VALIDATION_ERROR"),
            Self::CsrfInvalid => (StatusCode::FORBIDDEN, "CSRF_INVALID"),
            Self::RateLimited { .. } => (StatusCode::TOO_MANY_REQUESTS, "RATE_LIMITED"),
            Self::Internal(_) => (StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR"),
        }
    }

    fn client_message(&self, code: &'static str, trace_id: &str) -> String {
        match self {
            Self::Internal(error) => {
                tracing::error!(
                    event = "api.error",
                    trace_id = %trace_id,
                    error_code = code,
                    error = %format!("{error:#}"),
                    "internal API error"
                );
                "服务器内部错误".to_string()
            }
            other => other.to_string(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code) = self.status_and_code();
        let trace_id = crate::telemetry::current_trace_id().unwrap_or_else(unavailable_trace_id);
        let message = self.client_message(code, &trace_id);
        let mut response = error_response(status, code, message, trace_id);
        attach_retry_after(&mut response, &self);
        response
    }
}

fn unavailable_trace_id() -> String {
    "unavailable".to_string()
}

fn attach_retry_after(response: &mut Response, error: &ApiError) {
    if let ApiError::RateLimited { retry_after_secs } = error {
        if let Ok(value) = retry_after_secs.to_string().parse() {
            response
                .headers_mut()
                .insert(axum::http::header::RETRY_AFTER, value);
        }
    }
}

pub(crate) fn internal_error_response() -> Response {
    let trace_id =
        crate::telemetry::current_trace_id().unwrap_or_else(|| "unavailable".to_string());
    error_response(
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "服务器内部错误".to_string(),
        trace_id,
    )
}

fn error_response(
    status: StatusCode,
    code: &'static str,
    message: String,
    trace_id: String,
) -> Response {
    let body = ErrorEnvelope {
        error: ErrorBody {
            code,
            message,
            trace_id,
        },
    };
    (status, Json(body)).into_response()
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct ErrorEnvelope {
    pub error: ErrorBody,
}

#[derive(Debug, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
    pub trace_id: String,
}

/// sqlx 错误 → ApiError（唯一约束 → 409，外键 → 422，其余 → 500）
pub fn db_error(error: sqlx::Error) -> ApiError {
    if let sqlx::Error::Database(db) = &error {
        if db.is_unique_violation() {
            return ApiError::conflict("唯一约束冲突：用户名或角色编码已存在");
        }
        if db.is_foreign_key_violation() {
            return ApiError::validation("关联数据不存在或仍被引用");
        }
    }
    ApiError::internal(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;

    #[tokio::test]
    async fn internal_error_response_does_not_expose_root_cause() {
        let response = ApiError::internal("database password leaked").into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);

        let body = response
            .into_body()
            .collect()
            .await
            .expect("collect error response")
            .to_bytes();
        let body = String::from_utf8(body.to_vec()).expect("UTF-8 error response");
        assert!(body.contains("服务器内部错误"));
        assert!(body.contains("\"traceId\":\"unavailable\""));
        assert!(!body.contains("database password leaked"));
    }

    #[tokio::test]
    async fn maps_all_api_error_variants_to_expected_status_codes() {
        let cases = [
            (
                ApiError::unauthorized(),
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
            ),
            (
                ApiError::forbidden("no"),
                StatusCode::FORBIDDEN,
                "FORBIDDEN",
            ),
            (
                ApiError::not_found("missing"),
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
            ),
            (ApiError::conflict("dup"), StatusCode::CONFLICT, "CONFLICT"),
            (
                ApiError::validation("bad"),
                StatusCode::UNPROCESSABLE_ENTITY,
                "VALIDATION_ERROR",
            ),
            (
                ApiError::csrf_invalid(),
                StatusCode::FORBIDDEN,
                "CSRF_INVALID",
            ),
            (
                ApiError::rate_limited(42),
                StatusCode::TOO_MANY_REQUESTS,
                "RATE_LIMITED",
            ),
            (
                ApiError::internal("secret"),
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
            ),
        ];

        for (error, expected_status, expected_code) in cases {
            let response = error.into_response();
            assert_eq!(response.status(), expected_status);
            if expected_status == StatusCode::TOO_MANY_REQUESTS {
                assert_eq!(response.headers()[axum::http::header::RETRY_AFTER], "42");
            }
            let bytes = response
                .into_body()
                .collect()
                .await
                .expect("collect response")
                .to_bytes();
            let parsed: serde_json::Value =
                serde_json::from_slice(&bytes).expect("json error body");
            assert_eq!(parsed["error"]["code"], expected_code);
        }
    }

    #[derive(Debug)]
    struct FakeDbError {
        kind: FakeDbErrorKind,
    }

    #[derive(Debug, Clone, Copy)]
    enum FakeDbErrorKind {
        Unique,
        ForeignKey,
        Other,
    }

    impl std::fmt::Display for FakeDbError {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            write!(f, "fake db error")
        }
    }

    impl std::error::Error for FakeDbError {}

    impl sqlx::error::DatabaseError for FakeDbError {
        fn message(&self) -> &str {
            "fake db error"
        }

        fn as_error(&self) -> &(dyn std::error::Error + Send + Sync + 'static) {
            self
        }

        fn as_error_mut(&mut self) -> &mut (dyn std::error::Error + Send + Sync + 'static) {
            self
        }

        fn into_error(self: Box<Self>) -> Box<dyn std::error::Error + Send + Sync + 'static> {
            self
        }

        fn kind(&self) -> sqlx::error::ErrorKind {
            match self.kind {
                FakeDbErrorKind::Unique => sqlx::error::ErrorKind::UniqueViolation,
                FakeDbErrorKind::ForeignKey => sqlx::error::ErrorKind::ForeignKeyViolation,
                FakeDbErrorKind::Other => sqlx::error::ErrorKind::Other,
            }
        }
    }

    #[test]
    fn db_error_maps_unique_foreign_key_and_other_errors() {
        let unique = db_error(sqlx::Error::Database(Box::new(FakeDbError {
            kind: FakeDbErrorKind::Unique,
        })));
        assert!(matches!(unique, ApiError::Conflict(_)));

        let fk = db_error(sqlx::Error::Database(Box::new(FakeDbError {
            kind: FakeDbErrorKind::ForeignKey,
        })));
        assert!(matches!(fk, ApiError::Validation(_)));

        let other_db = db_error(sqlx::Error::Database(Box::new(FakeDbError {
            kind: FakeDbErrorKind::Other,
        })));
        assert!(matches!(other_db, ApiError::Internal(_)));

        let non_db = db_error(sqlx::Error::RowNotFound);
        assert!(matches!(non_db, ApiError::Internal(_)));
    }
}
