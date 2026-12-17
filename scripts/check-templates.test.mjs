import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import {
  checkTemplates,
  extractPlaceholders,
  hasUnresolvedTemplateMarkers,
  renderTemplate,
  validateSql,
} from "./check-templates.mjs";

const createdRoots = [];

afterEach(() => {
  while (createdRoots.length > 0) {
    rmSync(createdRoots.pop(), { recursive: true, force: true });
  }
});

test("production template catalog passes the quality gate", () => {
  const result = checkTemplates();
  assert.equal(result.total, 13);
  assert.deepEqual(result.byLanguage, { typescript: 6, rust: 5, sql: 2 });
});

test("catalog rejects deprecated button classes and external filter-count in page templates", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "legacy_page.ts.tmpl"),
    "export class {{ENTITY_NAME}}Page { readonly html = `<button class=\"btn-outline\">刷新</button><span class=\"filter-count\">1</span>`; }\n",
  );
  writeManifest(
    fixture.manifest,
    [
      {
        file: "legacy_page.ts.tmpl",
        language: "typescript",
        outputFile: "legacy-page.ts",
        values: { ENTITY_NAME: "Demo" },
      },
    ],
    ["\\b(?:btn-primary|btn-outline|btn-danger|row-btn|reset-filters)\\b", "\\bfilter-count\\b"],
  );

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    (error) => {
      assert.match(error.message, /命中禁止模式/);
      return true;
    },
  );
});

test("renderer requires an exact UPPER_SNAKE placeholder value set", () => {
  const source = "export interface {{ENTITY_NAME}} {}\n";
  assert.deepEqual(extractPlaceholders(source), new Set(["ENTITY_NAME"]));
  assert.equal(
    renderTemplate(source, { ENTITY_NAME: "StockQuote" }),
    "export interface StockQuote {}\n",
  );
  assert.throws(() => renderTemplate(source, {}), /缺少样例值: ENTITY_NAME/);
  assert.throws(
    () =>
      renderTemplate(source, { ENTITY_NAME: "StockQuote", UNUSED: "value" }),
    /未使用样例值: UNUSED/,
  );
  assert.throws(
    () => renderTemplate(source, { ENTITY_NAME: "" }),
    /必须是非空字符串/,
  );
  assert.throws(
    () => renderTemplate(source, { ENTITY_NAME: "{{BAD}}" }),
    /不能包含模板标记/,
  );
});

test("renderer preserves Angular template interpolations while rejecting unresolved placeholders", () => {
  const source = [
    "export class {{ENTITY_NAME}}ListPage {",
    "  readonly template = `<span>{{ total() }} / {{ item.name }}</span>`;",
    "}",
    "",
  ].join("\n");

  assert.deepEqual(extractPlaceholders(source), new Set(["ENTITY_NAME"]));
  const rendered = renderTemplate(source, { ENTITY_NAME: "Invoice" });
  assert.match(rendered, /export class InvoiceListPage/);
  assert.match(rendered, /\{\{ total\(\) \}\} \/ \{\{ item\.name \}\}/);
  assert.equal(hasUnresolvedTemplateMarkers(rendered, "typescript"), false);

  assert.equal(
    hasUnresolvedTemplateMarkers("const x = '{{ENTITY_NAME}}';\n", "typescript"),
    true,
  );
  assert.equal(
    hasUnresolvedTemplateMarkers("const x = '{{entity_name}}';\n", "typescript"),
    true,
  );
  assert.equal(
    hasUnresolvedTemplateMarkers("const x = '{{ }}';\n", "typescript"),
    true,
  );
  assert.equal(
    hasUnresolvedTemplateMarkers("const x = '{{ item.name';\n", "typescript"),
    true,
  );
  assert.equal(
    hasUnresolvedTemplateMarkers("SELECT '{{ item.name }}';\n", "sql"),
    true,
  );
});

test("SQL validator handles quoted dashes, trailing block comments, dollar quotes and syntax errors", () => {
  assert.doesNotThrow(() =>
    validateSql("INSERT INTO demo (name) VALUES ('行情 -- 测试');\n"),
  );
  assert.doesNotThrow(() =>
    validateSql("SELECT $1 FROM demo; /* trailing block comment */\n"),
  );
  assert.doesNotThrow(() =>
    validateSql("SELECT 1; /* outer /* nested */ comment */\n"),
  );
  assert.doesNotThrow(() =>
    validateSql(
      "DO $$ BEGIN PERFORM 'text -- not comment (unbalanced'; END $$; /* ok */\n",
    ),
  );
  assert.doesNotThrow(() =>
    validateSql(
      "CREATE FUNCTION demo() RETURNS text LANGUAGE sql AS $fn$ SELECT 'a -- b'; $fn$;\n",
    ),
  );

  assert.throws(
    () => validateSql("INSERT INTO demo (name VALUES ('行情');\n"),
    /括号不平衡/,
  );
  assert.throws(
    () => validateSql("INSERT INTO demo ) VALUES ('行情');\n"),
    /多余的右括号/,
  );
  assert.throws(
    () => validateSql("INSERT INTO demo VALUES ('行情);\n"),
    /未闭合的 SQL 引号/,
  );
  assert.throws(
    () => validateSql("DO $$ BEGIN PERFORM 1;\n"),
    /未闭合的 SQL dollar-quoted 字符串/,
  );
  assert.throws(
    () => validateSql("SELECT 1; /* unclosed\n"),
    /未闭合的 SQL 块注释/,
  );
  assert.throws(
    () => validateSql("INSERT INTO demo VALUES ('行情 -- ok')\n"),
    /分号/,
  );
});

test("catalog rejects unregistered templates, missing files, and duplicate entries", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "known.sql.tmpl"),
    "SELECT '{{VALUE}}';\n",
  );
  writeFileSync(join(fixture.templates, "rogue.sql.tmpl"), "SELECT 1;\n");
  writeManifest(fixture.manifest, [
    {
      file: "known.sql.tmpl",
      language: "sql",
      outputFile: "known.sql",
      values: { VALUE: "ok" },
    },
    {
      file: "known.sql.tmpl",
      language: "sql",
      outputFile: "known.sql",
      values: { VALUE: "ok" },
    },
    {
      file: "ghost.sql.tmpl",
      language: "sql",
      outputFile: "ghost.sql",
      values: {},
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    (error) => {
      assert.match(error.message, /模板清单存在重复文件: known\.sql\.tmpl/);
      assert.match(error.message, /未登记模板: rogue\.sql\.tmpl/);
      assert.match(error.message, /清单引用但文件不存在: ghost\.sql\.tmpl/);
      return true;
    },
  );
});

test("catalog enforces forbiddenPatterns and requiredPatterns", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "bad.ts.tmpl"),
    "@Injectable({ providedIn: 'root' })\nexport class {{NAME}}Service {}\n",
  );
  writeManifest(
    fixture.manifest,
    [
      {
        file: "bad.ts.tmpl",
        language: "typescript",
        outputFile: "bad.ts",
        requiredPatterns: ["@Service\\(\\)"],
        values: { NAME: "Demo" },
      },
    ],
    ["@Injectable\\s*\\("],
  );

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    (error) => {
      assert.match(error.message, /命中禁止模式 @Injectable/);
      assert.match(error.message, /缺少必要模式 @Service/);
      return true;
    },
  );
});

test("catalog rejects invalid placeholder names and leftover lowercase placeholders", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "legacy.ts.tmpl"),
    "export const name = '{{entity_name}}';\n",
  );
  writeManifest(fixture.manifest, [
    {
      file: "legacy.ts.tmpl",
      language: "typescript",
      outputFile: "legacy.ts",
      values: { entity_name: "demo" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    (error) => {
      assert.match(error.message, /非法占位符名称 entity_name/);
      return true;
    },
  );
});

test("catalog rejects path traversal in file, outputFile, and targetPath", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "safe.sql.tmpl"),
    "SELECT '{{VALUE}}';\n",
  );
  writeManifest(fixture.manifest, [
    {
      file: "../escape.sql.tmpl",
      language: "sql",
      outputFile: "escape.sql",
      values: {},
    },
    {
      file: "safe.sql.tmpl",
      language: "sql",
      outputFile: "../evil.sql",
      targetPath: "backend/../../evil.sql",
      values: { VALUE: "ok" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    (error) => {
      assert.match(error.message, /file 必须是模板目录下的 \.tmpl 文件名/);
      assert.match(error.message, /outputFile 必须是无目录的文件名/);
      return true;
    },
  );

  const fixtureTarget = createFixture();
  writeFileSync(
    join(fixtureTarget.templates, "safe.sql.tmpl"),
    "SELECT '{{VALUE}}';\n",
  );
  writeManifest(fixtureTarget.manifest, [
    {
      file: "safe.sql.tmpl",
      language: "sql",
      outputFile: "safe.sql",
      targetPath: "backend/../evil.sql",
      values: { VALUE: "ok" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixtureTarget.templates,
        manifestPath: fixtureTarget.manifest,
      }),
    /targetPath 不能包含绝对路径或路径穿越片段/,
  );
});

test("catalog allows Angular interpolation inside rendered TypeScript templates", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "page.ts.tmpl"),
    [
      "export class {{ENTITY_NAME}}Page {",
      "  readonly html = `<p>{{ total() }} - {{ item.name }}</p>`;",
      "}",
      "",
    ].join("\n"),
  );
  writeManifest(fixture.manifest, [
    {
      file: "page.ts.tmpl",
      language: "typescript",
      outputFile: "page.ts",
      targetPath: "frontend/src/app/features/{{DOMAIN_DIR}}/pages/{{FILE_NAME}}.ts",
      values: { ENTITY_NAME: "Invoice" },
    },
  ]);

  const result = checkTemplates({
    templateDir: fixture.templates,
    manifestPath: fixture.manifest,
  });
  assert.equal(result.total, 1);
  assert.equal(result.byLanguage.typescript, 1);
});

test("catalog rejects malformed rendered TypeScript", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "broken.ts.tmpl"),
    "export const {{NAME}} = ;\n",
  );
  writeManifest(fixture.manifest, [
    {
      file: "broken.ts.tmpl",
      language: "typescript",
      outputFile: "broken.ts",
      values: { NAME: "BROKEN" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    /typescript 语法检查失败/,
  );
});

test("catalog rejects malformed rendered Rust", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "broken.rs.tmpl"),
    "pub fn {{NAME}}( {\n",
  );
  writeManifest(fixture.manifest, [
    {
      file: "broken.rs.tmpl",
      language: "rust",
      outputFile: "broken.rs",
      values: { NAME: "broken" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    /Rust 模板未通过 rustfmt 解析\/格式检查/,
  );
});

test("catalog enforces cross-template CRUD symmetry between Rust handler and Angular service", () => {
  const fixture = createFixture();
  writeFileSync(
    join(fixture.templates, "rust_handler.rs.tmpl"),
    [
      "pub async fn list() {}",
      "pub async fn get() {}",
      "pub async fn create() {}",
      "pub async fn update() {}",
      "pub async fn delete() {}",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(fixture.templates, "angular_service.ts.tmpl"),
    [
      "export class {{ENTITY_NAME}}ApiService {",
      "  list(): void {}",
      "  getById(): void {}",
      "  create(): void {}",
      "  delete(): void {}",
      "}",
      "",
    ].join("\n"),
  );
  writeManifest(fixture.manifest, [
    {
      file: "rust_handler.rs.tmpl",
      language: "rust",
      outputFile: "handler.rs",
      values: {},
    },
    {
      file: "angular_service.ts.tmpl",
      language: "typescript",
      outputFile: "service.ts",
      values: { ENTITY_NAME: "Demo" },
    },
  ]);

  assert.throws(
    () =>
      checkTemplates({
        templateDir: fixture.templates,
        manifestPath: fixture.manifest,
      }),
    /跨模板契约: angular_service\.ts\.tmpl 缺少与 rust_handler\.rs\.tmpl 对称的动作 update/,
  );
});

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "arc-template-gate-test-"));
  createdRoots.push(root);
  const templates = join(root, "templates");
  mkdirSync(templates);
  return { templates, manifest: join(templates, "manifest.json") };
}

function writeManifest(path, templates, forbiddenPatterns = []) {
  writeFileSync(
    path,
    JSON.stringify(
      {
        schemaVersion: 1,
        forbiddenPatterns,
        templates,
      },
      null,
      2,
    ) + "\n",
  );
}
