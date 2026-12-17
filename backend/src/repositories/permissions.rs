//! 权限 Repository：权限组/权限查询 + 仪表盘统计（只读查询为主）

use crate::access::ActorContext;
use crate::models::{DailyCountRow, DashboardStatsRow, PermissionGroupRow, PermissionRow};
use sqlx::{PgExecutor, PgPool};

pub async fn auth_context(
    pool: &PgPool,
    user_id: i64,
) -> Result<(bool, i64, Vec<String>), sqlx::Error> {
    sqlx::query_as::<_, (bool, i64, Vec<String>)>(
        "SELECT
            EXISTS(
                SELECT 1 FROM users
                WHERE id = $1 AND deleted_at IS NULL AND status = 'active'
            ) AS active,
            COALESCE(max(u.token_version), -1) AS token_version,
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
         WHERE u.id = $1 AND u.deleted_at IS NULL AND u.status = 'active'",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await
}

pub async fn codes_by_ids(
    connection: &mut sqlx::PgConnection,
    permission_ids: &[i64],
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar("SELECT code FROM permissions WHERE id = ANY($1::bigint[]) ORDER BY code")
        .bind(permission_ids)
        .fetch_all(connection)
        .await
}

pub async fn codes_by_role_ids(
    pool: &PgPool,
    role_ids: &[i64],
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT DISTINCT p.code
         FROM permissions p
         JOIN role_permissions rp ON rp.permission_id = p.id
         WHERE rp.role_id = ANY($1::bigint[])
         ORDER BY p.code",
    )
    .bind(role_ids)
    .fetch_all(pool)
    .await
}

pub async fn list_groups(pool: &PgPool) -> Result<Vec<PermissionGroupRow>, sqlx::Error> {
    sqlx::query_as::<_, PermissionGroupRow>(
        "SELECT id, code, name, icon FROM permission_groups ORDER BY sort_order, id",
    )
    .fetch_all(pool)
    .await
}

pub async fn list_permissions(pool: &PgPool) -> Result<Vec<PermissionRow>, sqlx::Error> {
    sqlx::query_as::<_, PermissionRow>(
        "SELECT id, group_id, code, name, type, description
         FROM permissions ORDER BY sort_order, id",
    )
    .fetch_all(pool)
    .await
}

pub async fn permission_codes_by_user<'e>(
    executor: impl PgExecutor<'e>,
    user_id: i64,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar::<_, String>(
        "SELECT DISTINCT p.code FROM permissions p
         JOIN role_permissions rp ON rp.permission_id = p.id
         JOIN roles r ON r.id = rp.role_id AND r.is_active = TRUE
         JOIN user_roles ur ON ur.role_id = r.id
         JOIN users u ON u.id = ur.user_id
         WHERE ur.user_id = $1 AND u.deleted_at IS NULL AND u.status = 'active'
         ORDER BY p.code",
    )
    .bind(user_id)
    .fetch_all(executor)
    .await
}

pub async fn stats(pool: &PgPool, actor: &ActorContext) -> Result<DashboardStatsRow, sqlx::Error> {
    sqlx::query_as::<_, DashboardStatsRow>(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         ), visible_users AS (
             SELECT u.id, u.status
             FROM users u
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
         ), bounds AS (
             SELECT (now() AT TIME ZONE 'UTC')::date AS today_utc
         )
         SELECT
            (SELECT count(*) FROM visible_users) AS total_users,
            (SELECT count(*) FROM visible_users WHERE status = 'active') AS active_users,
            (SELECT count(*) FROM roles) AS total_roles,
            (SELECT count(*) FROM permissions) AS total_permissions,
            (SELECT count(*) FROM visible_users WHERE status = 'suspended') AS suspended_users,
            (SELECT count(*) FROM visible_users vu
             WHERE EXISTS (
                 SELECT 1 FROM user_mfa_settings ms
                 WHERE ms.user_id = vu.id AND ms.totp_enabled_at IS NOT NULL
             ) OR EXISTS (
                 SELECT 1 FROM user_passkeys pk
                 WHERE pk.user_id = vu.id
             )) AS mfa_enabled_users,
            (SELECT count(DISTINCT a.actor_user_id)
             FROM audit_logs a
             JOIN visible_users vu ON vu.id = a.actor_user_id
             CROSS JOIN bounds b
             WHERE a.action = 'auth.login.success'
               AND a.created_at >= ((b.today_utc - 29)::timestamp AT TIME ZONE 'UTC')
               AND a.created_at < ((b.today_utc + 1)::timestamp AT TIME ZONE 'UTC')) AS active_users_30d,
            (SELECT count(DISTINCT a.actor_user_id)
             FROM audit_logs a
             JOIN visible_users vu ON vu.id = a.actor_user_id
             CROSS JOIN bounds b
             WHERE a.action = 'auth.login.success'
               AND a.created_at >= ((b.today_utc - 59)::timestamp AT TIME ZONE 'UTC')
               AND a.created_at < ((b.today_utc - 29)::timestamp AT TIME ZONE 'UTC')) AS previous_active_users_30d",
    )
    .bind(actor.data_scope.as_str())
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .fetch_one(pool)
    .await
}

pub async fn daily_active_trend(
    pool: &PgPool,
    actor: &ActorContext,
) -> Result<Vec<DailyCountRow>, sqlx::Error> {
    sqlx::query_as::<_, DailyCountRow>(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         ), visible_users AS (
             SELECT u.id
             FROM users u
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
         ), bounds AS (
             SELECT (now() AT TIME ZONE 'UTC')::date AS today_utc
         ), days AS (
             SELECT generate_series(
                 (SELECT today_utc - 29 FROM bounds),
                 (SELECT today_utc FROM bounds),
                 interval '1 day'
             )::date AS day
         ), daily_logins AS (
             SELECT (a.created_at AT TIME ZONE 'UTC')::date AS day,
                    count(DISTINCT a.actor_user_id) AS count
             FROM audit_logs a
             JOIN visible_users vu ON vu.id = a.actor_user_id
             CROSS JOIN bounds b
             WHERE a.action = 'auth.login.success'
               AND a.created_at >= ((b.today_utc - 29)::timestamp AT TIME ZONE 'UTC')
               AND a.created_at < ((b.today_utc + 1)::timestamp AT TIME ZONE 'UTC')
             GROUP BY (a.created_at AT TIME ZONE 'UTC')::date
         )
         SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(dl.count, 0) AS count
         FROM days d
         LEFT JOIN daily_logins dl ON dl.day = d.day
         ORDER BY d.day ASC",
    )
    .bind(actor.data_scope.as_str())
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .fetch_all(pool)
    .await
}

pub async fn daily_new_users(
    pool: &PgPool,
    actor: &ActorContext,
) -> Result<Vec<DailyCountRow>, sqlx::Error> {
    sqlx::query_as::<_, DailyCountRow>(
        "WITH RECURSIVE visible_departments AS (
             SELECT d.id
             FROM departments d
             WHERE d.id = $4 AND d.organization_id = $2
             UNION
             SELECT child.id
             FROM departments child
             JOIN visible_departments parent ON child.parent_id = parent.id
             WHERE child.organization_id = $2
         ), visible_users AS (
             SELECT u.id, u.created_at
             FROM users u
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
         ), bounds AS (
             SELECT (now() AT TIME ZONE 'UTC')::date AS today_utc
         ), days AS (
             SELECT generate_series(
                 (SELECT today_utc - 6 FROM bounds),
                 (SELECT today_utc FROM bounds),
                 interval '1 day'
             )::date AS day
         ), daily_created AS (
             SELECT (vu.created_at AT TIME ZONE 'UTC')::date AS day,
                    count(*) AS count
             FROM visible_users vu
             CROSS JOIN bounds b
             WHERE vu.created_at >= ((b.today_utc - 6)::timestamp AT TIME ZONE 'UTC')
               AND vu.created_at < ((b.today_utc + 1)::timestamp AT TIME ZONE 'UTC')
             GROUP BY (vu.created_at AT TIME ZONE 'UTC')::date
         )
         SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COALESCE(dc.count, 0) AS count
         FROM days d
         LEFT JOIN daily_created dc ON dc.day = d.day
         ORDER BY d.day ASC",
    )
    .bind(actor.data_scope.as_str())
    .bind(actor.organization_id)
    .bind(actor.user_id)
    .bind(actor.department_id)
    .fetch_all(pool)
    .await
}
