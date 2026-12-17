use std::env;
use std::fs;
use std::path::PathBuf;

fn render_invoice_template(template: &str) -> String {
    template
        .replace("{{ENTITY_NAME}}", "Invoice")
        .replace("{{ENTITY_LABEL}}", "发票")
        .replace("{{MODULE_NAME}}", "invoices")
        .replace("{{RESOURCE_NAME}}", "invoice")
        .replace("{{TABLE_NAME}}", "invoices")
}

fn main() {
    println!("cargo:rerun-if-changed=migrations");
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let templates_dir = manifest_dir.join("../templates");
    let service_tmpl = templates_dir.join("rust_service.rs.tmpl");
    let repo_tmpl = templates_dir.join("rust_repository.rs.tmpl");

    println!("cargo:rerun-if-changed={}", service_tmpl.display());
    println!("cargo:rerun-if-changed={}", repo_tmpl.display());

    // 生产镜像构建仅拷贝 backend/ 目录，此时不编译集成测试，允许跳过模板渲染。
    if !service_tmpl.exists() || !repo_tmpl.exists() {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let rendered_service =
        render_invoice_template(&fs::read_to_string(&service_tmpl).expect("read service template"));
    let rendered_repo =
        render_invoice_template(&fs::read_to_string(&repo_tmpl).expect("read repo template"));

    fs::write(
        out_dir.join("scaffold_invoices_service.rs"),
        rendered_service,
    )
    .expect("write rendered invoice service");
    fs::write(
        out_dir.join("scaffold_invoices_repository.rs"),
        rendered_repo,
    )
    .expect("write rendered invoice repository");
}
