#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_FILE = ".arc-project.json";
const VERSION_PATTERN = /^v\d+\.\d+\.\d+(-dev)?$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const CANONICAL_FRAMEWORK_ORIGIN =
  /(?:^|[/:])[^/]+\/arc-admin(?:-starter)?(?:\.git)?$/i;

const OPTION_KEYS = new Map([
  ["--target", "target"],
  ["--slug", "slug"],
  ["--title", "title"],
  ["--short-name", "shortName"],
  ["--database", "database"],
  ["--permission-prefix", "permissionPrefix"],
  ["--framework-version", "frameworkVersion"],
  ["--api-base-url", "apiBaseUrl"],
]);

const HELP = `用法:
  ./scripts/adopt-project.sh \\
    --target /path/to/project \\
    --slug acme-portal \\
    --title "Acme 后台" \\
    --database acme_portal \\
    --permission-prefix acme \\
    [--short-name "Acme 后台"] \\
    [--framework-version v2.3.0] \\
    [--api-base-url /api/v1] \\
    [--dry-run]

必填参数:
  --target             目标业务仓库目录路径
  --slug               项目标识，小写字母、数字和连字符
  --title              用户可见的产品名称
  --database           PostgreSQL 数据库名称
  --permission-prefix  业务权限前缀，小写字母开头，仅含小写字母、数字和下划线

可选参数:
  --short-name         侧栏使用的产品简称，默认与 title 相同
  --framework-version  登记的框架版本（vX.Y.Z 或 vX.Y.Z-dev）；默认优先读取目标仓库 FRAMEWORK_VERSION，否则回退框架源仓库
  --api-base-url       前端 API 基址，默认 /api/v1
  --dry-run            仅校验参数与环境并预览将写入的元数据，不写入文件
  -h, --help           显示帮助

该命令只为已有业务仓库写入 .arc-project.json，不修改业务代码、README、运行时配置或 .env 文件。
`;

function fail(message) {
  throw new Error(message);
}

function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function normalizedText(value, option, maximumLength) {
  if (typeof value !== "string") {
    fail(`${option} 不能为空`);
  }
  if (CONTROL_CHARACTERS.test(value)) {
    fail(`${option} 不能包含控制字符`);
  }
  const normalized = value.trim();
  if (!normalized) {
    fail(`${option} 不能为空`);
  }
  if ([...normalized].length > maximumLength) {
    fail(`${option} 最多允许 ${maximumLength} 个字符`);
  }
  return normalized;
}

function normalizeApiBaseUrl(value) {
  const normalized = normalizedText(value, "--api-base-url", 200).replace(
    /\/+$/,
    "",
  );
  if (!normalized) {
    return "/";
  }
  if (normalized.startsWith("/")) {
    if (normalized.startsWith("//") || /[\s\\?#]/.test(normalized)) {
      fail("--api-base-url 必须以单斜杠开头，且不能包含空白、反斜杠、查询参数或片段");
    }
    return normalized;
  }

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    fail("--api-base-url 必须是以 / 开头的路径或有效的 HTTP(S) URL");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    fail("--api-base-url 仅支持 HTTP(S) URL");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    fail("--api-base-url 不能包含凭据、查询参数或片段");
  }
  return normalized;
}

export function parseArguments(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    return { help: true };
  }

  const values = {};
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "--dry-run") {
      if (dryRun) {
        fail("--dry-run 不能重复指定");
      }
      dryRun = true;
      continue;
    }
    const key = OPTION_KEYS.get(option);
    if (!key) {
      fail(`未知参数: ${option ?? "(空)"}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      fail(`${option} 缺少参数值`);
    }
    if (values[key] !== undefined) {
      fail(`${option} 不能重复指定`);
    }
    values[key] = value;
    index += 1;
  }

  const target = normalizedText(values.target, "--target", 4096);
  const slug = normalizedText(values.slug, "--slug", 63);
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) {
    fail("--slug 必须以小写字母开头，并且只能包含小写字母、数字和单个连字符");
  }

  const title = normalizedText(values.title, "--title", 80);
  const shortName = normalizedText(
    values.shortName ?? title,
    "--short-name",
    24,
  );

  const database = normalizedText(values.database, "--database", 63);
  if (!/^[a-z][a-z0-9_]*$/.test(database)) {
    fail("--database 必须以小写字母开头，并且只能包含小写字母、数字和下划线");
  }

  const permissionPrefix = normalizedText(
    values.permissionPrefix,
    "--permission-prefix",
    32,
  );
  if (!/^[a-z][a-z0-9_]*$/.test(permissionPrefix)) {
    fail(
      "--permission-prefix 必须以小写字母开头，并且只能包含小写字母、数字和下划线",
    );
  }

  let frameworkVersion;
  if (values.frameworkVersion !== undefined) {
    frameworkVersion = normalizedText(
      values.frameworkVersion,
      "--framework-version",
      32,
    );
    if (!VERSION_PATTERN.test(frameworkVersion)) {
      fail("--framework-version 必须是 vX.Y.Z 或 vX.Y.Z-dev 格式");
    }
  }

  const apiBaseUrl = normalizeApiBaseUrl(values.apiBaseUrl ?? "/api/v1");

  return {
    help: false,
    dryRun,
    target,
    slug,
    title,
    shortName,
    database,
    permissionPrefix,
    frameworkVersion,
    apiBaseUrl,
  };
}

function resolveFrameworkVersion(sourceRoot, targetRoot, explicitVersion) {
  if (explicitVersion !== undefined) {
    const version = normalizedText(explicitVersion, "--framework-version", 32);
    if (!VERSION_PATTERN.test(version)) {
      fail("--framework-version 必须是 vX.Y.Z 或 vX.Y.Z-dev 格式");
    }
    return version;
  }

  const targetVersionPath = join(targetRoot, "FRAMEWORK_VERSION");
  if (existsSync(targetVersionPath)) {
    const version = readFileSync(targetVersionPath, "utf8").trim();
    if (!VERSION_PATTERN.test(version)) {
      fail("目标仓库的 FRAMEWORK_VERSION 必须是 vX.Y.Z 或 vX.Y.Z-dev 格式");
    }
    return version;
  }

  const sourceVersionPath = join(sourceRoot, "FRAMEWORK_VERSION");
  if (!existsSync(sourceVersionPath)) {
    fail("无法读取 FRAMEWORK_VERSION，请通过 --framework-version 显式指定");
  }
  const version = readFileSync(sourceVersionPath, "utf8").trim();
  if (!VERSION_PATTERN.test(version)) {
    fail("框架源仓库的 FRAMEWORK_VERSION 必须是 vX.Y.Z 或 vX.Y.Z-dev 格式");
  }
  return version;
}

function assertSafeTarget(sourceRoot, targetRoot) {
  if (targetRoot === sourceRoot) {
    fail("不能在 arc-admin 框架源仓库执行项目登记");
  }
  if (!existsSync(join(targetRoot, ".git"))) {
    fail("目标目录不是 Git 仓库");
  }

  let origin = "";
  try {
    origin = git(targetRoot, ["remote", "get-url", "origin"]);
  } catch {
    // A local repository may not configure an origin remote yet.
  }
  if (CANONICAL_FRAMEWORK_ORIGIN.test(origin)) {
    fail("不能在 arc-admin 框架源仓库执行项目登记");
  }

  if (existsSync(join(targetRoot, PROJECT_FILE))) {
    fail(`目标仓库已经存在 ${PROJECT_FILE}`);
  }

  const status = git(targetRoot, [
    "status",
    "--porcelain",
    "--untracked-files=all",
  ]);
  if (status) {
    fail("目标仓库工作区必须干净");
  }
}

export function adoptProject(sourceRoot, options) {
  const resolvedSourceRoot = resolve(sourceRoot);
  const targetRoot = resolve(options.target);
  assertSafeTarget(resolvedSourceRoot, targetRoot);

  const version = resolveFrameworkVersion(
    resolvedSourceRoot,
    targetRoot,
    options.frameworkVersion,
  );
  const shortName = options.shortName ?? options["short-name"] ?? options.title;
  const permissionPrefix =
    options.permissionPrefix ?? options["permission-prefix"];
  const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? "/api/v1");
  const dryRun = Boolean(options.dryRun);

  const metadata = {
    schemaVersion: 2,
    framework: { name: "arc-admin", version, initializedVersion: version },
    project: {
      slug: options.slug,
      title: options.title,
      shortName,
      database: options.database,
      permissionPrefix,
      apiBaseUrl,
    },
  };
  const projectFilePath = join(targetRoot, PROJECT_FILE);

  if (dryRun) {
    return {
      dryRun: true,
      targetRoot,
      version,
      projectFile: projectFilePath,
      metadata,
    };
  }

  writeFileSync(projectFilePath, `${JSON.stringify(metadata, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return {
    dryRun: false,
    targetRoot,
    version,
    projectFile: projectFilePath,
    metadata,
  };
}

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(HELP);
      return;
    }

    const sourceRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
    const result = adoptProject(sourceRoot, options);
    if (result.dryRun) {
      console.log(
        `项目登记预检通过（--dry-run，未写入文件）: ${options.title} (${options.slug})`,
      );
      console.log(`框架版本: ${result.version}`);
      console.log(`计划写入: ${result.projectFile}`);
      return;
    }
    console.log(`项目登记完成: ${options.title} (${options.slug})`);
    console.log(`框架版本: ${result.version}`);
    console.log(`已写入: ${result.projectFile}`);
  } catch (error) {
    console.error(
      `项目登记失败: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
