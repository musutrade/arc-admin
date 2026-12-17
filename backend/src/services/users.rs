//! 用户服务：参数校验 + 业务规则（无 SQL）

use crate::access::{ActorContext, DataScope};
use crate::error::{db_error, ApiError};
use crate::models::{
    nullable_patch, user_response, user_with_roles_response, AssignRolesRequest,
    BatchAssignRolesRequest, BatchUserIdsRequest, CreateUserRequest, PageQuery, PageUser,
    UpdateUserRequest, UserResponse, UserRow,
};
use crate::repositories;
use crate::services::{auth, departments};
use serde_json::json;
use sqlx::PgPool;

const MAX_BATCH_USER_IDS: usize = 100;
const MAX_EMAIL_LENGTH: usize = 255;

pub async fn list(
    pool: &PgPool,
    actor: &ActorContext,
    query: &PageQuery,
) -> Result<PageUser, ApiError> {
    let requested_page = query.page.unwrap_or(1).max(1);
    let page_size = query.page_size.unwrap_or(20).clamp(1, 100);
    let keyword = normalized_keyword(query.keyword.as_deref());
    let status = normalized_select_filter(query.status.as_deref());
    if status
        .as_deref()
        .is_some_and(|value| !matches!(value, "active" | "inactive" | "suspended"))
    {
        return Err(ApiError::validation(
            "status 必须是 active、inactive 或 suspended",
        ));
    }
    let role = normalized_select_filter(query.role.as_deref());
    let sort = user_sort(query.sort_by.as_deref(), query.sort_direction.as_deref())?;
    let mut params = repositories::users::UserListParams {
        keyword,
        status,
        role,
        mfa_enabled: query.mfa_enabled,
        sort,
        page: requested_page,
        page_size,
    };
    let (total, role_options) = tokio::try_join!(
        repositories::users::count(pool, actor, &params),
        repositories::users::list_role_options(pool, actor),
    )
    .map_err(db_error)?;
    let last_page = ((total + page_size - 1) / page_size).max(1);
    let page = requested_page.min(last_page);
    params.page = page;
    let rows = repositories::users::list(pool, actor, &params)
        .await
        .map_err(db_error)?;
    let items = rows.into_iter().map(user_with_roles_response).collect();
    Ok(PageUser {
        items,
        total,
        page,
        page_size,
        role_options,
    })
}

fn normalized_keyword(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn normalized_select_filter(value: Option<&str>) -> Option<String> {
    normalized_keyword(value).filter(|value| value != "all")
}

fn user_sort(
    sort_by: Option<&str>,
    sort_direction: Option<&str>,
) -> Result<repositories::users::UserSort, ApiError> {
    let descending = parse_sort_direction(sort_direction.unwrap_or("desc"))?;
    let field_index = parse_sort_field(sort_by.unwrap_or("createdAt"))?;
    Ok(resolve_user_sort(field_index, descending))
}

fn parse_sort_direction(direction: &str) -> Result<bool, ApiError> {
    match direction {
        "asc" => Ok(false),
        "desc" => Ok(true),
        _ => Err(ApiError::validation("sortDirection 必须是 asc 或 desc")),
    }
}

fn parse_sort_field(field: &str) -> Result<usize, ApiError> {
    const FIELDS: [&str; 6] = [
        "username",
        "displayName",
        "email",
        "status",
        "lastLoginAt",
        "createdAt",
    ];
    FIELDS
        .iter()
        .position(|&candidate| candidate == field)
        .ok_or_else(invalid_sort_field)
}

fn invalid_sort_field() -> ApiError {
    ApiError::validation("sortBy 不是允许的用户排序字段")
}

fn resolve_user_sort(field_index: usize, descending: bool) -> repositories::users::UserSort {
    use repositories::users::UserSort;

    const SORTS: [[UserSort; 2]; 6] = [
        [UserSort::UsernameAsc, UserSort::UsernameDesc],
        [UserSort::DisplayNameAsc, UserSort::DisplayNameDesc],
        [UserSort::EmailAsc, UserSort::EmailDesc],
        [UserSort::StatusAsc, UserSort::StatusDesc],
        [UserSort::LastLoginAtAsc, UserSort::LastLoginAtDesc],
        [UserSort::CreatedAtAsc, UserSort::CreatedAtDesc],
    ];
    SORTS[field_index][usize::from(descending)]
}

pub(crate) async fn load_user_response(
    pool: &PgPool,
    row: UserRow,
) -> Result<UserResponse, ApiError> {
    let (roles, mfa) = tokio::try_join!(
        repositories::users::role_names_by_user(pool, row.id),
        repositories::users::mfa_flags_by_user(pool, row.id),
    )
    .map_err(db_error)?;
    Ok(user_response(
        row,
        roles,
        mfa.totp_enabled,
        mfa.passkey_enabled,
    ))
}

pub async fn get(pool: &PgPool, actor: &ActorContext, id: i64) -> Result<UserResponse, ApiError> {
    let row = repositories::users::find_by_id_for_actor(pool, actor, id)
        .await
        .map_err(db_error)?
        .ok_or_else(user_not_found)?;
    load_user_response(pool, row).await
}

fn user_not_found() -> ApiError {
    ApiError::not_found("用户不存在")
}

pub async fn create(
    pool: &PgPool,
    actor: &ActorContext,
    req: &CreateUserRequest,
    can_grant_super_admin: bool,
    can_assign_department: bool,
) -> Result<UserResponse, ApiError> {
    let new_user = prepare_new_user(
        pool,
        actor,
        req,
        can_grant_super_admin,
        can_assign_department,
    )
    .await?;
    let row = persist_new_user(
        pool,
        Some(actor.user_id),
        &new_user,
        req.role_ids.as_deref(),
    )
    .await?;
    load_user_response(pool, row).await
}

async fn prepare_new_user(
    pool: &PgPool,
    actor: &ActorContext,
    req: &CreateUserRequest,
    can_grant_super_admin: bool,
    can_assign_department: bool,
) -> Result<repositories::users::NewUser, ApiError> {
    let (username, display_name, email, status) = validate_create_inputs(actor, req)?;
    if let Some(role_ids) = &req.role_ids {
        validate_role_grant_scope(
            pool,
            Some(actor.user_id),
            Some(actor.data_scope),
            role_ids,
            can_grant_super_admin,
        )
        .await?;
    }
    let department_id =
        resolve_create_department(pool, actor, req.department_id, can_assign_department).await?;
    let password_hash = auth::hash_password_async(&req.password).await?;
    Ok(repositories::users::NewUser {
        username,
        password_hash,
        display_name,
        email,
        status,
        organization_id: actor.organization_id,
        department_id,
    })
}

fn validate_create_inputs(
    actor: &ActorContext,
    req: &CreateUserRequest,
) -> Result<(String, String, Option<String>, String), ApiError> {
    if !actor.can_create_peer() {
        return Err(ApiError::forbidden("当前数据范围不允许创建其他用户"));
    }
    let username = validate_username(&req.username)?;
    auth::validate_password(&req.password)?;
    let display_name = validate_display_name(&req.display_name)?;
    let email = validate_optional_email(req.email.as_deref())?;
    let status = validate_user_status(req.status.as_deref().unwrap_or("active"))?;
    Ok((username, display_name, email, status))
}

fn validate_username(value: &str) -> Result<String, ApiError> {
    let username = value.trim();
    if !(3..=64).contains(&username.len()) {
        return Err(ApiError::validation("用户名长度需在 3-64 个字符之间"));
    }
    if !username
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(ApiError::validation(
            "用户名仅允许字母、数字、下划线或连字符",
        ));
    }
    Ok(username.to_string())
}

fn validate_display_name(value: &str) -> Result<String, ApiError> {
    let display_name = value.trim();
    if display_name.is_empty() || display_name.chars().count() > 128 {
        return Err(ApiError::validation("显示名称长度需在 1-128 个字符之间"));
    }
    Ok(display_name.to_string())
}

fn validate_optional_email(value: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(trimmed) = value
        .map(str::trim)
        .filter(|candidate| !candidate.is_empty())
    else {
        return Ok(None);
    };
    if trimmed.chars().count() > MAX_EMAIL_LENGTH {
        return Err(ApiError::validation("邮箱长度不能超过 255 个字符"));
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_user_status(status: &str) -> Result<String, ApiError> {
    if !["active", "inactive", "suspended"].contains(&status) {
        return Err(ApiError::validation("状态只能为启用、停用或已暂停"));
    }
    Ok(status.to_string())
}

async fn resolve_create_department(
    pool: &PgPool,
    actor: &ActorContext,
    requested: Option<i64>,
    can_assign_department: bool,
) -> Result<Option<i64>, ApiError> {
    let Some(department_id) = requested else {
        return Ok(actor.department_id);
    };
    if !can_assign_department {
        return Err(ApiError::forbidden("缺少查看部门目录的权限"));
    }
    departments::validate_assignment(pool, actor, department_id).await?;
    Ok(Some(department_id))
}

async fn persist_new_user(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    user: &repositories::users::NewUser,
    role_ids: Option<&[i64]>,
) -> Result<crate::models::UserRow, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let row = repositories::users::create(&mut transaction, user)
        .await
        .map_err(db_error)?;
    assign_and_audit_new_user(&mut transaction, actor_user_id, &row, user, role_ids).await?;
    transaction.commit().await.map_err(db_error)?;
    Ok(row)
}

async fn assign_and_audit_new_user(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    row: &crate::models::UserRow,
    user: &repositories::users::NewUser,
    role_ids: Option<&[i64]>,
) -> Result<(), ApiError> {
    if let Some(role_ids) = role_ids {
        repositories::users::assign_roles(&mut *transaction, row.id, role_ids)
            .await
            .map_err(db_error)?;
    }
    repositories::audit_logs::record(
        &mut *transaction,
        actor_user_id,
        "user.create",
        "user",
        Some(row.id),
        json!({
            "username": user.username,
            "status": &user.status,
            "departmentId": user.department_id,
            "roleIds": role_ids.unwrap_or_default(),
        }),
    )
    .await
    .map_err(db_error)
}

struct PreparedUserUpdate {
    display_name: Option<String>,
    email_is_set: bool,
    email: Option<String>,
    status: Option<String>,
    department_id: Option<i64>,
    password_hash: Option<String>,
    status_revokes_sessions: bool,
}

pub async fn update(
    pool: &PgPool,
    id: i64,
    actor: Option<&ActorContext>,
    req: &UpdateUserRequest,
    can_grant_super_admin: bool,
    can_assign_department: bool,
) -> Result<UserResponse, ApiError> {
    ensure_actor_can_access(pool, actor, id).await?;
    if actor.is_some_and(|context| context.user_id != id) {
        ensure_actor_dominates_target(pool, actor, id, can_grant_super_admin).await?;
    }
    let prepared = prepare_user_update(
        pool,
        id,
        actor,
        req,
        can_grant_super_admin,
        can_assign_department,
    )
    .await?;
    let actor_user_id = actor.map(|context| context.user_id);
    let row = persist_user_update(pool, id, actor_user_id, req, prepared).await?;
    load_user_response(pool, row).await
}

async fn prepare_user_update(
    pool: &PgPool,
    id: i64,
    actor: Option<&ActorContext>,
    req: &UpdateUserRequest,
    can_grant_super_admin: bool,
    can_assign_department: bool,
) -> Result<PreparedUserUpdate, ApiError> {
    let department_id =
        resolve_update_department(pool, actor, id, req.department_id, can_assign_department)
            .await?;
    let display_name = req
        .display_name
        .as_deref()
        .map(validate_display_name)
        .transpose()?;
    validate_update_status(
        pool,
        actor,
        id,
        req.status.as_deref(),
        can_grant_super_admin,
    )
    .await?;
    let password_hash = prepare_password_hash(req.password.as_deref()).await?;
    let (email_is_set, email) = normalize_email_patch(&req.email)?;
    let status_revokes_sessions = req.status.as_deref().is_some_and(|s| s != "active");
    Ok(PreparedUserUpdate {
        display_name,
        email_is_set,
        email,
        status: req.status.clone(),
        department_id,
        password_hash,
        status_revokes_sessions,
    })
}

async fn resolve_update_department(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    id: i64,
    requested: Option<i64>,
    can_assign_department: bool,
) -> Result<Option<i64>, ApiError> {
    let (Some(actor), Some(department_id)) = (actor, requested) else {
        return Ok(requested);
    };
    if !can_assign_department {
        return Err(ApiError::forbidden("缺少查看部门目录的权限"));
    }
    if actor.user_id == id && actor.department_id != Some(department_id) {
        return Err(ApiError::forbidden("不能调整当前登录账号所属部门"));
    }
    departments::validate_assignment(pool, actor, department_id).await?;
    Ok(Some(department_id))
}

async fn validate_update_status(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    id: i64,
    status: Option<&str>,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let Some(status) = status else {
        return Ok(());
    };
    validate_user_status(status)?;
    if status != "active" && actor.is_some_and(|context| context.user_id == id) {
        return Err(ApiError::forbidden("不能停用当前登录账号"));
    }
    if status == "active" {
        validate_reactivation_roles(pool, actor, id, can_grant_super_admin).await?;
    }
    Ok(())
}

async fn validate_reactivation_roles(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    id: i64,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let role_ids = repositories::users::role_ids_by_user(pool, id)
        .await
        .map_err(db_error)?;
    validate_role_grant_scope(
        pool,
        actor.map(|context| context.user_id),
        actor.map(|context| context.data_scope),
        &role_ids,
        can_grant_super_admin,
    )
    .await
}

async fn prepare_password_hash(password: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(password) = password else {
        return Ok(None);
    };
    auth::validate_password(password)?;
    Ok(Some(auth::hash_password_async(password).await?))
}

fn normalize_email_patch(
    patch: &crate::models::NullablePatch<String>,
) -> Result<(bool, Option<String>), ApiError> {
    let (email_is_set, email) = nullable_patch(patch);
    let email = validate_optional_email(email.as_deref())?;
    Ok((email_is_set, email))
}

async fn persist_user_update(
    pool: &PgPool,
    id: i64,
    actor_user_id: Option<i64>,
    req: &UpdateUserRequest,
    prepared: PreparedUserUpdate,
) -> Result<crate::models::UserRow, ApiError> {
    let password_reset = prepared.password_hash.is_some();
    let status_revokes_sessions = prepared.status_revokes_sessions;
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let row = apply_user_profile_and_password(&mut transaction, id, prepared).await?;
    revoke_sessions_after_user_update(
        &mut transaction,
        actor_user_id,
        id,
        password_reset,
        status_revokes_sessions,
    )
    .await?;
    record_user_update_audit(&mut transaction, actor_user_id, id, req).await?;
    transaction.commit().await.map_err(db_error)?;
    Ok(row)
}

async fn apply_user_profile_and_password(
    transaction: &mut sqlx::PgConnection,
    id: i64,
    prepared: PreparedUserUpdate,
) -> Result<crate::models::UserRow, ApiError> {
    if prepared.status_revokes_sessions {
        protect_last_super_admin(&mut *transaction, id).await?;
    }
    if let Some(hash) = &prepared.password_hash {
        repositories::users::update_password(&mut *transaction, id, hash)
            .await
            .map_err(db_error)?
            .ok_or_else(user_not_found)?;
    }
    repositories::users::update_profile(
        &mut *transaction,
        id,
        prepared.display_name,
        prepared.email_is_set,
        prepared.email,
        prepared.status,
        prepared.department_id,
    )
    .await
    .map_err(db_error)?
    .ok_or_else(user_not_found)
}

async fn revoke_sessions_after_user_update(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    id: i64,
    password_reset: bool,
    status_revokes_sessions: bool,
) -> Result<(), ApiError> {
    if !password_reset && !status_revokes_sessions {
        return Ok(());
    }
    repositories::mfa::consume_login_challenges_for_user(&mut *transaction, id)
        .await
        .map_err(db_error)?;
    let revoked_sessions = repositories::auth_sessions::revoke_all_for_user(&mut *transaction, id)
        .await
        .map_err(db_error)?;
    let reason = if password_reset {
        "admin_password_reset"
    } else {
        "account_status_changed"
    };
    auth::record_session_revocation(
        &mut *transaction,
        actor_user_id,
        id,
        reason,
        revoked_sessions,
    )
    .await
}

async fn record_user_update_audit(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    id: i64,
    req: &UpdateUserRequest,
) -> Result<(), ApiError> {
    repositories::audit_logs::record(
        transaction,
        actor_user_id,
        "user.update",
        "user",
        Some(id),
        json!({
            "displayNameChanged": req.display_name.is_some(),
            "emailChanged": !matches!(req.email, crate::models::NullablePatch::Missing),
            "status": req.status,
            "departmentId": req.department_id,
            "passwordReset": req.password.is_some(),
        }),
    )
    .await
    .map_err(db_error)
}

pub async fn delete(pool: &PgPool, id: i64, actor: Option<&ActorContext>) -> Result<(), ApiError> {
    ensure_actor_can_access(pool, actor, id).await?;
    let actor_user_id = actor.map(|context| context.user_id);
    if actor_user_id == Some(id) {
        return Err(ApiError::forbidden("不能删除当前登录账号"));
    }
    let can_grant_super_admin =
        actor.is_some_and(|context| context.has_permission("user:super_admin:grant"));
    ensure_actor_dominates_target(pool, actor, id, can_grant_super_admin).await?;
    let mut transaction = pool.begin().await.map_err(db_error)?;
    delete_user_in_tx(&mut transaction, actor_user_id, id).await?;
    transaction.commit().await.map_err(db_error)
}

pub async fn delete_many(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    req: &BatchUserIdsRequest,
) -> Result<(), ApiError> {
    let actor = actor.ok_or_else(missing_authenticated_actor)?;
    validate_batch_user_ids(&req.user_ids, actor.user_id)?;
    let can_grant_super_admin = actor.has_permission("user:super_admin:grant");
    ensure_actor_can_mutate_all(pool, actor, &req.user_ids, can_grant_super_admin).await?;
    let mut transaction = pool.begin().await.map_err(db_error)?;
    for &user_id in &req.user_ids {
        delete_user_in_tx(&mut transaction, Some(actor.user_id), user_id).await?;
    }
    transaction.commit().await.map_err(db_error)
}

fn missing_authenticated_actor() -> ApiError {
    ApiError::forbidden("需要认证用户")
}

async fn ensure_actor_can_mutate_all(
    pool: &PgPool,
    actor: &ActorContext,
    user_ids: &[i64],
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    for &user_id in user_ids {
        ensure_actor_can_access(pool, Some(actor), user_id).await?;
        ensure_actor_dominates_target(pool, Some(actor), user_id, can_grant_super_admin).await?;
    }
    Ok(())
}

async fn delete_user_in_tx(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    user_id: i64,
) -> Result<(), ApiError> {
    protect_last_super_admin(&mut *transaction, user_id).await?;
    let previous_role_ids = repositories::users::role_ids_by_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    soft_delete_and_revoke_sessions(&mut *transaction, actor_user_id, user_id).await?;
    repositories::audit_logs::record(
        &mut *transaction,
        actor_user_id,
        "user.delete",
        "user",
        Some(user_id),
        json!({ "previousRoleIds": previous_role_ids }),
    )
    .await
    .map_err(db_error)
}

async fn soft_delete_and_revoke_sessions(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    user_id: i64,
) -> Result<(), ApiError> {
    let deleted = repositories::users::soft_delete(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    if !deleted {
        return Err(user_not_found());
    }
    repositories::mfa::consume_login_challenges_for_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    let revoked_sessions =
        repositories::auth_sessions::revoke_all_for_user(&mut *transaction, user_id)
            .await
            .map_err(db_error)?;
    auth::record_session_revocation(
        &mut *transaction,
        actor_user_id,
        user_id,
        "account_deleted",
        revoked_sessions,
    )
    .await
}

pub async fn assign_roles(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    user_id: i64,
    req: &AssignRolesRequest,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let actor_user_id = actor.map(|context| context.user_id);
    if actor_user_id == Some(user_id) {
        return Err(ApiError::forbidden("不能修改当前登录账号的角色"));
    }
    ensure_actor_can_access(pool, actor, user_id).await?;
    ensure_actor_dominates_target(pool, actor, user_id, can_grant_super_admin).await?;
    validate_role_grant_scope(
        pool,
        actor_user_id,
        actor.map(|context| context.data_scope),
        &req.role_ids,
        can_grant_super_admin,
    )
    .await?;
    let super_admin_role_id = repositories::roles::id_by_code(pool, "super_admin")
        .await
        .map_err(db_error)?;
    let mut transaction = pool.begin().await.map_err(db_error)?;
    assign_roles_in_tx(
        &mut transaction,
        actor_user_id,
        user_id,
        &req.role_ids,
        super_admin_role_id,
    )
    .await?;
    transaction.commit().await.map_err(db_error)
}

pub async fn assign_roles_many(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    req: &BatchAssignRolesRequest,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let actor = actor.ok_or_else(missing_authenticated_actor)?;
    validate_batch_user_ids(&req.user_ids, actor.user_id)?;
    validate_role_grant_scope(
        pool,
        Some(actor.user_id),
        Some(actor.data_scope),
        &req.role_ids,
        can_grant_super_admin,
    )
    .await?;
    ensure_actor_can_mutate_all(pool, actor, &req.user_ids, can_grant_super_admin).await?;
    let super_admin_role_id = repositories::roles::id_by_code(pool, "super_admin")
        .await
        .map_err(db_error)?;
    persist_batch_role_assignments(pool, actor.user_id, req, super_admin_role_id).await
}

async fn persist_batch_role_assignments(
    pool: &PgPool,
    actor_user_id: i64,
    req: &BatchAssignRolesRequest,
    super_admin_role_id: Option<i64>,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    for &user_id in &req.user_ids {
        assign_roles_in_tx(
            &mut transaction,
            Some(actor_user_id),
            user_id,
            &req.role_ids,
            super_admin_role_id,
        )
        .await?;
    }
    transaction.commit().await.map_err(db_error)
}

async fn assign_roles_in_tx(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    user_id: i64,
    role_ids: &[i64],
    super_admin_role_id: Option<i64>,
) -> Result<(), ApiError> {
    let previous_role_ids = repositories::users::role_ids_by_user(&mut *transaction, user_id)
        .await
        .map_err(db_error)?;
    if !super_admin_role_id.is_some_and(|id| role_ids.contains(&id)) {
        protect_last_super_admin(&mut *transaction, user_id).await?;
    }
    repositories::users::assign_roles(&mut *transaction, user_id, role_ids)
        .await
        .map_err(db_error)?;
    record_mfa_policy_change_if_needed(
        &mut *transaction,
        actor_user_id,
        user_id,
        super_admin_role_id,
        &previous_role_ids,
        role_ids,
    )
    .await?;
    repositories::audit_logs::record(
        &mut *transaction,
        actor_user_id,
        "user.roles.update",
        "user",
        Some(user_id),
        json!({
            "previousRoleIds": previous_role_ids,
            "roleIds": role_ids,
        }),
    )
    .await
    .map_err(db_error)
}

async fn record_mfa_policy_change_if_needed(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    user_id: i64,
    super_admin_role_id: Option<i64>,
    previous_role_ids: &[i64],
    role_ids: &[i64],
) -> Result<(), ApiError> {
    let Some(super_admin_role_id) = super_admin_role_id else {
        return Ok(());
    };
    let was_required = previous_role_ids.contains(&super_admin_role_id);
    let is_required = role_ids.contains(&super_admin_role_id);
    if was_required == is_required {
        return Ok(());
    }
    repositories::audit_logs::record(
        transaction,
        actor_user_id,
        "auth.mfa.policy.changed",
        "user",
        Some(user_id),
        json!({"required": is_required}),
    )
    .await
    .map_err(db_error)
}

async fn ensure_actor_can_access(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    user_id: i64,
) -> Result<(), ApiError> {
    let row = match actor {
        Some(actor) => repositories::users::find_by_id_for_actor(pool, actor, user_id).await,
        None => repositories::users::find_by_id(pool, user_id).await,
    }
    .map_err(db_error)?;
    row.ok_or_else(user_not_found)?;
    Ok(())
}

async fn ensure_actor_dominates_target(
    pool: &PgPool,
    actor: Option<&ActorContext>,
    target_user_id: i64,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let Some(actor) = actor else {
        return Ok(());
    };
    let target = repositories::users::authority_snapshot(pool, target_user_id)
        .await
        .map_err(db_error)?
        .ok_or_else(user_not_found)?;
    check_actor_dominance(actor, &target, can_grant_super_admin)
}

fn check_actor_dominance(
    actor: &ActorContext,
    target: &repositories::users::UserAuthorityRow,
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    if target.is_super_admin && !can_grant_super_admin {
        return Err(ApiError::forbidden("不能操作超级管理员账号"));
    }
    let target_scope = DataScope::from_database(&target.data_scope)
        .ok_or_else(|| ApiError::internal("目标账号包含无效的数据范围"))?;
    if !actor.data_scope.can_grant(target_scope) {
        return Err(ApiError::forbidden("不能操作数据范围高于自身的账号"));
    }
    if target
        .permission_codes
        .iter()
        .any(|permission| !actor.has_permission(permission))
    {
        return Err(ApiError::forbidden("不能操作拥有超出自身权限的账号"));
    }
    Ok(())
}

fn validate_batch_user_ids(user_ids: &[i64], actor_user_id: i64) -> Result<(), ApiError> {
    if user_ids.is_empty() {
        return Err(ApiError::validation("至少需要选择一个用户"));
    }
    if user_ids.len() > MAX_BATCH_USER_IDS {
        return Err(ApiError::validation("单次批量操作最多支持 100 个用户"));
    }
    let unique_ids = user_ids
        .iter()
        .copied()
        .collect::<std::collections::BTreeSet<_>>();
    if unique_ids.len() != user_ids.len() {
        return Err(ApiError::validation("用户列表不能包含重复项"));
    }
    if unique_ids.contains(&actor_user_id) {
        return Err(ApiError::forbidden("不能批量操作当前登录账号"));
    }
    Ok(())
}

async fn validate_role_grant_scope(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: Option<DataScope>,
    role_ids: &[i64],
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    validate_active_unique_roles(pool, role_ids).await?;
    validate_super_admin_grant(pool, role_ids, can_grant_super_admin).await?;
    validate_actor_data_scope_subset(pool, actor_data_scope, role_ids).await?;
    validate_actor_permission_subset(pool, actor_user_id, role_ids).await
}

async fn validate_actor_data_scope_subset(
    pool: &PgPool,
    actor_data_scope: Option<DataScope>,
    role_ids: &[i64],
) -> Result<(), ApiError> {
    let Some(actor_data_scope) = actor_data_scope else {
        return Ok(());
    };
    let scopes = repositories::roles::active_data_scopes_by_ids(pool, role_ids)
        .await
        .map_err(db_error)?;
    for scope in scopes {
        let role_scope = DataScope::from_database(&scope)
            .ok_or_else(|| ApiError::internal("角色包含无效的数据范围"))?;
        if !actor_data_scope.can_grant(role_scope) {
            return Err(ApiError::forbidden("不能分配数据范围超出自身权限的角色"));
        }
    }
    Ok(())
}

async fn validate_active_unique_roles(pool: &PgPool, role_ids: &[i64]) -> Result<(), ApiError> {
    let unique_role_ids = role_ids
        .iter()
        .copied()
        .collect::<std::collections::BTreeSet<_>>();
    if unique_role_ids.len() != role_ids.len() {
        return Err(ApiError::validation("角色列表不能包含重复项"));
    }
    let active_role_ids = repositories::roles::active_ids_by_ids(pool, role_ids)
        .await
        .map_err(db_error)?;
    if active_role_ids.len() != unique_role_ids.len() {
        return Err(ApiError::validation("角色列表中包含不存在或已停用的角色"));
    }
    Ok(())
}

async fn validate_super_admin_grant(
    pool: &PgPool,
    role_ids: &[i64],
    can_grant_super_admin: bool,
) -> Result<(), ApiError> {
    let super_admin_role_id = repositories::roles::id_by_code(pool, "super_admin")
        .await
        .map_err(db_error)?;
    if !can_grant_super_admin && super_admin_role_id.is_some_and(|id| role_ids.contains(&id)) {
        return Err(ApiError::forbidden("缺少授予超级管理员角色的权限"));
    }
    Ok(())
}

async fn validate_actor_permission_subset(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    role_ids: &[i64],
) -> Result<(), ApiError> {
    let Some(actor_user_id) = actor_user_id else {
        return Ok(());
    };
    let actor_permissions =
        repositories::permissions::permission_codes_by_user(pool, actor_user_id)
            .await
            .map_err(db_error)?
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>();
    let requested_permissions = repositories::permissions::codes_by_role_ids(pool, role_ids)
        .await
        .map_err(db_error)?;
    if requested_permissions
        .iter()
        .any(|permission| !actor_permissions.contains(permission))
    {
        return Err(ApiError::forbidden(
            "不能分配包含操作者自身未拥有权限的角色",
        ));
    }
    Ok(())
}

async fn protect_last_super_admin(
    connection: &mut sqlx::PgConnection,
    user_id: i64,
) -> Result<(), ApiError> {
    let (is_active_super_admin, active_count) =
        repositories::users::super_admin_guard_state(connection, user_id)
            .await
            .map_err(db_error)?;
    if !is_active_super_admin {
        return Ok(());
    }
    if active_count <= 1 {
        return Err(ApiError::forbidden(
            "不能停用、删除或移除最后一个处于启用状态的超级管理员",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_all_user_sort_fields_and_rejects_invalid_values() {
        for field in [
            "username",
            "displayName",
            "email",
            "status",
            "lastLoginAt",
            "createdAt",
        ] {
            for dir in ["asc", "desc"] {
                let sort = user_sort(Some(field), Some(dir)).expect("valid user sort");
                assert!(!sort.order_by_sql().is_empty());
            }
        }
        assert!(user_sort(None, None).is_ok());
        assert!(user_sort(Some("unknown"), Some("asc")).is_err());
        assert!(user_sort(Some("username"), Some("sideways")).is_err());
    }

    #[test]
    fn validates_batch_user_ids_and_profile_fields() {
        assert!(validate_batch_user_ids(&[], 1).is_err());
        assert!(validate_batch_user_ids(&[2, 2], 1).is_err());
        assert!(validate_batch_user_ids(&[1, 2], 1).is_err());
        let too_many: Vec<i64> = (2..=102).collect();
        assert!(validate_batch_user_ids(&too_many, 1).is_err());
        assert!(validate_batch_user_ids(&[2, 3], 1).is_ok());

        assert!(validate_username("ab").is_err());
        assert!(validate_username("bad!name").is_err());
        assert_eq!(validate_username(" alice_1 ").expect("username"), "alice_1");
        assert!(validate_display_name("   ").is_err());
        assert!(validate_display_name(&"a".repeat(129)).is_err());
        assert_eq!(
            validate_optional_email(Some("   ")).expect("blank email"),
            None
        );
        assert_eq!(
            validate_optional_email(Some(" alice@example.com ")).expect("trimmed email"),
            Some("alice@example.com".to_string())
        );
        assert!(validate_optional_email(Some(&format!("{}@e.co", "a".repeat(252)))).is_err());
        assert!(validate_user_status("deleted").is_err());
        assert_eq!(validate_user_status("active").expect("status"), "active");
    }

    #[test]
    fn preserves_literal_all_keyword_while_clearing_select_all_filter() {
        assert_eq!(normalized_keyword(None), None);
        assert_eq!(normalized_keyword(Some("   ")), None);
        assert_eq!(normalized_keyword(Some(" all ")), Some("all".to_string()));
        assert_eq!(normalized_keyword(Some("ALL")), Some("ALL".to_string()));

        assert_eq!(normalized_select_filter(None), None);
        assert_eq!(normalized_select_filter(Some("   ")), None);
        assert_eq!(normalized_select_filter(Some("all")), None);
        assert_eq!(normalized_select_filter(Some(" all ")), None);
        assert_eq!(
            normalized_select_filter(Some(" active ")),
            Some("active".to_string())
        );
    }

    #[test]
    fn actor_dominance_enforces_super_admin_scope_and_permission_subset() {
        let actor = ActorContext {
            user_id: 1,
            session_id: 1,
            organization_id: 1,
            department_id: Some(1),
            data_scope: DataScope::Department,
            permission_codes: ["user:directory:write".to_string()].into_iter().collect(),
        };
        let super_admin_target = repositories::users::UserAuthorityRow {
            is_super_admin: true,
            data_scope: "self".to_string(),
            permission_codes: Vec::new(),
        };
        assert!(check_actor_dominance(&actor, &super_admin_target, false).is_err());
        assert!(check_actor_dominance(&actor, &super_admin_target, true).is_ok());

        let higher_scope_target = repositories::users::UserAuthorityRow {
            is_super_admin: false,
            data_scope: "organization".to_string(),
            permission_codes: Vec::new(),
        };
        assert!(check_actor_dominance(&actor, &higher_scope_target, false).is_err());

        let higher_perm_target = repositories::users::UserAuthorityRow {
            is_super_admin: false,
            data_scope: "department".to_string(),
            permission_codes: vec!["role:directory:write".to_string()],
        };
        assert!(check_actor_dominance(&actor, &higher_perm_target, false).is_err());

        let subordinate_target = repositories::users::UserAuthorityRow {
            is_super_admin: false,
            data_scope: "self".to_string(),
            permission_codes: vec!["user:directory:write".to_string()],
        };
        assert!(check_actor_dominance(&actor, &subordinate_target, false).is_ok());
    }
}
