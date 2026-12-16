//! 角色服务：参数校验 + 业务规则（无 SQL）

use crate::access::DataScope;
use crate::error::{db_error, ApiError};
use crate::models::{
    CreateRoleRequest, NullablePatch, RolePermissions, RoleResponse, RoleRow,
    RoleWithPermissionsRow, UpdateRolePermissionsRequest, UpdateRoleRequest,
};
use crate::repositories;
use serde_json::json;
use sqlx::{PgExecutor, PgPool};
use std::collections::BTreeSet;

const ROLE_COLORS: [&str; 5] = ["primary", "warning", "success", "danger", "neutral"];
const MAX_ROLE_NAME_LENGTH: usize = 128;
const MAX_ROLE_CATEGORY_LENGTH: usize = 64;
const MAX_ROLE_ICON_LENGTH: usize = 64;
const DATA_SCOPES: [&str; 5] = [
    "all",
    "organization",
    "department_and_children",
    "department",
    "self",
];

fn nullable_text_update(patch: &NullablePatch<String>) -> repositories::roles::NullableTextUpdate {
    match patch {
        NullablePatch::Missing => repositories::roles::NullableTextUpdate::Unchanged,
        NullablePatch::Null => repositories::roles::NullableTextUpdate::Set(None),
        NullablePatch::Value(value) => {
            repositories::roles::NullableTextUpdate::Set(Some(value.clone()))
        }
    }
}

async fn to_response(pool: &PgPool, row: RoleRow) -> Result<RoleResponse, ApiError> {
    let permission_group_ids = repositories::roles::permission_group_ids_by_role(pool, row.id)
        .await
        .map_err(db_error)?;
    Ok(RoleResponse {
        id: row.id,
        code: row.code,
        name: row.name,
        category: row.category,
        icon: row.icon,
        color: row.color,
        description: row.description,
        data_scope: row.data_scope,
        is_active: row.is_active,
        members: row.members,
        permission_group_ids,
    })
}

pub async fn list(pool: &PgPool) -> Result<Vec<RoleResponse>, ApiError> {
    let rows = repositories::roles::list_all(pool)
        .await
        .map_err(db_error)?;
    Ok(rows.into_iter().map(list_response).collect())
}

fn list_response(row: RoleWithPermissionsRow) -> RoleResponse {
    RoleResponse {
        id: row.id,
        code: row.code,
        name: row.name,
        category: row.category,
        icon: row.icon,
        color: row.color,
        description: row.description,
        data_scope: row.data_scope,
        is_active: row.is_active,
        members: row.members,
        permission_group_ids: row.permission_group_ids,
    }
}

fn role_not_found() -> ApiError {
    ApiError::not_found("角色不存在")
}

pub async fn get(pool: &PgPool, id: i64) -> Result<RoleResponse, ApiError> {
    let row = repositories::roles::find_by_id(pool, id)
        .await
        .map_err(db_error)?
        .ok_or_else(role_not_found)?;
    to_response(pool, row).await
}

pub async fn create(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    req: &CreateRoleRequest,
    can_assign_permissions: bool,
) -> Result<RoleResponse, ApiError> {
    let role = build_new_role(actor_data_scope, req)?;
    let id = persist_new_role(
        pool,
        actor_user_id,
        &role,
        req.permission_ids.as_deref(),
        can_assign_permissions,
    )
    .await?;
    get(pool, id).await
}

fn build_new_role(
    actor_data_scope: DataScope,
    req: &CreateRoleRequest,
) -> Result<repositories::roles::NewRole, ApiError> {
    let code = validate_role_code(&req.code)?;
    let name = validate_role_name(&req.name)?;
    let color = validate_role_color(req.color.as_deref().unwrap_or("neutral"))?;
    let category = validate_role_category(req.category.as_deref().unwrap_or("general"))?;
    let icon = req
        .icon
        .as_deref()
        .map(validate_role_icon)
        .transpose()?
        .flatten();
    let data_scope = validate_data_scope(req.data_scope.as_deref().unwrap_or("self"))?;
    validate_data_scope_grant(actor_data_scope, data_scope)?;
    Ok(repositories::roles::NewRole {
        code,
        name,
        category,
        icon,
        color: Some(color),
        description: req.description.clone(),
        data_scope: data_scope.as_str().to_string(),
    })
}

fn validate_role_code(value: &str) -> Result<String, ApiError> {
    let code = value.trim();
    let valid_code = (3..=64).contains(&code.len())
        && code.chars().next().is_some_and(|c| c.is_ascii_lowercase())
        && code
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    if !valid_code {
        return Err(ApiError::validation(
            "角色编码需为 3-64 位小写字母、数字或下划线，且以字母开头",
        ));
    }
    Ok(code.to_string())
}

fn validate_role_name(value: &str) -> Result<String, ApiError> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > MAX_ROLE_NAME_LENGTH {
        return Err(ApiError::validation("角色名称长度需在 1-128 个字符之间"));
    }
    Ok(name.to_string())
}

fn validate_role_icon(value: &str) -> Result<Option<String>, ApiError> {
    let icon = value.trim();
    if icon.is_empty() {
        return Ok(None);
    }
    if icon.chars().count() > MAX_ROLE_ICON_LENGTH {
        return Err(ApiError::validation("角色图标长度不能超过 64 个字符"));
    }
    Ok(Some(icon.to_string()))
}

fn validate_role_color(color: &str) -> Result<String, ApiError> {
    if !ROLE_COLORS.contains(&color) {
        return Err(ApiError::validation(
            "颜色只能是 primary、warning、success、danger 或 neutral",
        ));
    }
    Ok(color.to_string())
}

async fn persist_new_role(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    role: &repositories::roles::NewRole,
    permission_ids: Option<&[i64]>,
    can_assign_permissions: bool,
) -> Result<i64, ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let id = repositories::roles::create(&mut transaction, role)
        .await
        .map_err(db_error)?;
    if let Some(permission_ids) = permission_ids {
        assign_initial_permissions(
            &mut transaction,
            actor_user_id,
            id,
            permission_ids,
            can_assign_permissions,
        )
        .await?;
    }
    repositories::audit_logs::record(
        &mut transaction,
        actor_user_id,
        "role.create",
        "role",
        Some(id),
        json!({
            "code": role.code,
            "name": role.name,
            "dataScope": role.data_scope,
            "permissionIds": permission_ids.unwrap_or_default(),
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(id)
}

async fn assign_initial_permissions(
    transaction: &mut sqlx::PgConnection,
    actor_user_id: Option<i64>,
    role_id: i64,
    permission_ids: &[i64],
    can_assign_permissions: bool,
) -> Result<(), ApiError> {
    if !permission_ids.is_empty() && !can_assign_permissions {
        return Err(ApiError::forbidden("缺少分配角色权限的权限"));
    }
    let permission_codes =
        validate_permission_dependencies(&mut *transaction, permission_ids).await?;
    validate_permission_grant_scope(&mut *transaction, actor_user_id, &permission_codes).await?;
    repositories::roles::assign_permissions(transaction, role_id, permission_ids)
        .await
        .map_err(db_error)
}

pub async fn update(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    id: i64,
    req: &UpdateRoleRequest,
) -> Result<RoleResponse, ApiError> {
    let (name, category, icon) = validate_update_fields(req)?;
    validate_role_update_guards(pool, actor_user_id, actor_data_scope, id, req).await?;
    let role = repositories::roles::RoleUpdate {
        name,
        category,
        icon,
        color: req.color.clone(),
        description: nullable_text_update(&req.description),
        data_scope: req.data_scope.clone(),
        is_active: req.is_active,
    };
    persist_role_update(pool, actor_user_id, id, req, &role).await?;
    get(pool, id).await
}

fn validate_update_fields(
    req: &UpdateRoleRequest,
) -> Result<
    (
        Option<String>,
        Option<String>,
        repositories::roles::NullableTextUpdate,
    ),
    ApiError,
> {
    let name = req.name.as_deref().map(validate_role_name).transpose()?;
    let category = req
        .category
        .as_deref()
        .map(validate_role_category)
        .transpose()?;
    let icon = validate_icon_patch(&req.icon)?;
    if let Some(color) = req.color.as_deref() {
        validate_role_color(color)?;
    }
    Ok((name, category, icon))
}

fn validate_icon_patch(
    patch: &NullablePatch<String>,
) -> Result<repositories::roles::NullableTextUpdate, ApiError> {
    match patch {
        NullablePatch::Missing => Ok(repositories::roles::NullableTextUpdate::Unchanged),
        NullablePatch::Null => Ok(repositories::roles::NullableTextUpdate::Set(None)),
        NullablePatch::Value(value) => Ok(repositories::roles::NullableTextUpdate::Set(
            validate_role_icon(value)?,
        )),
    }
}

fn validate_role_category(value: &str) -> Result<String, ApiError> {
    let category = value.trim();
    if category.is_empty() || category.chars().count() > MAX_ROLE_CATEGORY_LENGTH {
        return Err(ApiError::validation("角色分类长度需在 1-64 个字符之间"));
    }
    Ok(category.to_string())
}

async fn validate_role_update_guards(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    id: i64,
    req: &UpdateRoleRequest,
) -> Result<(), ApiError> {
    let role = find_role_or_not_found(pool, id).await?;
    ensure_actor_can_manage_role(pool, actor_user_id, actor_data_scope, &role).await?;
    if req.is_active == Some(false) && role.code == "super_admin" {
        return Err(ApiError::forbidden("内置超级管理员角色不可停用"));
    }
    validate_role_scope_update(&role, actor_data_scope, req.data_scope.as_deref())
}

fn validate_role_scope_update(
    role: &RoleRow,
    actor_data_scope: DataScope,
    data_scope: Option<&str>,
) -> Result<(), ApiError> {
    let Some(data_scope) = data_scope else {
        return Ok(());
    };
    let requested_scope = validate_data_scope(data_scope)?;
    validate_data_scope_grant(actor_data_scope, requested_scope)?;
    if role.code == "super_admin" && data_scope != "all" {
        return Err(ApiError::forbidden(
            "内置超级管理员角色的数据范围必须为全部数据",
        ));
    }
    Ok(())
}

async fn ensure_actor_can_manage_role(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    role: &RoleRow,
) -> Result<(), ApiError> {
    let role_scope =
        DataScope::from_database(&role.data_scope).ok_or_else(invalid_data_scope_error)?;
    validate_data_scope_grant(actor_data_scope, role_scope)?;
    let existing_permissions = repositories::permissions::codes_by_role_ids(pool, &[role.id])
        .await
        .map_err(db_error)?
        .into_iter()
        .collect::<BTreeSet<_>>();
    validate_permission_grant_scope(pool, actor_user_id, &existing_permissions).await
}

async fn find_role_or_not_found(pool: &PgPool, id: i64) -> Result<RoleRow, ApiError> {
    repositories::roles::find_by_id(pool, id)
        .await
        .map_err(db_error)?
        .ok_or_else(role_not_found)
}

async fn persist_role_update(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    id: i64,
    req: &UpdateRoleRequest,
    role: &repositories::roles::RoleUpdate,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let updated = repositories::roles::update(&mut transaction, id, role)
        .await
        .map_err(db_error)?;
    if !updated {
        return Err(role_not_found());
    }
    repositories::audit_logs::record(
        &mut transaction,
        actor_user_id,
        "role.update",
        "role",
        Some(id),
        json!({
            "name": req.name,
            "category": req.category,
            "color": req.color,
            "dataScope": req.data_scope,
            "isActive": req.is_active,
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(())
}

fn validate_data_scope(data_scope: &str) -> Result<DataScope, ApiError> {
    if !DATA_SCOPES.contains(&data_scope) {
        return Err(ApiError::validation(
            "数据范围只能是全部、组织、部门及下级、部门或仅本人",
        ));
    }
    DataScope::from_database(data_scope).ok_or_else(invalid_data_scope_error)
}

fn invalid_data_scope_error() -> ApiError {
    ApiError::internal("无效的数据范围配置")
}

fn validate_data_scope_grant(
    actor_data_scope: DataScope,
    requested_scope: DataScope,
) -> Result<(), ApiError> {
    if actor_data_scope.can_grant(requested_scope) {
        Ok(())
    } else {
        Err(ApiError::forbidden("不能授予超出自身范围的数据权限"))
    }
}

pub async fn delete(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    id: i64,
) -> Result<(), ApiError> {
    let row = find_role_or_not_found(pool, id).await?;
    ensure_actor_can_manage_role(pool, actor_user_id, actor_data_scope, &row).await?;
    ensure_deletable_role(&row)?;
    persist_role_delete(pool, actor_user_id, id).await
}

fn ensure_deletable_role(row: &RoleRow) -> Result<(), ApiError> {
    if row.code == "super_admin" {
        return Err(ApiError::forbidden("内置超级管理员角色不可删除"));
    }
    if row.members > 0 {
        return Err(ApiError::conflict("角色仍有成员，请先迁移用户后再删除"));
    }
    Ok(())
}

async fn persist_role_delete(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    id: i64,
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let deleted = repositories::roles::delete_if_unassigned(&mut transaction, id)
        .await
        .map_err(db_error)?;
    if !deleted {
        return Err(ApiError::conflict("角色仍有成员，请先迁移用户后再删除"));
    }
    repositories::audit_logs::record(
        &mut transaction,
        actor_user_id,
        "role.delete",
        "role",
        Some(id),
        json!({}),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(())
}

pub async fn get_permissions(pool: &PgPool, id: i64) -> Result<RolePermissions, ApiError> {
    find_role_or_not_found(pool, id).await?;
    let permission_ids = repositories::roles::permission_ids_by_role(pool, id)
        .await
        .map_err(db_error)?;
    Ok(RolePermissions { permission_ids })
}

pub async fn assign_permissions(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    actor_data_scope: DataScope,
    id: i64,
    req: &UpdateRolePermissionsRequest,
) -> Result<(), ApiError> {
    let role = find_role_or_not_found(pool, id).await?;
    if role.code == "super_admin" {
        return Err(ApiError::forbidden("内置超级管理员角色的权限不可修改"));
    }
    ensure_actor_can_manage_role(pool, actor_user_id, actor_data_scope, &role).await?;
    let previous_permission_ids = repositories::roles::permission_ids_by_role(pool, id)
        .await
        .map_err(db_error)?;
    persist_role_permissions(
        pool,
        actor_user_id,
        id,
        &previous_permission_ids,
        &req.permission_ids,
    )
    .await
}

async fn persist_role_permissions(
    pool: &PgPool,
    actor_user_id: Option<i64>,
    id: i64,
    previous_permission_ids: &[i64],
    permission_ids: &[i64],
) -> Result<(), ApiError> {
    let mut transaction = pool.begin().await.map_err(db_error)?;
    let permission_codes =
        validate_permission_dependencies(&mut transaction, permission_ids).await?;
    validate_permission_grant_scope(&mut *transaction, actor_user_id, &permission_codes).await?;
    repositories::roles::assign_permissions(&mut transaction, id, permission_ids)
        .await
        .map_err(db_error)?;
    repositories::audit_logs::record(
        &mut transaction,
        actor_user_id,
        "role.permissions.update",
        "role",
        Some(id),
        json!({
            "previousPermissionIds": previous_permission_ids,
            "permissionIds": permission_ids,
        }),
    )
    .await
    .map_err(db_error)?;
    transaction.commit().await.map_err(db_error)?;
    Ok(())
}

async fn validate_permission_dependencies(
    connection: &mut sqlx::PgConnection,
    permission_ids: &[i64],
) -> Result<BTreeSet<String>, ApiError> {
    let unique_ids = permission_ids.iter().copied().collect::<BTreeSet<_>>();
    if unique_ids.len() != permission_ids.len() {
        return Err(ApiError::validation("权限列表不能包含重复项"));
    }
    let codes = repositories::permissions::codes_by_ids(connection, permission_ids)
        .await
        .map_err(db_error)?
        .into_iter()
        .collect::<BTreeSet<_>>();
    if codes.len() != unique_ids.len() {
        return Err(ApiError::validation("权限列表中包含不存在的权限"));
    }
    if codes.contains("role:permissions:write")
        && (!codes.contains("role:directory:read") || !codes.contains("permission:directory:read"))
    {
        return Err(ApiError::validation(
            "分配角色权限管理能力时，必须同时授予角色读取和权限目录读取权限",
        ));
    }
    if codes.contains("organization:department:write")
        && !codes.contains("organization:department:read")
    {
        return Err(ApiError::validation(
            "分配部门管理能力时，必须同时授予部门目录读取权限",
        ));
    }
    Ok(codes)
}

async fn validate_permission_grant_scope<'e>(
    executor: impl PgExecutor<'e>,
    actor_user_id: Option<i64>,
    requested_permissions: &BTreeSet<String>,
) -> Result<(), ApiError> {
    let Some(actor_user_id) = actor_user_id else {
        return Ok(());
    };
    let actor_permissions =
        repositories::permissions::permission_codes_by_user(executor, actor_user_id)
            .await
            .map_err(db_error)?
            .into_iter()
            .collect::<BTreeSet<_>>();
    if requested_permissions
        .iter()
        .any(|permission| !actor_permissions.contains(permission))
    {
        return Err(ApiError::forbidden("不能授予操作者自身未拥有的权限"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_role_fields_and_deletable_rules() {
        assert_eq!(
            validate_role_code(" ops_admin ").expect("code"),
            "ops_admin"
        );
        assert!(validate_role_code("1bad").is_err());
        assert!(validate_role_code("ab").is_err());
        assert_eq!(validate_role_name(" 运维 ").expect("name"), "运维");
        assert!(validate_role_name("   ").is_err());
        assert!(validate_role_name(&"a".repeat(129)).is_err());
        assert_eq!(validate_role_category(" custom ").expect("cat"), "custom");
        assert!(validate_role_category(" ").is_err());
        assert!(validate_role_category(&"a".repeat(65)).is_err());
        assert_eq!(validate_role_icon("  ").expect("empty icon"), None);
        assert_eq!(
            validate_role_icon(" shield ").expect("icon"),
            Some("shield".to_string())
        );
        assert!(validate_role_icon(&"a".repeat(65)).is_err());
        assert_eq!(validate_role_color("primary").expect("color"), "primary");
        assert!(validate_role_color("purple").is_err());
        assert!(validate_data_scope("department").is_ok());
        assert!(validate_data_scope("invalid").is_err());
        assert!(validate_data_scope_grant(DataScope::Organization, DataScope::All).is_err());

        let super_admin = RoleRow {
            id: 1,
            code: "super_admin".to_string(),
            name: "超管".to_string(),
            category: "system".to_string(),
            icon: None,
            color: "neutral".to_string(),
            description: None,
            data_scope: "all".to_string(),
            is_active: true,
            members: 0,
        };
        assert!(ensure_deletable_role(&super_admin).is_err());

        let busy_role = RoleRow {
            code: "custom_role".to_string(),
            members: 2,
            ..super_admin
        };
        assert!(ensure_deletable_role(&busy_role).is_err());

        let empty_role = RoleRow {
            members: 0,
            ..busy_role
        };
        assert!(ensure_deletable_role(&empty_role).is_ok());
    }
}
