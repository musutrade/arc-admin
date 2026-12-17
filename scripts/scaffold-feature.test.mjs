import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  hasUnresolvedTemplateMarkers,
  validateSql,
  validateTypescript,
} from "./check-templates.mjs";
import {
  deriveFeatureContext,
  parseArguments,
  scaffoldFeature,
} from "./scaffold-feature.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const SHELL_SCRIPT = join(SCRIPT_DIR, "scaffold-feature.sh");
const requireFromFrontend = createRequire(
  join(REPO_ROOT, "frontend", "package.json"),
);
const typescript = requireFromFrontend("typescript");

const createdDirs = [];

afterEach(() => {
  while (createdDirs.length > 0) {
    rmSync(createdDirs.pop(), { recursive: true, force: true });
  }
});

function createTempTarget() {
  const dir = mkdtempSync(join(tmpdir(), "arc-scaffold-test-"));
  createdDirs.push(dir);
  return dir;
}

function assertToolbarInsideTableCard(templateSource) {
  const openTag = '<div class="table-card">';
  const startIndex = templateSource.indexOf(openTag);
  assert.ok(startIndex !== -1, "page template must contain <div class=\"table-card\">");

  const divTagPattern = /<\/?div\b[^>]*>/g;
  divTagPattern.lastIndex = startIndex + openTag.length;
  let depth = 1;
  let closeIndex = -1;

  for (const match of templateSource.matchAll(divTagPattern)) {
    if (match.index < startIndex + openTag.length) {
      continue;
    }
    if (match[0].startsWith("</div")) {
      depth -= 1;
      if (depth === 0) {
        closeIndex = match.index;
        break;
      }
    } else if (!match[0].endsWith("/>")) {
      depth += 1;
    }
  }

  assert.ok(closeIndex !== -1, "<div class=\"table-card\"> must have a matching closing </div>");
  const cardInnerHtml = templateSource.slice(startIndex + openTag.length, closeIndex);
  assert.ok(
    cardInnerHtml.includes("<app-list-toolbar"),
    "list toolbar must be rendered inside <div class=\"table-card\">...</div>",
  );
}

test("parseArguments parses required options, defaults, flags, and rejects invalid inputs", () => {
  assert.deepEqual(parseArguments(["--help"]), { help: true });
  assert.deepEqual(parseArguments(["-h"]), { help: true });

  const parsed = parseArguments([
    "--domain",
    "purchase-orders",
    "--entity=PurchaseOrder",
    "--label",
    "采购单",
    "--permission-prefix",
    "procurement",
    "--dry-run",
    "--force",
  ]);
  assert.equal(parsed.help, false);
  assert.equal(parsed.domain, "purchase-orders");
  assert.equal(parsed.entity, "PurchaseOrder");
  assert.equal(parsed.label, "采购单");
  assert.equal(parsed.permissionPrefix, "procurement");
  assert.equal(parsed.groupName, "采购单管理");
  assert.equal(parsed.groupIcon, "category");
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.force, true);

  assert.throws(
    () => parseArguments(["--domain", "BadDomain", "--entity", "Order", "--label", "订单"]),
    /--domain 必须以小写字母开头/,
  );
  assert.throws(
    () => parseArguments(["--domain", "orders", "--entity", "order", "--label", "订单"]),
    /--entity 必须是 PascalCase/,
  );
  assert.throws(
    () => parseArguments(["--domain", "orders", "--entity", "Order", "--label", "订'单"]),
    /--label 不能包含引号/,
  );
  assert.throws(
    () =>
      parseArguments([
        "--domain",
        "orders",
        "--entity",
        "Order",
        "--label",
        "订单",
        "--permission-prefix",
        "Bad-Prefix",
      ]),
    /--permission-prefix 必须以小写字母开头/,
  );
  assert.throws(
    () => parseArguments(["--unknown", "value"]),
    /未知参数/,
  );
});

test("deriveFeatureContext derives all placeholders, reads .arc-project.json, and orders UTC migrations", () => {
  const target = createTempTarget();
  writeFileSync(
    join(target, ".arc-project.json"),
    JSON.stringify(
      {
        schemaVersion: 2,
        project: {
          slug: "erp-suite",
          permissionPrefix: "procurement",
        },
      },
      null,
      2,
    ) + "\n",
  );

  const context = deriveFeatureContext(
    {
      domain: "purchase-orders",
      entity: "PurchaseOrder",
      label: "采购单",
      target,
    },
    new Date("2026-12-31T23:59:59Z"),
  );

  assert.equal(context.permissionPrefix, "procurement");
  assert.equal(context.placeholders.DOMAIN_DIR, "purchase-orders");
  assert.equal(context.placeholders.ROUTE_PATH, "purchase-orders");
  assert.equal(context.placeholders.MODULE_NAME, "purchase_orders");
  assert.equal(context.placeholders.TABLE_NAME, "purchase_orders");
  assert.equal(context.placeholders.PERMISSION_MODULE, "purchase_orders");
  assert.equal(context.placeholders.RESOURCE_NAME, "purchase_order");
  assert.equal(context.placeholders.FILE_NAME, "purchase-order");
  assert.equal(context.placeholders.READ_PERMISSION_TYPE, "PurchaseOrderRead");
  assert.equal(context.placeholders.WRITE_PERMISSION_TYPE, "PurchaseOrderWrite");
  assert.equal(context.placeholders.PERMISSION_CONST, "PURCHASE_ORDER_PERMISSIONS");
  assert.equal(context.placeholders.ROUTE_ACCESS_CONST, "PURCHASE_ORDER_ROUTE_ACCESS");
  assert.equal(context.placeholders.ROUTES_CONST, "PURCHASE_ORDER_ROUTES");
  assert.equal(context.placeholders.TABLE_MIGRATION_TIMESTAMP, "20261231235959");
  assert.equal(context.placeholders.PERMISSION_MIGRATION_TIMESTAMP, "20270101000000");
  assert.ok(
    context.placeholders.TABLE_MIGRATION_TIMESTAMP <
      context.placeholders.PERMISSION_MIGRATION_TIMESTAMP,
  );

  const emptyTarget = createTempTarget();
  assert.throws(
    () =>
      deriveFeatureContext({
        domain: "invoices",
        entity: "Invoice",
        label: "发票",
        target: emptyTarget,
      }),
    /请显式传入 --permission-prefix/,
  );
});

test("scaffoldFeature --dry-run plans all 13 files without writing to disk", () => {
  const target = createTempTarget();
  const result = scaffoldFeature(
    {
      domain: "invoices",
      entity: "Invoice",
      label: "发票",
      permissionPrefix: "billing",
      target,
      dryRun: true,
    },
    { now: new Date("2026-08-15T10:20:30Z") },
  );

  assert.equal(result.dryRun, true);
  assert.equal(result.files.length, 13);
  for (const file of result.files) {
    assert.equal(existsSync(file.absolutePath), false);
  }
  assert.match(result.manualChecklist, /backend\/src\/handlers\/mod\.rs/);
  assert.match(result.manualChecklist, /backend\/src\/services\/mod\.rs/);
  assert.match(result.manualChecklist, /backend\/src\/repositories\/mod\.rs/);
  assert.match(result.manualChecklist, /backend\/src\/permissions\.rs/);
  assert.match(result.manualChecklist, /backend\/src\/models\.rs/);
  assert.match(result.manualChecklist, /backend\/src\/openapi\.rs/);
  assert.match(result.manualChecklist, /API_ROUTE_CONTRACT/);
  assert.match(result.manualChecklist, /frontend\/src\/app\/app\.routes\.ts/);
  assert.match(result.manualChecklist, /app\.navigation\.ts/);
  assert.match(result.manualChecklist, /cd frontend && npm run generate:api:all/);
});

test("scaffoldFeature generates 13 valid files with zero leftover placeholders", () => {
  const target = createTempTarget();
  const now = new Date("2026-08-15T10:20:30Z");
  const result = scaffoldFeature(
    {
      domain: "invoices",
      entity: "Invoice",
      label: "发票",
      permissionPrefix: "billing",
      groupName: "计费中心",
      groupIcon: "receipt_long",
      target,
    },
    { now },
  );

  assert.equal(result.dryRun, false);
  assert.equal(result.files.length, 13);

  const relativePaths = result.files.map((file) => file.relativePath).sort();
  assert.deepEqual(relativePaths, [
    "backend/migrations/20260815102030_create_invoices.sql",
    "backend/migrations/20260815102031_add_billing_invoice_permissions.sql",
    "backend/src/handlers/invoices.rs",
    "backend/src/permissions/invoices.rs",
    "backend/src/repositories/invoices.rs",
    "backend/src/services/invoices.rs",
    "backend/tests/invoices_flow.rs",
    "frontend/src/app/features/invoices/data-access/invoice-api.service.spec.ts",
    "frontend/src/app/features/invoices/data-access/invoice-api.service.ts",
    "frontend/src/app/features/invoices/invoice.permissions.ts",
    "frontend/src/app/features/invoices/invoice.routes.ts",
    "frontend/src/app/features/invoices/models/invoice.model.ts",
    "frontend/src/app/features/invoices/pages/invoice-list.page.ts",
  ]);

  for (const file of result.files) {
    assert.equal(existsSync(file.absolutePath), true);
    const written = readFileSync(file.absolutePath, "utf8");
    assert.equal(
      hasUnresolvedTemplateMarkers(written, file.language),
      false,
      `${file.relativePath} should not contain unresolved template markers`,
    );
    if (file.language === "sql") {
      assert.doesNotThrow(() => validateSql(written));
    } else if (file.language === "typescript") {
      assert.doesNotThrow(() =>
        validateTypescript(written, file.relativePath, typescript),
      );
    }
  }

  const pageContent = readFileSync(
    join(target, "frontend/src/app/features/invoices/pages/invoice-list.page.ts"),
    "utf8",
  );
  assert.match(pageContent, /export class InvoiceListPage/);
  assert.match(pageContent, /title="发票管理"/);
  assert.match(pageContent, /\[count\]="hasLoaded\(\) && !error\(\) \? total\(\) : null"/);
  assert.match(pageContent, /<app-list-toolbar/);
  assert.match(pageContent, /\bappButton\b/);
  assert.match(pageContent, /class="data-table responsive-rows"/);
  assert.doesNotMatch(
    pageContent,
    /\b(?:btn-primary|btn-outline|btn-danger|row-btn|reset-filters|filter-count|filter-right)\b/,
  );
  assertToolbarInsideTableCard(pageContent);
  assert.throws(
    () => assertToolbarInsideTableCard('<div class="table-card"></div><app-list-toolbar />'),
    /inside <div class="table-card">/,
    "toolbar moved after .table-card must be rejected",
  );
  assert.throws(
    () =>
      assertToolbarInsideTableCard(
        '<div class="table-card"><div class="inner"></div></div><app-list-toolbar />',
      ),
    /inside <div class="table-card">/,
    "toolbar moved after nested .table-card must be rejected",
  );
  assert.throws(
    () => assertToolbarInsideTableCard("<app-list-toolbar />"),
    /must contain <div class="table-card">/,
    "missing .table-card container must be rejected",
  );
  assert.match(pageContent, /\{\{ item\.name \}\}/);

  const permSql = readFileSync(
    join(target, "backend/migrations/20260815102031_add_billing_invoice_permissions.sql"),
    "utf8",
  );
  assert.match(permSql, /'billing:invoice:read'/);
  assert.match(permSql, /'billing:invoice:write'/);
  assert.match(permSql, /'计费中心'/);
  assert.match(permSql, /'receipt_long'/);
});

test("scaffoldFeature refuses to overwrite existing files unless --force is passed", () => {
  const target = createTempTarget();
  const existingPath = join(target, "backend/src/handlers/invoices.rs");
  mkdirSync(dirname(existingPath), { recursive: true });
  writeFileSync(existingPath, "// custom handler\n");

  const options = {
    domain: "invoices",
    entity: "Invoice",
    label: "发票",
    permissionPrefix: "billing",
    target,
  };
  const now = new Date("2026-08-15T10:20:30Z");

  assert.throws(
    () => scaffoldFeature(options, { now }),
    /目标文件已存在，拒绝覆盖/,
  );
  assert.equal(readFileSync(existingPath, "utf8"), "// custom handler\n");
  assert.equal(
    existsSync(join(target, "backend/src/services/invoices.rs")),
    false,
    "conflict should abort before writing any sibling file",
  );

  const forced = scaffoldFeature({ ...options, force: true }, { now });
  assert.deepEqual(forced.overwritten, ["backend/src/handlers/invoices.rs"]);
  assert.match(
    readFileSync(existingPath, "utf8"),
    /RequirePermission<InvoiceRead>/,
  );
});

test("scaffold-feature.sh CLI executes --dry-run successfully", () => {
  const target = createTempTarget();
  const stdout = execFileSync(
    SHELL_SCRIPT,
    [
      "--domain",
      "invoices",
      "--entity",
      "Invoice",
      "--label",
      "发票",
      "--permission-prefix",
      "billing",
      "--target",
      target,
      "--dry-run",
    ],
    { encoding: "utf8" },
  );

  assert.match(stdout, /演练预览 \(--dry-run，未写入文件\)/);
  assert.match(stdout, /文件清单 \(13 个\):/);
  assert.match(stdout, /backend\/src\/handlers\/invoices\.rs/);
  assert.match(stdout, /frontend\/src\/app\/features\/invoices\/pages\/invoice-list\.page\.ts/);
  assert.match(stdout, /手工装配清单/);
});

test("scaffoldFeature allocates unique strictly increasing SQLx migration versions across same-second, adjacent-second, and existing migrations", () => {
  const sameSecondTarget = createTempTarget();
  const sameNow = new Date(Date.UTC(2026, 11, 18, 0, 0, 0));
  const firstSame = scaffoldFeature(
    {
      domain: "invoices",
      entity: "Invoice",
      label: "发票",
      permissionPrefix: "billing",
      target: sameSecondTarget,
    },
    { now: sameNow },
  );
  const secondSame = scaffoldFeature(
    {
      domain: "payments",
      entity: "Payment",
      label: "付款",
      permissionPrefix: "billing",
      target: sameSecondTarget,
    },
    { now: sameNow },
  );
  const sameSqlPaths = [...firstSame.files, ...secondSame.files]
    .filter((file) => file.relativePath.endsWith(".sql"))
    .map((file) => file.relativePath);
  assert.deepEqual(sameSqlPaths, [
    "backend/migrations/20261218000000_create_invoices.sql",
    "backend/migrations/20261218000001_add_billing_invoice_permissions.sql",
    "backend/migrations/20261218000002_create_payments.sql",
    "backend/migrations/20261218000003_add_billing_payment_permissions.sql",
  ]);

  const adjacentTarget = createTempTarget();
  const firstAdj = scaffoldFeature(
    {
      domain: "invoices",
      entity: "Invoice",
      label: "发票",
      permissionPrefix: "billing",
      target: adjacentTarget,
    },
    { now: new Date(Date.UTC(2026, 11, 18, 0, 0, 0)) },
  );
  const secondAdj = scaffoldFeature(
    {
      domain: "payments",
      entity: "Payment",
      label: "付款",
      permissionPrefix: "billing",
      target: adjacentTarget,
    },
    { now: new Date(Date.UTC(2026, 11, 18, 0, 0, 1)) },
  );
  const adjSqlPaths = [...firstAdj.files, ...secondAdj.files]
    .filter((file) => file.relativePath.endsWith(".sql"))
    .map((file) => file.relativePath);
  assert.deepEqual(adjSqlPaths, [
    "backend/migrations/20261218000000_create_invoices.sql",
    "backend/migrations/20261218000001_add_billing_invoice_permissions.sql",
    "backend/migrations/20261218000002_create_payments.sql",
    "backend/migrations/20261218000003_add_billing_payment_permissions.sql",
  ]);

  const prePopulatedTarget = createTempTarget();
  const migrationsDir = join(prePopulatedTarget, "backend", "migrations");
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(join(migrationsDir, "0001_init.sql"), "SELECT 1;\n");
  writeFileSync(join(migrationsDir, "20261218000005_existing.sql"), "SELECT 1;\n");
  writeFileSync(join(migrationsDir, "20269999999999_non_calendar.sql"), "SELECT 1;\n");

  const nextModule = scaffoldFeature(
    {
      domain: "refunds",
      entity: "Refund",
      label: "退款",
      permissionPrefix: "billing",
      target: prePopulatedTarget,
    },
    { now: new Date(Date.UTC(2026, 11, 18, 0, 0, 0)) },
  );
  const nextSqlPaths = nextModule.files
    .filter((file) => file.relativePath.endsWith(".sql"))
    .map((file) => file.relativePath);
  assert.deepEqual(nextSqlPaths, [
    "backend/migrations/20261218000006_create_refunds.sql",
    "backend/migrations/20261218000007_add_billing_refund_permissions.sql",
  ]);
});
