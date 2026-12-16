use arc_admin_backend::db::{self, DatabasePoolConfig};
use arc_admin_backend::models::AuditArchiveRow;
use arc_admin_backend::repositories::audit_logs;
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::env;
use std::fs::{self, File, OpenOptions};
use std::future::Future;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveManifest {
    schema_version: u8,
    archive_file: String,
    sha256: String,
    record_count: usize,
    first_id: i64,
    last_id: i64,
    cutoff: DateTime<Utc>,
    created_at: DateTime<Utc>,
}

struct ArchiveOptions {
    database_url: String,
    retention_days: i64,
    batch_size: i64,
    output_dir: PathBuf,
}

impl ArchiveOptions {
    fn from_env() -> anyhow::Result<Self> {
        Self::from_values(
            env::var("DATABASE_URL").ok(),
            env::var("AUDIT_RETENTION_DAYS").ok(),
            env::var("AUDIT_ARCHIVE_BATCH_SIZE").ok(),
            env::var("AUDIT_ARCHIVE_DIR").ok(),
        )
    }

    fn from_values(
        database_url: Option<String>,
        retention_days: Option<String>,
        batch_size: Option<String>,
        output_dir: Option<String>,
    ) -> anyhow::Result<Self> {
        let database_url = database_url.ok_or_else(missing_database_url)?;
        let retention_days = parse_positive_i64("AUDIT_RETENTION_DAYS", retention_days, 365)?;
        let batch_size =
            parse_positive_i64("AUDIT_ARCHIVE_BATCH_SIZE", batch_size, 10_000)?.min(100_000);
        let output_dir = PathBuf::from(output_dir.unwrap_or_else(default_archive_dir));
        Ok(Self {
            database_url,
            retention_days,
            batch_size,
            output_dir,
        })
    }
}

fn missing_database_url() -> anyhow::Error {
    anyhow::anyhow!("必须设置 DATABASE_URL")
}

fn default_archive_dir() -> String {
    "audit-archives".to_string()
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    run().await
}

async fn run() -> anyhow::Result<()> {
    load_dotenv(&dotenv_path())?;
    run_from_env().await
}

fn dotenv_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(".env")
}

fn load_dotenv(env_path: &Path) -> anyhow::Result<()> {
    if env_path.is_file() {
        dotenvy::from_path(env_path)?;
    }
    Ok(())
}

async fn run_from_env() -> anyhow::Result<()> {
    let options = ArchiveOptions::from_env()?;
    prepare_and_run(&options).await
}

async fn prepare_and_run(options: &ArchiveOptions) -> anyhow::Result<()> {
    fs::create_dir_all(&options.output_dir)?;
    init_pool_and_archive(options).await
}

async fn init_pool_and_archive(options: &ArchiveOptions) -> anyhow::Result<()> {
    let pool_config = DatabasePoolConfig::from_env()?;
    connect_and_archive(options, &pool_config).await
}

async fn connect_and_archive(
    options: &ArchiveOptions,
    pool_config: &DatabasePoolConfig,
) -> anyhow::Result<()> {
    let pool = db::init_pool_with_config(&options.database_url, pool_config).await?;
    archive_and_close(pool, options).await
}

async fn archive_and_close(pool: sqlx::PgPool, options: &ArchiveOptions) -> anyhow::Result<()> {
    let cutoff = Utc::now() - Duration::days(options.retention_days);
    let archived =
        archive_all_batches(&pool, &options.output_dir, cutoff, options.batch_size).await?;
    pool.close().await;
    println!("审计保留任务完成：归档并删除 {archived} 条过期记录");
    Ok(())
}

async fn archive_all_batches(
    pool: &sqlx::PgPool,
    output_dir: &Path,
    cutoff: DateTime<Utc>,
    batch_size: i64,
) -> anyhow::Result<u64> {
    run_archive_batches(|| archive_next_batch(pool, output_dir, cutoff, batch_size)).await
}

async fn run_archive_batches<F, Fut>(mut process_next: F) -> anyhow::Result<u64>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = anyhow::Result<Option<u64>>>,
{
    let mut archived = 0_u64;
    while let Some(deleted) = process_next().await? {
        archived += deleted;
    }
    Ok(archived)
}

async fn archive_next_batch(
    pool: &sqlx::PgPool,
    output_dir: &Path,
    cutoff: DateTime<Utc>,
    batch_size: i64,
) -> anyhow::Result<Option<u64>> {
    let rows = audit_logs::archive_batch(pool, cutoff, batch_size).await?;
    archive_fetched_rows(pool, output_dir, cutoff, &rows).await
}

async fn archive_fetched_rows(
    pool: &sqlx::PgPool,
    output_dir: &Path,
    cutoff: DateTime<Utc>,
    rows: &[AuditArchiveRow],
) -> anyhow::Result<Option<u64>> {
    if rows.is_empty() {
        return Ok(None);
    }
    persist_and_delete_batch(pool, output_dir, cutoff, rows).await
}

async fn persist_and_delete_batch(
    pool: &sqlx::PgPool,
    output_dir: &Path,
    cutoff: DateTime<Utc>,
    rows: &[AuditArchiveRow],
) -> anyhow::Result<Option<u64>> {
    let ids = rows.iter().map(|row| row.id).collect::<Vec<_>>();
    let archive_path = write_archive(output_dir, cutoff, rows)?;
    delete_archived_batch(pool, &ids, cutoff, &archive_path).await
}

async fn delete_archived_batch(
    pool: &sqlx::PgPool,
    ids: &[i64],
    cutoff: DateTime<Utc>,
    archive_path: &Path,
) -> anyhow::Result<Option<u64>> {
    let deleted = audit_logs::delete_archived(pool, ids, cutoff).await?;
    println!(
        "审计归档完成：{} 条，文件 {}",
        deleted,
        archive_path.display()
    );
    Ok(Some(deleted))
}

fn parse_positive_i64(name: &str, value: Option<String>, default: i64) -> anyhow::Result<i64> {
    let parsed = value
        .map(|raw| raw.parse::<i64>())
        .transpose()
        .map_err(|_| anyhow::anyhow!("{name} 必须是正整数"))?
        .unwrap_or(default);
    if parsed <= 0 {
        anyhow::bail!("{name} 必须是正整数");
    }
    Ok(parsed)
}

fn write_archive(
    output_dir: &Path,
    cutoff: DateTime<Utc>,
    rows: &[AuditArchiveRow],
) -> anyhow::Result<PathBuf> {
    let (first_id, last_id) = archive_bounds(rows)?;
    let stem = format!(
        "audit-{first_id}-{last_id}-{}",
        cutoff.format("%Y%m%dT%H%M%SZ")
    );
    let (archive_path, sha256) = write_archive_jsonl(output_dir, &stem, rows)?;
    let manifest = build_manifest(&archive_path, sha256, rows.len(), first_id, last_id, cutoff)?;
    write_archive_manifest(output_dir, &stem, &manifest)?;
    sync_directory(output_dir)?;
    Ok(archive_path)
}

fn archive_bounds(rows: &[AuditArchiveRow]) -> anyhow::Result<(i64, i64)> {
    let first = rows.first().ok_or_else(empty_batch_error)?;
    let last = rows.last().ok_or_else(empty_batch_error)?;
    Ok((first.id, last.id))
}

fn empty_batch_error() -> anyhow::Error {
    anyhow::anyhow!("归档批次为空")
}

fn write_archive_jsonl(
    output_dir: &Path,
    stem: &str,
    rows: &[AuditArchiveRow],
) -> anyhow::Result<(PathBuf, String)> {
    let archive_path = output_dir.join(format!("{stem}.jsonl"));
    let archive_temp = output_dir.join(format!(".{stem}.jsonl.{}.tmp", std::process::id()));
    let mut file = create_new(&archive_temp)?;
    let sha256 = stream_rows_with_sha256(&mut file, rows)?;
    file.sync_all()?;
    fs::rename(&archive_temp, &archive_path)?;
    Ok((archive_path, sha256))
}

fn stream_rows_with_sha256(file: &mut File, rows: &[AuditArchiveRow]) -> anyhow::Result<String> {
    let mut hasher = Sha256::new();
    let mut writer = BufWriter::new(file);
    for row in rows {
        let mut line = serde_json::to_vec(row)?;
        line.push(b'\n');
        hasher.update(&line);
        writer.write_all(&line)?;
    }
    writer.flush()?;
    Ok(format_sha256_hex(hasher.finalize()))
}

fn format_sha256_hex(digest: impl AsRef<[u8]>) -> String {
    digest
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn build_manifest(
    archive_path: &Path,
    sha256: String,
    record_count: usize,
    first_id: i64,
    last_id: i64,
    cutoff: DateTime<Utc>,
) -> anyhow::Result<ArchiveManifest> {
    let archive_file = archive_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(invalid_archive_filename)?
        .to_string();
    Ok(ArchiveManifest {
        schema_version: 1,
        archive_file,
        sha256,
        record_count,
        first_id,
        last_id,
        cutoff,
        created_at: Utc::now(),
    })
}

fn invalid_archive_filename() -> anyhow::Error {
    anyhow::anyhow!("归档文件名不是有效 UTF-8")
}

fn write_archive_manifest(
    output_dir: &Path,
    stem: &str,
    manifest: &ArchiveManifest,
) -> anyhow::Result<()> {
    let manifest_path = output_dir.join(format!("{stem}.manifest.json"));
    let manifest_temp =
        output_dir.join(format!(".{stem}.manifest.json.{}.tmp", std::process::id()));
    let mut manifest_file = create_new(&manifest_temp)?;
    serde_json::to_writer_pretty(&mut manifest_file, manifest)?;
    manifest_file.write_all(b"\n")?;
    manifest_file.sync_all()?;
    fs::rename(&manifest_temp, manifest_path)?;
    Ok(())
}

fn sync_directory(output_dir: &Path) -> anyhow::Result<()> {
    File::open(output_dir)?.sync_all()?;
    Ok(())
}

fn create_new(path: &Path) -> anyhow::Result<File> {
    Ok(OpenOptions::new().write(true).create_new(true).open(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_positive_i64_and_archive_options() {
        assert_eq!(parse_positive_i64("TEST", None, 365).expect("default"), 365);
        assert_eq!(
            parse_positive_i64("TEST", Some("42".to_string()), 365).expect("valid"),
            42
        );
        assert!(parse_positive_i64("TEST", Some("0".to_string()), 365).is_err());
        assert!(parse_positive_i64("TEST", Some("-5".to_string()), 365).is_err());
        assert!(parse_positive_i64("TEST", Some("abc".to_string()), 365).is_err());

        let options = ArchiveOptions::from_values(
            Some("postgres://localhost/test".to_string()),
            Some("90".to_string()),
            Some("250000".to_string()),
            None,
        )
        .expect("valid archive options");
        assert_eq!(options.retention_days, 90);
        assert_eq!(options.batch_size, 100_000);
        assert_eq!(options.output_dir, PathBuf::from("audit-archives"));

        assert!(ArchiveOptions::from_values(None, None, None, None).is_err());
    }

    #[test]
    fn writes_archive_jsonl_and_manifest_with_verified_sha256() {
        let temp_dir = std::env::temp_dir().join(format!(
            "arc-admin-archive-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&temp_dir).expect("create temp dir");
        let cutoff = Utc::now();

        assert!(write_archive(&temp_dir, cutoff, &[]).is_err());

        let rows = vec![
            AuditArchiveRow {
                id: 10,
                actor_user_id: Some(1),
                action: "user.create".to_string(),
                target_type: "user".to_string(),
                target_id: Some(2),
                details: json!({"username": "alice"}),
                trace_id: Some("trace-1".to_string()),
                organization_id: Some(1),
                department_id: Some(1),
                created_at: cutoff,
            },
            AuditArchiveRow {
                id: 11,
                actor_user_id: None,
                action: "auth.logout".to_string(),
                target_type: "auth_session".to_string(),
                target_id: Some(3),
                details: json!({}),
                trace_id: None,
                organization_id: None,
                department_id: None,
                created_at: cutoff,
            },
        ];

        let archive_path = write_archive(&temp_dir, cutoff, &rows).expect("write archive");
        assert!(archive_path.is_file());
        let content = fs::read(&archive_path).expect("read archive");
        let expected_sha = format_sha256_hex(Sha256::digest(&content));

        let manifest_path = archive_path.with_extension("manifest.json");
        let manifest: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&manifest_path).expect("read manifest"))
                .expect("parse manifest");
        assert_eq!(manifest["schemaVersion"], 1);
        assert_eq!(manifest["recordCount"], 2);
        assert_eq!(manifest["firstId"], 10);
        assert_eq!(manifest["lastId"], 11);
        assert_eq!(manifest["sha256"], expected_sha);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn archive_batch_loop_aggregates_counts_and_propagates_errors() {
        let mut batches = vec![Ok(Some(3)), Ok(Some(2)), Ok(None)].into_iter();
        let total = run_archive_batches(|| {
            let next = batches.next().unwrap_or(Ok(None));
            async move { next }
        })
        .await
        .expect("aggregate batches");
        assert_eq!(total, 5);

        let err = run_archive_batches(|| async { Err(anyhow::anyhow!("boom")) }).await;
        assert!(err.is_err());
    }

    #[test]
    fn loads_dotenv_when_present_and_ignores_missing_file() {
        let missing = std::env::temp_dir().join(format!(
            "arc-admin-archive-missing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        load_dotenv(&missing).expect("missing .env should be ignored");

        let existing = std::env::temp_dir().join(format!(
            "arc-admin-archive-existing-{}.env",
            uuid::Uuid::new_v4().simple()
        ));
        fs::write(&existing, "ARC_ADMIN_ARCHIVE_TEST_KEY=1\n").expect("write temp .env");
        load_dotenv(&existing).expect("existing .env should load");
        let _ = fs::remove_file(&existing);
        assert!(dotenv_path().ends_with(".env"));
    }
}
