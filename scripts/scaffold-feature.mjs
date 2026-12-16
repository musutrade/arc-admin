#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractPlaceholders,
  hasUnresolvedTemplateMarkers,
  renderTemplate,
} from "./check-templates.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), "..");
const DEFAULT_TEMPLATE_DIR = join(REPO_ROOT, "templates");
const PROJECT_FILE = ".arc-project.json";

const HELP = `用法:
  ./scripts/scaffold-feature.sh \\
    --domain invoices \\
    --entity Invoice \\
    --label 发票 \\
    [--permission-prefix billing] \\
    [--group-name 发票管理] \\
    [--group-icon category] \\
    [--target <目录>] \\
    [--dry-run] \\
    [--force]

必填参数:
  --domain             复数业务域标识（kebab-case 或 snake_case，例如 invoices、purchase-orders）
  --entity             PascalCase 实体名称（例如 Invoice、PurchaseOrder）
  --label              简体中文实体名称（例如 发票、采购单）

可选参数:
  --permission-prefix  业务权限前缀（默认读取 .arc-project.json 中的 permissionPrefix）
  --group-name         权限分组中文名称（默认 <label>管理）
  --group-icon         权限分组 Material Symbols 图标名（默认 category）
  --target             输出目标仓库根目录（默认当前仓库根，供测试使用）
  --dry-run            仅预览将生成的文件与装配清单，不写入磁盘
  --force              允许覆盖已存在的目标文件
  -h, --help           显示帮助
`;

const VALUE_OPTIONS = new Map([
  ["--domain", "domain"],
  ["--entity", "entity"],
  ["--label", "label"],
  ["--permission-prefix", "permissionPrefix"],
  ["--group-name", "groupName"],
  ["--group-icon", "groupIcon"],
  ["--target", "target"],
]);

const FLAG_OPTIONS = new Map([
  ["--dry-run", "dryRun"],
  ["--force", "force"],
]);

function fail(message) {
  throw new Error(message);
}

function normalizedText(value, option, maximumLength) {
  const normalized = value?.trim();
  if (!normalized) {
    fail(`${option} 不能为空`);
  }
  if (normalized.includes("\n") || normalized.includes("\r")) {
    fail(`${option} 不能包含换行符`);
  }
  if (normalized.includes("{{") || normalized.includes("}}")) {
    fail(`${option} 不能包含模板占位符标记`);
  }
  if ([...normalized].length > maximumLength) {
    fail(`${option} 最多允许 ${maximumLength} 个字符`);
  }
  return normalized;
}

function validateSafeLabel(value, option, maximumLength) {
  const normalized = normalizedText(value, option, maximumLength);
  if (/['"\\`]/.test(normalized)) {
    fail(`${option} 不能包含引号、反斜杠或反引号`);
  }
  return normalized;
}

function validatePermissionPrefix(value, option = "--permission-prefix") {
  const normalized = normalizedText(value, option, 32);
  if (!/^[a-z][a-z0-9_]*$/.test(normalized)) {
    fail(
      `${option} 必须以小写字母开头，且只能包含小写字母、数字和下划线`,
    );
  }
  return normalized;
}

export function pascalToSnake(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

export function formatUtcTimestamp(date) {
  const pad = (number) => String(number).padStart(2, "0");
  return (
    String(date.getUTCFullYear()) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

export function parseArguments(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    return { help: true };
  }

  const values = {};
  const flags = { dryRun: false, force: false };

  for (let index = 0; index < argv.length; index += 1) {
    const rawArg = argv[index];
    if (FLAG_OPTIONS.has(rawArg)) {
      flags[FLAG_OPTIONS.get(rawArg)] = true;
      continue;
    }

    let option = rawArg;
    let value;
    const equalsIndex = rawArg.indexOf("=");
    if (equalsIndex > 0) {
      option = rawArg.slice(0, equalsIndex);
      value = rawArg.slice(equalsIndex + 1);
    }

    const key = VALUE_OPTIONS.get(option);
    if (!key) {
      fail(`未知参数: ${rawArg}`);
    }
    if (value === undefined) {
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        fail(`${option} 缺少参数值`);
      }
      index += 1;
    }
    if (values[key] !== undefined) {
      fail(`${option} 不能重复指定`);
    }
    values[key] = value;
  }

  const domain = normalizedText(values.domain, "--domain", 64);
  if (!/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/.test(domain)) {
    fail(
      "--domain 必须以小写字母开头，且只能包含小写字母、数字和单个连字符或下划线",
    );
  }

  const entity = normalizedText(values.entity, "--entity", 64);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(entity)) {
    fail("--entity 必须是 PascalCase 标识符（以大写字母开头，仅含字母与数字）");
  }

  const label = validateSafeLabel(values.label, "--label", 32);
  const permissionPrefix =
    values.permissionPrefix !== undefined
      ? validatePermissionPrefix(values.permissionPrefix)
      : undefined;
  const groupName = validateSafeLabel(
    values.groupName ?? `${label}管理`,
    "--group-name",
    32,
  );
  const groupIcon = normalizedText(values.groupIcon ?? "category", "--group-icon", 48);
  if (!/^[a-z][a-z0-9_]*$/.test(groupIcon)) {
    fail("--group-icon 必须以小写字母开头，且只能包含小写字母、数字和下划线");
  }

  const target =
    values.target !== undefined
      ? resolve(normalizedText(values.target, "--target", 512))
      : REPO_ROOT;

  return {
    help: false,
    domain,
    entity,
    label,
    permissionPrefix,
    groupName,
    groupIcon,
    target,
    dryRun: flags.dryRun,
    force: flags.force,
  };
}

export function readProjectPermissionPrefix(targetRoot) {
  const projectFilePath = join(targetRoot, PROJECT_FILE);
  if (!existsSync(projectFilePath)) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(projectFilePath, "utf8"));
  } catch (error) {
    fail(
      `${PROJECT_FILE} 解析失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const candidate =
    parsed?.project?.permissionPrefix ?? parsed?.permissionPrefix;
  if (typeof candidate !== "string" || candidate.trim().length === 0) {
    return null;
  }
  return validatePermissionPrefix(candidate, `${PROJECT_FILE}.permissionPrefix`);
}

export function deriveFeatureContext(options, now = new Date()) {
  const targetRoot = resolve(options.target ?? REPO_ROOT);
  const permissionPrefix =
    options.permissionPrefix ?? readProjectPermissionPrefix(targetRoot);
  if (!permissionPrefix) {
    fail(
      `未提供 --permission-prefix，且 ${PROJECT_FILE} 中未配置 permissionPrefix；请显式传入 --permission-prefix <前缀>`,
    );
  }

  const domainKebab = options.domain.replace(/_/g, "-");
  const domainSnake = options.domain.replace(/-/g, "_");
  const resourceName = pascalToSnake(options.entity);
  const fileName = resourceName.replace(/_/g, "-");
  const entityUpper = resourceName.toUpperCase();
  const tableTimestamp = formatUtcTimestamp(now);
  const permissionTimestamp = formatUtcTimestamp(new Date(now.getTime() + 1000));

  const placeholders = {
    DOMAIN_DIR: domainKebab,
    ROUTE_PATH: domainKebab,
    MODULE_NAME: domainSnake,
    TABLE_NAME: domainSnake,
    PERMISSION_MODULE: domainSnake,
    ENTITY_NAME: options.entity,
    ENTITY_LABEL: options.label,
    RESOURCE_NAME: resourceName,
    RESOURCE_LABEL: options.label,
    FILE_NAME: fileName,
    PERMISSION_PREFIX: permissionPrefix,
    READ_PERMISSION_TYPE: `${options.entity}Read`,
    WRITE_PERMISSION_TYPE: `${options.entity}Write`,
    PERMISSION_CONST: `${entityUpper}_PERMISSIONS`,
    ROUTE_ACCESS_CONST: `${entityUpper}_ROUTE_ACCESS`,
    ROUTES_CONST: `${entityUpper}_ROUTES`,
    GROUP_NAME: options.groupName ?? `${options.label}管理`,
    GROUP_ICON: options.groupIcon ?? "category",
    TABLE_MIGRATION_TIMESTAMP: tableTimestamp,
    PERMISSION_MIGRATION_TIMESTAMP: permissionTimestamp,
  };

  return {
    targetRoot,
    domain: options.domain,
    domainKebab,
    domainSnake,
    entity: options.entity,
    label: options.label,
    fileName,
    resourceName,
    permissionPrefix,
    groupName: placeholders.GROUP_NAME,
    groupIcon: placeholders.GROUP_ICON,
    tableTimestamp,
    permissionTimestamp,
    placeholders,
  };
}

function pickValues(source, allValues, label) {
  const requiredNames = extractPlaceholders(source);
  const selected = {};
  for (const name of requiredNames) {
    if (allValues[name] === undefined) {
      fail(`${label}: 脚手架未推导占位符 ${name}`);
    }
    selected[name] = allValues[name];
  }
  return selected;
}

function assertPathWithinRoot(targetRoot, relativePath) {
  if (
    relativePath.startsWith("/") ||
    relativePath.includes("\\") ||
    relativePath.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    fail(`非法的目标路径: ${relativePath}`);
  }
  const absolutePath = resolve(targetRoot, relativePath);
  const rel = relative(targetRoot, absolutePath);
  if (rel.startsWith("..") || rel.includes(`..${sep}`) || rel === "") {
    fail(`目标路径越界: ${relativePath}`);
  }
  return absolutePath;
}

export function planScaffold(options, config = {}) {
  const templateDir = resolve(config.templateDir ?? DEFAULT_TEMPLATE_DIR);
  const manifestPath = resolve(
    config.manifestPath ?? join(templateDir, "manifest.json"),
  );
  const now = config.now ?? new Date();
  const context = deriveFeatureContext(options, now);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.templates)) {
    fail("templates/manifest.json 必须是 schemaVersion 1 并包含 templates 数组");
  }

  const files = manifest.templates.map((entry) => {
    if (typeof entry.targetPath !== "string" || entry.targetPath.length === 0) {
      fail(`${entry.file}: manifest 缺少 targetPath 元数据`);
    }
    const targetValues = pickValues(
      entry.targetPath,
      context.placeholders,
      `${entry.file} targetPath`,
    );
    const relativePath = renderTemplate(entry.targetPath, targetValues);
    const absolutePath = assertPathWithinRoot(context.targetRoot, relativePath);

    const templateSource = readFileSync(join(templateDir, entry.file), "utf8");
    const contentValues = pickValues(
      templateSource,
      context.placeholders,
      entry.file,
    );
    const content = renderTemplate(templateSource, contentValues);
    if (hasUnresolvedTemplateMarkers(content, entry.language)) {
      fail(`${entry.file}: 渲染后存在未解析的模板标记`);
    }

    return {
      templateFile: entry.file,
      language: entry.language,
      relativePath,
      absolutePath,
      content,
      exists: existsSync(absolutePath),
    };
  });

  return {
    context,
    files,
    manualChecklist: formatManualChecklist(context),
  };
}

export function scaffoldFeature(options, config = {}) {
  const plan = planScaffold(options, config);
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);

  const conflicts = plan.files
    .filter((file) => file.exists)
    .map((file) => file.relativePath);
  if (!dryRun && !force && conflicts.length > 0) {
    fail(
      `目标文件已存在，拒绝覆盖（如需覆盖请显式传入 --force）:\n- ${conflicts.join("\n- ")}`,
    );
  }

  if (!dryRun) {
    for (const file of plan.files) {
      mkdirSync(dirname(file.absolutePath), { recursive: true });
      writeFileSync(file.absolutePath, file.content, "utf8");
    }
  }

  return {
    ...plan,
    dryRun,
    overwritten: !dryRun && force ? conflicts : [],
  };
}

export function formatManualChecklist(context) {
  const p = context.placeholders;
  return [
    "手工装配清单（请按顺序完成接线与契约同步）:",
    `  1. backend/src/models.rs`,
    `     新增 ${p.ENTITY_NAME}Row、Create${p.ENTITY_NAME}Request、Update${p.ENTITY_NAME}Request、${p.ENTITY_NAME}Query、${p.ENTITY_NAME}Response、Page${p.ENTITY_NAME} 及 From<${p.ENTITY_NAME}Row> 转换`,
    `  2. backend/src/permissions.rs`,
    `     增加: pub mod ${p.PERMISSION_MODULE};`,
    `  3. backend/src/repositories/mod.rs`,
    `     增加: pub mod ${p.MODULE_NAME};`,
    `  4. backend/src/services/mod.rs`,
    `     增加: pub mod ${p.MODULE_NAME};`,
    `  5. backend/src/handlers/mod.rs`,
    `     增加: pub mod ${p.MODULE_NAME};`,
    `  6. backend/src/openapi.rs`,
    `     登记 #[utoipa::path]（/api/v1/${p.ROUTE_PATH} 与 /api/v1/${p.ROUTE_PATH}/{id}）及 DTO Schema`,
    `  7. backend/src/lib.rs`,
    `     在 API_ROUTE_CONTRACT 与 build_router 注册 "/api/v1/${p.ROUTE_PATH}" (get, post) 与 "/api/v1/${p.ROUTE_PATH}/{id}" (get, put, delete)`,
    `  8. frontend/src/app/app.routes.ts`,
    `     在 LayoutComponent children 下挂载 path: '${p.ROUTE_PATH}'（loadChildren: () => import('./features/${p.DOMAIN_DIR}/${p.FILE_NAME}.routes').then((m) => m.${p.ROUTES_CONST})）`,
    `  9. frontend/src/app/app.navigation.ts`,
    `     引入 ${p.ROUTE_ACCESS_CONST} 并登记 ROUTE_ACCESS 与 APP_NAVIGATION 菜单项（${p.ENTITY_LABEL}管理）`,
    ` 10. 同步 OpenAPI 契约与前端客户端:`,
    `     cd frontend && npm run generate:api:all`,
  ].join("\n");
}

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(HELP);
      return;
    }

    const result = scaffoldFeature(options);
    const modeLabel = result.dryRun ? "演练预览 (--dry-run，未写入文件)" : "已生成业务域骨架";
    console.log(
      `${modeLabel}: ${result.context.label} (${result.context.entity}, domain=${result.context.domainKebab}, prefix=${result.context.permissionPrefix})`,
    );
    console.log(`文件清单 (${result.files.length} 个):`);
    for (const file of result.files) {
      const status = file.exists
        ? result.dryRun
          ? " [已存在]"
          : " [已覆盖]"
        : " [新建]";
      console.log(`  - ${file.relativePath}${status}`);
    }
    console.log("");
    console.log(result.manualChecklist);
  } catch (error) {
    console.error(
      `脚手架执行失败: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  main();
}
