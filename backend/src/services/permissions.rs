//! 权限服务：组装权限组树 + 仪表盘统计（无 SQL）

use crate::access::ActorContext;
use crate::error::{db_error, ApiError};
use crate::models::{DailyCountPoint, DashboardStats, PermissionGroupResponse, PermissionResponse};
use crate::repositories;
use sqlx::PgPool;

pub async fn groups(pool: &PgPool) -> Result<Vec<PermissionGroupResponse>, ApiError> {
    let (group_rows, permission_rows) = tokio::try_join!(
        repositories::permissions::list_groups(pool),
        repositories::permissions::list_permissions(pool),
    )
    .map_err(db_error)?;

    let mut groups: Vec<PermissionGroupResponse> = group_rows
        .into_iter()
        .map(|g| PermissionGroupResponse {
            id: g.id,
            code: g.code,
            name: g.name,
            icon: g.icon,
            permissions: Vec::new(),
        })
        .collect();

    for p in permission_rows {
        if let Some(group) = groups.iter_mut().find(|g| g.id == p.group_id) {
            group.permissions.push(PermissionResponse {
                id: p.id,
                code: p.code,
                name: p.name,
                r#type: p.r#type,
                description: p.description,
            });
        }
    }
    Ok(groups)
}

pub async fn stats(pool: &PgPool, actor: &ActorContext) -> Result<DashboardStats, ApiError> {
    let (row, active_trend_rows, new_users_rows) = tokio::try_join!(
        repositories::permissions::stats(pool, actor),
        repositories::permissions::daily_active_trend(pool, actor),
        repositories::permissions::daily_new_users(pool, actor),
    )
    .map_err(db_error)?;
    let daily_active_trend: Vec<DailyCountPoint> =
        active_trend_rows.into_iter().map(Into::into).collect();
    let daily_new_users: Vec<DailyCountPoint> =
        new_users_rows.into_iter().map(Into::into).collect();
    let new_users_7d = daily_new_users.iter().map(|point| point.count).sum();
    let active_users_30d_change_percent =
        compute_change_percent(row.active_users_30d, row.previous_active_users_30d);
    Ok(DashboardStats {
        total_users: row.total_users,
        active_users: row.active_users,
        total_roles: row.total_roles,
        total_permissions: row.total_permissions,
        suspended_users: row.suspended_users,
        mfa_enabled_users: row.mfa_enabled_users,
        active_users_30d: row.active_users_30d,
        previous_active_users_30d: row.previous_active_users_30d,
        active_users_30d_change_percent,
        daily_active_trend,
        new_users_7d,
        daily_new_users,
    })
}

fn compute_change_percent(current: i64, previous: i64) -> Option<f64> {
    if previous <= 0 {
        return None;
    }
    let raw = ((current - previous) as f64 / previous as f64) * 100.0;
    let rounded = (raw * 10.0).round() / 10.0;
    Some(if rounded == 0.0 { 0.0 } else { rounded })
}

#[cfg(test)]
mod tests {
    use super::compute_change_percent;

    #[test]
    fn computes_period_over_period_change_percent() {
        assert_eq!(compute_change_percent(5, 0), None);
        assert_eq!(compute_change_percent(0, 0), None);
        assert_eq!(compute_change_percent(12, 10), Some(20.0));
        assert_eq!(compute_change_percent(8, 10), Some(-20.0));
        assert_eq!(compute_change_percent(10, 10), Some(0.0));
        assert_eq!(compute_change_percent(4, 3), Some(33.3));
        assert_eq!(compute_change_percent(4999, 5000), Some(0.0));
    }
}
