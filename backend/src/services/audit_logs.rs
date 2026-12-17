//! 审计日志服务：分页参数与筛选校验。

use crate::access::ActorContext;
use crate::error::{db_error, ApiError};
use crate::models::{audit_log_response, AuditLogQuery, PageAuditLog};
use crate::repositories;
use sqlx::PgPool;

const MAX_AUDIT_LOG_PAGE: i64 = 10_000;

pub async fn list(
    pool: &PgPool,
    actor: &ActorContext,
    query: &AuditLogQuery,
) -> Result<PageAuditLog, ApiError> {
    let cursor = query.cursor.as_deref().map(parse_cursor).transpose()?;
    let page = resolve_page(query.page, cursor.is_some())?;
    let page_size = query.page_size.unwrap_or(20).clamp(1, 100);
    let keyword = query
        .keyword
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let action = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let (mut rows, total) = tokio::try_join!(
        repositories::audit_logs::list(
            pool,
            actor,
            keyword.clone(),
            action.clone(),
            page,
            page_size,
            cursor,
        ),
        repositories::audit_logs::count(pool, actor, keyword, action),
    )
    .map_err(db_error)?;
    let has_more = rows.len() > page_size as usize;
    if has_more {
        rows.pop();
    }
    let next_cursor = has_more.then(|| rows.last().map(encode_cursor)).flatten();
    Ok(PageAuditLog {
        items: rows.into_iter().map(audit_log_response).collect(),
        total,
        page,
        page_size,
        next_cursor,
    })
}

fn resolve_page(page: Option<i64>, has_cursor: bool) -> Result<i64, ApiError> {
    let page = page.unwrap_or(1).max(1);
    if !has_cursor && page > MAX_AUDIT_LOG_PAGE {
        return Err(ApiError::validation(
            "page 不能超过 10000，深分页请改用 cursor 游标参数",
        ));
    }
    Ok(page)
}

fn invalid_cursor() -> ApiError {
    ApiError::validation("cursor 格式无效")
}

fn parse_cursor(cursor: &str) -> Result<(chrono::DateTime<chrono::Utc>, i64), ApiError> {
    let (timestamp, id) = cursor.split_once('.').ok_or_else(invalid_cursor)?;
    let timestamp = timestamp.parse::<i64>().map_err(|_| invalid_cursor())?;
    let id = id.parse::<i64>().map_err(|_| invalid_cursor())?;
    let created_at =
        chrono::DateTime::from_timestamp_micros(timestamp).ok_or_else(invalid_cursor)?;
    if id <= 0 {
        return Err(invalid_cursor());
    }
    Ok((created_at, id))
}

fn encode_cursor(row: &crate::models::AuditLogRow) -> String {
    format!("{}.{}", row.created_at.timestamp_micros(), row.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_and_rejects_invalid_cursors() {
        let now = chrono::DateTime::from_timestamp_micros(1_700_000_000_123_456).expect("ts");
        let encoded = format!("{}.42", now.timestamp_micros());
        let (parsed_ts, parsed_id) = parse_cursor(&encoded).expect("valid cursor");
        assert_eq!(parsed_ts, now);
        assert_eq!(parsed_id, 42);

        for invalid in [
            "missing-dot",
            "not-a-number.10",
            "1700000000.not-a-number",
            "1700000000.0",
            "1700000000.-5",
            "9223372036854775807.1",
        ] {
            assert!(
                parse_cursor(invalid).is_err(),
                "cursor {invalid:?} should be rejected"
            );
        }
        assert_eq!(resolve_page(None, false).expect("default page"), 1);
        assert_eq!(resolve_page(Some(0), false).expect("clamped page"), 1);
        assert_eq!(resolve_page(Some(10_000), false).expect("max page"), 10_000);
        assert!(resolve_page(Some(10_001), false).is_err());
        assert!(resolve_page(Some(i64::MAX), false).is_err());
        assert_eq!(
            resolve_page(Some(10_001), true).expect("cursor page past 10000"),
            10_001
        );
        assert_eq!(
            resolve_page(Some(i64::MAX), true).expect("cursor page max"),
            i64::MAX
        );
        assert_eq!(resolve_page(None, true).expect("cursor default page"), 1);
    }
}
