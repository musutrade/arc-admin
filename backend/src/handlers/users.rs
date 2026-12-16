//! 用户 Handler：列表 / 详情 / 创建 / 更新 / 软删除 / 分配角色

use crate::auth::RequirePermission;
use crate::error::ApiError;
use crate::models::{
    AssignRolesRequest, BatchAssignRolesRequest, BatchUserIdsRequest, CreateUserRequest, PageQuery,
    PageUser, UpdateUserRequest, UserResponse,
};
use crate::permissions::departments::READ_PERMISSION_CODE as DEPARTMENT_READ_PERMISSION_CODE;
use crate::permissions::{UserDeactivate, UserRead, UserRoleWrite, UserWrite};
use crate::services;
use crate::AppState;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;

pub async fn list(
    State(state): State<AppState>,
    auth: RequirePermission<UserRead>,
    Query(query): Query<PageQuery>,
) -> Result<Json<PageUser>, ApiError> {
    services::users::list(&state.pool, &auth, &query)
        .await
        .map(Json)
}

pub async fn get(
    State(state): State<AppState>,
    auth: RequirePermission<UserRead>,
    Path(id): Path<i64>,
) -> Result<Json<UserResponse>, ApiError> {
    services::users::get(&state.pool, &auth, id).await.map(Json)
}

pub async fn create(
    State(state): State<AppState>,
    auth: RequirePermission<UserWrite>,
    headers: HeaderMap,
    Json(req): Json<CreateUserRequest>,
) -> Result<(StatusCode, Json<UserResponse>), ApiError> {
    require_user_write_permissions(
        &auth,
        [
            (has_assigned_roles(&req), "user:roles:write"),
            (
                is_non_active_status(req.status.as_deref()),
                "user:admin:deactivate",
            ),
            (req.department_id.is_some(), DEPARTMENT_READ_PERMISSION_CODE),
        ],
    )?;
    authorize_user_mutation(&state, &auth, &headers, create_needs_step_up(&auth, &req)).await?;
    services::users::create(
        &state.pool,
        &auth,
        &req,
        auth.has("user:super_admin:grant"),
        auth.has(DEPARTMENT_READ_PERMISSION_CODE),
    )
    .await
    .map(|user| (StatusCode::CREATED, Json(user)))
}

pub async fn update(
    State(state): State<AppState>,
    auth: RequirePermission<UserWrite>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(req): Json<UpdateUserRequest>,
) -> Result<Json<UserResponse>, ApiError> {
    require_user_write_permissions(
        &auth,
        [
            (req.password.is_some(), "user:admin:reset_password"),
            (req.status.is_some(), "user:admin:deactivate"),
            (req.department_id.is_some(), DEPARTMENT_READ_PERMISSION_CODE),
        ],
    )?;
    authorize_user_mutation(&state, &auth, &headers, update_needs_step_up(&req)).await?;
    services::users::update(
        &state.pool,
        id,
        Some(&auth),
        &req,
        auth.has("user:super_admin:grant"),
        auth.has(DEPARTMENT_READ_PERMISSION_CODE),
    )
    .await
    .map(Json)
}

fn has_assigned_roles(req: &CreateUserRequest) -> bool {
    req.role_ids.as_ref().is_some_and(|ids| !ids.is_empty())
}

fn is_non_active_status(status: Option<&str>) -> bool {
    status.is_some_and(|value| value != "active")
}

fn create_needs_step_up(auth: &RequirePermission<UserWrite>, req: &CreateUserRequest) -> bool {
    has_assigned_roles(req)
        || is_non_active_status(req.status.as_deref())
        || req
            .department_id
            .is_some_and(|department_id| auth.department_id != Some(department_id))
}

fn update_needs_step_up(req: &UpdateUserRequest) -> bool {
    req.password.is_some() || req.status.is_some() || req.department_id.is_some()
}

fn require_user_write_permissions(
    auth: &RequirePermission<UserWrite>,
    checks: [(bool, &'static str); 3],
) -> Result<(), ApiError> {
    for (required, code) in checks {
        if required {
            auth.require(code)?;
        }
    }
    Ok(())
}

async fn authorize_user_mutation(
    state: &AppState,
    auth: &RequirePermission<UserWrite>,
    headers: &HeaderMap,
    needs_step_up: bool,
) -> Result<(), ApiError> {
    if needs_step_up {
        services::step_up::consume(
            &state.pool,
            auth.session_id,
            auth.user_id,
            headers,
            services::step_up::USERS_SENSITIVE_SCOPE,
        )
        .await
    } else {
        services::module_unlock::require(
            &state.pool,
            auth.session_id,
            auth.user_id,
            services::module_unlock::USERS_MODULE,
        )
        .await
    }
}

pub async fn delete(
    State(state): State<AppState>,
    auth: RequirePermission<UserDeactivate>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<StatusCode, ApiError> {
    services::step_up::consume(
        &state.pool,
        auth.session_id,
        auth.user_id,
        &headers,
        services::step_up::USERS_DELETE_SCOPE,
    )
    .await?;
    services::users::delete(&state.pool, id, Some(&auth)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn batch_delete(
    State(state): State<AppState>,
    auth: RequirePermission<UserDeactivate>,
    headers: HeaderMap,
    Json(req): Json<BatchUserIdsRequest>,
) -> Result<StatusCode, ApiError> {
    services::step_up::consume(
        &state.pool,
        auth.session_id,
        auth.user_id,
        &headers,
        services::step_up::USERS_DELETE_SCOPE,
    )
    .await?;
    services::users::delete_many(&state.pool, Some(&auth), &req).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn assign_roles(
    State(state): State<AppState>,
    auth: RequirePermission<UserRoleWrite>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(req): Json<AssignRolesRequest>,
) -> Result<StatusCode, ApiError> {
    services::step_up::consume(
        &state.pool,
        auth.session_id,
        auth.user_id,
        &headers,
        services::step_up::USERS_ROLES_SCOPE,
    )
    .await?;
    services::users::assign_roles(
        &state.pool,
        Some(&auth),
        id,
        &req,
        auth.has("user:super_admin:grant"),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn batch_assign_roles(
    State(state): State<AppState>,
    auth: RequirePermission<UserRoleWrite>,
    headers: HeaderMap,
    Json(req): Json<BatchAssignRolesRequest>,
) -> Result<StatusCode, ApiError> {
    services::step_up::consume(
        &state.pool,
        auth.session_id,
        auth.user_id,
        &headers,
        services::step_up::USERS_ROLES_SCOPE,
    )
    .await?;
    services::users::assign_roles_many(
        &state.pool,
        Some(&auth),
        &req,
        auth.has("user:super_admin:grant"),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
