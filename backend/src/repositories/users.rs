//! 用户 Repository：唯一的用户数据访问层（SQL 写操作只允许出现在这里）

use crate::access::ActorContext;
use crate::models::{UserRow, UserWithRolesRow};
use sqlx::{AssertSqlSafe, FromRow, PgConnection, PgExecutor, PgPool, Row};

#[derive(Debug, FromRow)]
pub struct UserAuthorityRow {
    pub is_super_admin: bool,
    pub data_scope: String,
    pub permission_codes: Vec<String>,
}

const USER_COLUMNS: &str =
    "id, username, password_hash, display_name, email, status, organization_id, department_id, token_version, last_login_at, created_at";

#[derive(Debug, Clone, Copy)]
#[repr(usize)]
pub enum UserSort {
    UsernameAsc,
    UsernameDesc,
    DisplayNameAsc,
    DisplayNameDesc,
    EmailAsc,
    EmailDesc,
    StatusAsc,
    StatusDesc,
    LastLoginAtAsc,
    LastLoginAtDesc,
    CreatedAtAsc,
    CreatedAtDesc,
}

impl UserSort {
    pub fn order_by_sql(self) -> &'static str {
        const CLAUSES: [&str; 12] = [
            "u.username ASC",
            "u.username DESC",
            "u.display_name ASC",
            "u.display_name DESC",
            "u.email ASC NULLS LAST",
            "u.email DESC NULLS LAST",
            "u.status ASC",
            "u.status DESC",
            "u.last_login_at ASC NULLS LAST",
            "u.last_login_at DESC NULLS LAST",
            "u.created_at ASC",
            "u.created_at DESC",
        ];
        CLAUSES[self as usize]
    }
}

#[derive(Debug, Clone)]
pub struct UserListParams {
    pub keyword: Option<String>,
    pub status: Option<String>,
    pub role: Option<String>,
    pub mfa_enabled: Option<bool>,
    pub sort: UserSort,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Clone, Copy, Default, FromRow)]
pub struct UserMfaFlags {
    pub totp_enabled: bool,
    pub passkey_enabled: bool,
}

pub(crate) struct NewUser {
    pub(crate) username: String,
    pub(crate) password_hash: String,
    pub(crate) display_name: String,
    pub(crate) email: Option<String>,
    pub(crate) status: String,
    pub(crate) organization_id: i64,
    pub(crate) department_id: Option<i64>,
}

pub async fn find_by_username(
    pool: &PgPool,
    username: &str,
) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "SELECT {USER_COLUMNS} FROM users WHERE username = $1 AND deleted_at IS NULL"
    )))
    .bind(username)
    .fetch_optional(pool)
    .await
}

pub async fn find_by_id<'e>(
    executor: impl PgExecutor<'e>,
    id: i64,
) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "SELECT {USER_COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL"
    )))
    .bind(id)
    .fetch_optional(executor)
    .await
}

pub async fn authority_snapshot(
    pool: &PgPool,
    user_id: i64,
) -> Result<Option<UserAuthorityRow>, sqlx::Error> {
    sqlx::query_as::<_, UserAuthorityRow>(
        "SELECT
            COALESCE(bool_or(r.code = 'super_admin'), FALSE) AS is_super_admin,
            CASE
                WHEN COALESCE(bool_or(r.code = 'super_admin' OR r.data_scope = 'all'), FALSE)
                    THEN 'all'
                WHEN COALESCE(bool_or(r.data_scope = 'organization'), FALSE)
                    THEN 'organization'
                WHEN COALESCE(bool_or(r.data_scope = 'department_and_children'), FALSE)
                    THEN 'department_and_children'
                WHEN COALESCE(bool_or(r.data_scope = 'department'), FALSE)
                    THEN 'department'
                ELSE 'self'
            END AS data_scope,
            COALESCE(
                array_agg(DISTINCT p.code ORDER BY p.code)
                    FILTER (WHERE p.code IS NOT NULL),
                ARRAY[]::text[]
            ) AS permission_codes
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p ON p.id = rp.permission_id
         WHERE u.id = $1 AND u.deleted_at IS NULL
         GROUP BY u.id",
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await
}

pub async fn find_by_id_for_actor(
    pool: &PgPool,
    actor: &ActorContext,
    id: i64,
) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         )
         SELECT {USER_COLUMNS}
         FROM users
         WHERE id = $1 AND deleted_at IS NULL
           AND (
               $5 = 'all'
               OR organization_id = $2 AND (
                   $5 = 'organization'
                   OR $5 = 'self' AND id = $3
                   OR $5 = 'department' AND department_id = $4
                   OR $5 = 'department_and_children'
                      AND department_id IN (SELECT id FROM visible_departments)
               )
           )"
    )))
    .bind(id)
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .bind(actor.data_scope.as_str())
    .fetch_optional(pool)
    .await
}

pub async fn list(
    pool: &PgPool,
    actor: &ActorContext,
    params: &UserListParams,
) -> Result<Vec<UserWithRolesRow>, sqlx::Error> {
    let like = params.keyword.as_ref().map(|k| format!("%{k}%"));
    let order_by = params.sort.order_by_sql();
    let query = format!(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         )
         SELECT u.id, u.username, u.display_name, u.email, u.status,
                u.department_id, u.last_login_at, u.created_at,
                COALESCE(
                    array_agg(DISTINCT r.name ORDER BY r.name) FILTER (WHERE r.id IS NOT NULL),
                    ARRAY[]::text[]
                ) AS roles,
                EXISTS (
                    SELECT 1 FROM user_mfa_settings ms
                    WHERE ms.user_id = u.id AND ms.totp_enabled_at IS NOT NULL
                ) AS totp_enabled,
                EXISTS (
                    SELECT 1 FROM user_passkeys pk
                    WHERE pk.user_id = u.id
                ) AS passkey_enabled
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         WHERE u.deleted_at IS NULL
           AND (
               $1 = 'all'
               OR u.organization_id = $2 AND (
                   $1 = 'organization'
                   OR $1 = 'self' AND u.id = $3
                   OR $1 = 'department' AND u.department_id = $4
                   OR $1 = 'department_and_children'
                      AND u.department_id IN (SELECT id FROM visible_departments)
               )
           )
           AND ($5::text IS NULL OR u.username ILIKE $5 OR u.display_name ILIKE $5 OR u.email ILIKE $5)
           AND ($6::text IS NULL OR u.status = $6)
           AND ($7::text IS NULL OR EXISTS (
               SELECT 1 FROM user_roles filter_ur
               JOIN roles filter_role ON filter_role.id = filter_ur.role_id
               WHERE filter_ur.user_id = u.id
                 AND filter_role.is_active = TRUE
                 AND filter_role.name = $7
           ))
           AND ($8::boolean IS NULL OR (
               EXISTS (
                   SELECT 1 FROM user_mfa_settings filter_ms
                   WHERE filter_ms.user_id = u.id AND filter_ms.totp_enabled_at IS NOT NULL
               ) OR EXISTS (
                   SELECT 1 FROM user_passkeys filter_pk
                   WHERE filter_pk.user_id = u.id
               )
           ) = $8)
         GROUP BY u.id
         ORDER BY {order_by}, u.id ASC
         LIMIT $9 OFFSET $10"
    );
    sqlx::query_as::<_, UserWithRolesRow>(AssertSqlSafe(query))
        .bind(actor.data_scope.as_str())
        .bind(actor.organization_id)
        .bind(actor.user_id)
        .bind(actor.department_id)
        .bind(like)
        .bind(&params.status)
        .bind(&params.role)
        .bind(params.mfa_enabled)
        .bind(params.page_size)
        .bind((params.page - 1).saturating_mul(params.page_size))
        .fetch_all(pool)
        .await
}

pub async fn count(
    pool: &PgPool,
    actor: &ActorContext,
    params: &UserListParams,
) -> Result<i64, sqlx::Error> {
    let like = params.keyword.as_ref().map(|k| format!("%{k}%"));
    let row = sqlx::query(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         )
         SELECT count(*) FROM users
         WHERE deleted_at IS NULL
           AND (
               $1 = 'all'
               OR organization_id = $2 AND (
                   $1 = 'organization'
                   OR $1 = 'self' AND id = $3
                   OR $1 = 'department' AND department_id = $4
                   OR $1 = 'department_and_children'
                      AND department_id IN (SELECT id FROM visible_departments)
               )
           )
           AND ($5::text IS NULL OR username ILIKE $5 OR display_name ILIKE $5 OR email ILIKE $5)
           AND ($6::text IS NULL OR status = $6)
           AND ($7::text IS NULL OR EXISTS (
               SELECT 1 FROM user_roles filter_ur
               JOIN roles filter_role ON filter_role.id = filter_ur.role_id
               WHERE filter_ur.user_id = users.id
                 AND filter_role.is_active = TRUE
                 AND filter_role.name = $7
           ))
           AND ($8::boolean IS NULL OR (
               EXISTS (
                   SELECT 1 FROM user_mfa_settings filter_ms
                   WHERE filter_ms.user_id = users.id AND filter_ms.totp_enabled_at IS NOT NULL
               ) OR EXISTS (
                   SELECT 1 FROM user_passkeys filter_pk
                   WHERE filter_pk.user_id = users.id
               )
           ) = $8)",
    )
    .bind(actor.data_scope.as_str())
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .bind(like)
    .bind(&params.status)
    .bind(&params.role)
    .bind(params.mfa_enabled)
    .fetch_one(pool)
    .await?;
    row.try_get::<i64, _>(0)
}

pub async fn list_role_options(
    pool: &PgPool,
    actor: &ActorContext,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         )
         SELECT DISTINCT r.name
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
         WHERE u.deleted_at IS NULL
           AND (
               $1 = 'all'
               OR u.organization_id = $2 AND (
                   $1 = 'organization'
                   OR $1 = 'self' AND u.id = $3
                   OR $1 = 'department' AND u.department_id = $4
                   OR $1 = 'department_and_children'
                      AND u.department_id IN (SELECT id FROM visible_departments)
               )
           )
         ORDER BY r.name",
    )
    .bind(actor.data_scope.as_str())
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .fetch_all(pool)
    .await
}

pub(crate) async fn create(
    connection: &mut PgConnection,
    user: &NewUser,
) -> Result<UserRow, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "INSERT INTO users (
             username, password_hash, display_name, email, status,
             organization_id, department_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING {USER_COLUMNS}"
    )))
    .bind(&user.username)
    .bind(&user.password_hash)
    .bind(&user.display_name)
    .bind(&user.email)
    .bind(&user.status)
    .bind(user.organization_id)
    .bind(user.department_id)
    .fetch_one(&mut *connection)
    .await
}

pub async fn activate_bootstrap_account(
    connection: &mut PgConnection,
    id: i64,
    password_hash: &str,
    display_name: &str,
    email: Option<String>,
) -> Result<UserRow, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "UPDATE users
         SET password_hash = $2,
             display_name = $3,
             email = $4,
             status = 'active',
             token_version = token_version + 1,
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING {USER_COLUMNS}"
    )))
    .bind(id)
    .bind(password_hash)
    .bind(display_name)
    .bind(email)
    .fetch_one(&mut *connection)
    .await
}

pub async fn update_profile(
    connection: &mut PgConnection,
    id: i64,
    display_name: Option<String>,
    email_is_set: bool,
    email: Option<String>,
    status: Option<String>,
    department_id: Option<i64>,
) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "UPDATE users
         SET display_name = COALESCE($2, display_name),
             email = CASE WHEN $3 THEN $4 ELSE email END,
             status = COALESCE($5, status),
             department_id = COALESCE($6, department_id),
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING {USER_COLUMNS}"
    )))
    .bind(id)
    .bind(display_name)
    .bind(email_is_set)
    .bind(email)
    .bind(status)
    .bind(department_id)
    .fetch_optional(&mut *connection)
    .await
}

pub async fn update_password(
    connection: &mut PgConnection,
    id: i64,
    password_hash: &str,
) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query_as::<_, UserRow>(AssertSqlSafe(format!(
        "UPDATE users
         SET password_hash = $2, token_version = token_version + 1, updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING {USER_COLUMNS}"
    )))
    .bind(id)
    .bind(password_hash)
    .fetch_optional(&mut *connection)
    .await
}

pub async fn soft_delete(connection: &mut PgConnection, id: i64) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "UPDATE users SET deleted_at = now(), updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL",
    )
    .bind(id)
    .execute(&mut *connection)
    .await?;
    if result.rows_affected() > 0 {
        sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
            .bind(id)
            .execute(&mut *connection)
            .await?;
    }
    Ok(result.rows_affected() > 0)
}

pub async fn super_admin_guard_state(
    connection: &mut PgConnection,
    user_id: i64,
) -> Result<(bool, i64), sqlx::Error> {
    let role_id =
        sqlx::query_scalar::<_, i64>("SELECT id FROM roles WHERE code = 'super_admin' FOR UPDATE")
            .fetch_optional(&mut *connection)
            .await?;
    let Some(role_id) = role_id else {
        return Ok((false, 0));
    };
    sqlx::query_as::<_, (bool, i64)>(
        "SELECT
            EXISTS(
                SELECT 1 FROM users u
                JOIN user_roles ur ON ur.user_id = u.id
                WHERE u.id = $1 AND ur.role_id = $2
                  AND u.deleted_at IS NULL AND u.status = 'active'
            ),
            (SELECT count(DISTINCT u.id)
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id
             WHERE ur.role_id = $2 AND u.deleted_at IS NULL AND u.status = 'active')",
    )
    .bind(user_id)
    .bind(role_id)
    .fetch_one(&mut *connection)
    .await
}

pub async fn update_last_login(connection: &mut PgConnection, id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE users SET last_login_at = now() WHERE id = $1")
        .bind(id)
        .execute(connection)
        .await?;
    Ok(())
}

pub async fn role_names_by_user(pool: &PgPool, user_id: i64) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar::<_, String>(
        "SELECT r.name FROM roles r
         JOIN user_roles ur ON ur.role_id = r.id
         WHERE ur.user_id = $1 AND r.is_active = TRUE
         ORDER BY r.id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
}

pub async fn mfa_flags_by_user(pool: &PgPool, user_id: i64) -> Result<UserMfaFlags, sqlx::Error> {
    sqlx::query_as::<_, UserMfaFlags>(
        "SELECT
            EXISTS (
                SELECT 1 FROM user_mfa_settings
                WHERE user_id = $1 AND totp_enabled_at IS NOT NULL
            ) AS totp_enabled,
            EXISTS (
                SELECT 1 FROM user_passkeys
                WHERE user_id = $1
            ) AS passkey_enabled",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await
}

pub async fn role_ids_by_user<'e>(
    executor: impl PgExecutor<'e>,
    user_id: i64,
) -> Result<Vec<i64>, sqlx::Error> {
    sqlx::query_scalar("SELECT role_id FROM user_roles WHERE user_id = $1 ORDER BY role_id")
        .bind(user_id)
        .fetch_all(executor)
        .await
}

pub async fn assign_roles(
    connection: &mut PgConnection,
    user_id: i64,
    role_ids: &[i64],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM user_roles WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *connection)
        .await?;
    if !role_ids.is_empty() {
        sqlx::query(
            "INSERT INTO user_roles (user_id, role_id)
             SELECT $1, UNNEST($2::bigint[])",
        )
        .bind(user_id)
        .bind(role_ids)
        .execute(&mut *connection)
        .await?;
    }
    Ok(())
}
