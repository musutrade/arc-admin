use arc_admin_backend::openapi;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

fn main() -> anyhow::Result<()> {
    let output = resolve_output_path(std::env::args_os().nth(1));
    export_openapi_to(&output)
}

fn resolve_output_path(arg: Option<OsString>) -> PathBuf {
    arg.map(PathBuf::from).unwrap_or_else(default_output_path)
}

fn default_output_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../docs/openapi.json")
}

fn export_openapi_to(output: &Path) -> anyhow::Result<()> {
    let document = serde_json::to_string_pretty(&openapi::document())?;
    std::fs::write(output, format!("{document}\n"))?;
    println!("OpenAPI 已生成: {}", output.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_default_and_custom_output_paths() {
        assert!(resolve_output_path(None).ends_with("docs/openapi.json"));
        assert_eq!(
            resolve_output_path(Some(OsString::from("/tmp/custom-openapi.json"))),
            PathBuf::from("/tmp/custom-openapi.json")
        );
    }

    #[test]
    fn exports_valid_openapi_json_document() {
        let output = std::env::temp_dir().join(format!(
            "arc-admin-openapi-test-{}.json",
            uuid::Uuid::new_v4().simple()
        ));
        export_openapi_to(&output).expect("export openapi");
        let content = std::fs::read_to_string(&output).expect("read exported openapi");
        let parsed: serde_json::Value = serde_json::from_str(&content).expect("valid json");
        assert!(parsed.get("openapi").is_some());
        let _ = std::fs::remove_file(&output);
    }
}
