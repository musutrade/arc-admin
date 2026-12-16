#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SOURCE_ROOT = resolve(SCRIPT_DIR, "..");
const PROJECT_FILE = ".arc-project.json";
const MANIFEST_FILE = ".arc-framework/manifest.json";
const RELEASE_VERSION = /^v(\d+)\.(\d+)\.(\d+)$/;
const REQUIRED_UPDATE_PATHS = new Set(["FRAMEWORK_VERSION", MANIFEST_FILE]);
const HELP = `用法:
  <新版本模板>/scripts/upgrade-framework.sh [选项]

选项:
  --target <目录>       要升级的业务仓库，默认当前目录
  --check               只检查变更和冲突，不写入文件
  --accept <相对路径>   人工确认保留业务仓库中的该文件，可重复指定
  --skip-verify         跳过升级后的 doctor 和 verify --all（不推荐）
  -h, --help            显示帮助
`;

function fail(message) {
  throw new Error(message);
}

function git(root, args, { allowStatus = [] } = {}) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: null,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0 && !allowStatus.includes(result.status)) {
    const stderr = result.stderr?.toString("utf8").trim();
    fail(`git ${args.join(" ")} 执行失败${stderr ? `: ${stderr}` : ""}`);
  }
  return result;
}

function gitText(root, args) {
  return git(root, args).stdout.toString("utf8").trim();
}

function normalizeRelativePath(value, label = "路径") {
  if (typeof value !== "string" || !value.trim()) {
    fail(`${label}不能为空`);
  }
  const normalized = posix.normalize(value);
  if (
    normalized !== value ||
    normalized.startsWith("/") ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("\\")
  ) {
    fail(`${label}必须是安全的仓库相对路径: ${value}`);
  }
  return normalized;
}

function parseVersion(value, label) {
  const match = RELEASE_VERSION.exec(value);
  if (!match) {
    fail(`${label}必须是正式版本 vX.Y.Z，实际为 ${value || "(空)"}`);
  }
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return 0;
}

function parseArguments(argv) {
  const options = {
    targetRoot: process.cwd(),
    checkOnly: false,
    skipVerify: false,
    acceptPaths: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === "-h" || option === "--help") {
      return { help: true };
    }
    if (option === "--check") {
      options.checkOnly = true;
      continue;
    }
    if (option === "--skip-verify") {
      options.skipVerify = true;
      continue;
    }
    if (option === "--target" || option === "--accept") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        fail(`${option} 缺少参数值`);
      }
      index += 1;
      if (option === "--target") {
        options.targetRoot = resolve(value);
      } else {
        options.acceptPaths.push(normalizeRelativePath(value, "--accept "));
      }
      continue;
    }
    fail(`未知参数: ${option}`);
  }
  return { ...options, help: false };
}

function readJsonFile(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} 无法解析: ${error.message}`);
  }
}

function showFile(sourceRoot, ref, path) {
  return git(sourceRoot, ["show", `${ref}:${path}`]).stdout;
}

function readManifestAt(sourceRoot, ref) {
  let manifest;
  try {
    manifest = JSON.parse(
      showFile(sourceRoot, ref, MANIFEST_FILE).toString("utf8"),
    );
  } catch (error) {
    fail(
      `${ref} 缺少有效的 ${MANIFEST_FILE}；v1.1.0 是首个可自动升级基线: ${error.message}`,
    );
  }
  if (
    manifest.schemaVersion !== 1 ||
    manifest.framework !== "arc-admin" ||
    !Array.isArray(manifest.managedRoots) ||
    !Array.isArray(manifest.managedFiles)
  ) {
    fail(`${ref} 的框架升级清单无效`);
  }
  return {
    roots: manifest.managedRoots.map((path) => normalizeRelativePath(path)),
    files: new Set(
      manifest.managedFiles.map((path) => normalizeRelativePath(path)),
    ),
  };
}

function readTree(sourceRoot, ref) {
  const output = git(sourceRoot, ["ls-tree", "-r", "-z", ref]).stdout.toString(
    "utf8",
  );
  const entries = new Map();
  for (const record of output.split("\0")) {
    if (!record) {
      continue;
    }
    const match = /^(\d+)\s+(\w+)\s+([0-9a-f]+)\t(.+)$/.exec(record);
    if (!match || match[2] !== "blob") {
      continue;
    }
    entries.set(match[4], { mode: match[1], oid: match[3] });
  }
  return entries;
}

function frameworkTree(sourceRoot, ref) {
  const manifest = readManifestAt(sourceRoot, ref);
  const entries = readTree(sourceRoot, ref);
  const managedPaths = new Set(
    [...entries.keys()].filter(
      (path) =>
        manifest.files.has(path) ||
        manifest.roots.some(
          (root) => path === root || path.startsWith(`${root}/`),
        ),
    ),
  );
  return { entries, managedPaths };
}

function isText(buffer) {
  if (buffer.includes(0)) {
    return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

function buffersEqual(left, right) {
  return left.length === right.length && left.equals(right);
}

function mergeText(path, local, base, incoming) {
  const directory = mkdtempSync(join(tmpdir(), "arc-framework-merge-"));
  try {
    const localPath = join(directory, "local");
    const basePath = join(directory, "base");
    const incomingPath = join(directory, "incoming");
    writeFileSync(localPath, local);
    writeFileSync(basePath, base);
    writeFileSync(incomingPath, incoming);
    const result = git(
      directory,
      [
        "merge-file",
        "-p",
        "--diff3",
        "-L",
        `${path}（业务版本）`,
        "-L",
        `${path}（旧框架）`,
        "-L",
        `${path}（新框架）`,
        localPath,
        basePath,
        incomingPath,
      ],
      { allowStatus: [1] },
    );
    return result.status === 0 ? result.stdout : null;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function fileMode(entry) {
  if (entry.mode === "100755") {
    return 0o755;
  }
  if (entry.mode !== "100644") {
    fail(`不支持的 Git 文件模式 ${entry.mode}`);
  }
  return 0o644;
}

function sameExecutableMode(localMode, targetMode) {
  return Boolean(localMode & 0o111) === Boolean(targetMode & 0o111);
}

function localFile(path) {
  let fd;
  try {
    fd = openSync(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    if (error?.code === "ELOOP" || error?.code === "EISDIR") {
      return { unsupported: true };
    }
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      return { unsupported: true };
    }
    return { content: readFileSync(fd), mode: stat.mode, unsupported: false };
  } finally {
    closeSync(fd);
  }
}

function planUpgrade({ sourceRoot, targetRoot, fromRef, toRef, acceptPaths }) {
  const oldTree = frameworkTree(sourceRoot, fromRef);
  const newTree = frameworkTree(sourceRoot, toRef);
  const paths = [
    ...new Set([...oldTree.managedPaths, ...newTree.managedPaths]),
  ].sort();
  const changedPaths = new Set(
    paths.filter((path) => {
      const oldManaged = oldTree.managedPaths.has(path);
      const newManaged = newTree.managedPaths.has(path);
      const oldEntry = oldTree.entries.get(path);
      const newEntry = newTree.entries.get(path);
      if (oldManaged && !newManaged && newEntry) {
        return false;
      }
      return (
        !oldEntry ||
        !newEntry ||
        oldEntry.oid !== newEntry.oid ||
        oldEntry.mode !== newEntry.mode
      );
    }),
  );
  const accepted = new Set(acceptPaths);
  for (const path of accepted) {
    if (!changedPaths.has(path)) {
      fail(`--accept 指定的文件没有框架变更: ${path}`);
    }
    if (REQUIRED_UPDATE_PATHS.has(path)) {
      fail(`不能跳过升级机制关键文件: ${path}`);
    }
  }

  const writes = [];
  const mergedPaths = [];
  const deletes = [];
  const conflicts = [];
  let merged = 0;

  for (const path of paths) {
    if (!changedPaths.has(path) || accepted.has(path)) {
      continue;
    }
    const oldEntry = oldTree.entries.get(path);
    const newEntry = newTree.entries.get(path);
    const targetPath = join(targetRoot, path);
    const local = localFile(targetPath);
    if (local?.unsupported) {
      conflicts.push(`${path}（业务仓库中不是普通文件）`);
      continue;
    }

    if (!oldEntry && newEntry) {
      const targetMode = fileMode(newEntry);
      const incoming = showFile(sourceRoot, toRef, path);
      if (!local) {
        writes.push({ path, content: incoming, mode: targetMode });
      } else if (buffersEqual(local.content, incoming)) {
        if (!sameExecutableMode(local.mode, targetMode)) {
          writes.push({ path, content: local.content, mode: targetMode });
        }
      } else {
        conflicts.push(`${path}（业务仓库已存在同名文件）`);
      }
      continue;
    }

    if (oldEntry && !newEntry) {
      if (!local) {
        continue;
      }
      const base = showFile(sourceRoot, fromRef, path);
      if (buffersEqual(local.content, base)) {
        deletes.push(path);
      } else {
        conflicts.push(`${path}（框架已删除，但业务仓库修改过）`);
      }
      continue;
    }

    const targetMode = fileMode(newEntry);
    const base = showFile(sourceRoot, fromRef, path);
    const incoming = showFile(sourceRoot, toRef, path);
    if (!local) {
      conflicts.push(`${path}（框架已更新，但业务仓库删除了该文件）`);
      continue;
    }
    if (buffersEqual(local.content, incoming)) {
      if (!sameExecutableMode(local.mode, targetMode)) {
        writes.push({ path, content: local.content, mode: targetMode });
      }
      continue;
    }
    if (buffersEqual(local.content, base)) {
      writes.push({ path, content: incoming, mode: targetMode });
      continue;
    }
    if (buffersEqual(base, incoming)) {
      if (!sameExecutableMode(local.mode, targetMode)) {
        writes.push({ path, content: local.content, mode: targetMode });
      }
      continue;
    }
    if (isText(local.content) && isText(base) && isText(incoming)) {
      const content = mergeText(path, local.content, base, incoming);
      if (content) {
        if (
          !buffersEqual(local.content, content) ||
          !sameExecutableMode(local.mode, targetMode)
        ) {
          writes.push({ path, content, mode: targetMode });
          mergedPaths.push(path);
          merged += 1;
        }
        continue;
      }
    }
    conflicts.push(`${path}（框架与业务修改冲突）`);
  }

  return {
    writes,
    mergedPaths,
    deletes,
    conflicts,
    accepted: [...accepted],
    merged,
  };
}

function assertCleanTarget(targetRoot) {
  if (!existsSync(join(targetRoot, ".git"))) {
    fail("目标目录不是 Git 仓库");
  }
  const status = gitText(targetRoot, [
    "status",
    "--porcelain",
    "--untracked-files=all",
  ]);
  if (status) {
    fail("业务仓库必须保持干净；请先提交或处理现有变更");
  }
}

function resolveReleaseRef(sourceRoot, version, requireReleaseTag) {
  const ref = `refs/tags/${version}`;
  const commit = gitText(sourceRoot, [
    "rev-parse",
    "--verify",
    `${ref}^{commit}`,
  ]);
  if (requireReleaseTag) {
    const head = gitText(sourceRoot, ["rev-parse", "HEAD"]);
    if (head !== commit) {
      fail(`模板仓库必须检出目标标签 ${version}`);
    }
  }
  return ref;
}

function pruneEmptyParentDirs(targetRoot, relativePath) {
  const normalizedRoot = resolve(targetRoot);
  let currentDir = dirname(resolve(normalizedRoot, relativePath));
  while (
    currentDir !== normalizedRoot &&
    currentDir.startsWith(`${normalizedRoot}${sep}`)
  ) {
    if (!existsSync(currentDir)) {
      currentDir = dirname(currentDir);
      continue;
    }
    if (readdirSync(currentDir).length > 0) {
      break;
    }
    rmdirSync(currentDir);
    currentDir = dirname(currentDir);
  }
}

function applyPlan(targetRoot, plan, metadata, toVersion, now) {
  for (const path of plan.deletes) {
    unlinkSync(join(targetRoot, path));
    pruneEmptyParentDirs(targetRoot, path);
  }
  for (const file of plan.writes) {
    const targetPath = join(targetRoot, file.path);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, file.content);
    chmodSync(targetPath, file.mode);
  }

  metadata.schemaVersion = Math.max(Number(metadata.schemaVersion) || 1, 2);
  metadata.framework.initializedVersion ??= metadata.framework.version;
  metadata.framework.version = toVersion;
  metadata.framework.upgradedAt = now().toISOString();
  writeFileSync(
    join(targetRoot, PROJECT_FILE),
    `${JSON.stringify(metadata, null, 2)}\n`,
  );
}

function runVerification(targetRoot, commandRunner = spawnSync) {
  const doctor = commandRunner("harness-gate", ["doctor"], {
    cwd: targetRoot,
    stdio: "inherit",
  });
  if (doctor?.error?.code === "ENOENT") {
    fail(
      "升级内容已写入，但未检测到 harness-gate 命令；请先执行 ./scripts/install-gatehouse.sh 安装门禁工具，再运行 harness-gate doctor 与 harness-gate verify --all",
    );
  }
  if (doctor?.error) {
    fail(
      `升级内容已写入，但执行 harness-gate doctor 失败: ${doctor.error.message}`,
    );
  }
  if (doctor?.status !== 0) {
    fail("升级内容已写入，但 harness-gate doctor 未通过");
  }
  const verify = commandRunner("harness-gate", ["verify", "--all"], {
    cwd: targetRoot,
    stdio: "inherit",
  });
  if (verify?.error?.code === "ENOENT") {
    fail(
      "升级内容已写入，但未检测到 harness-gate 命令；请先执行 ./scripts/install-gatehouse.sh 安装门禁工具，再运行 harness-gate verify --all",
    );
  }
  if (verify?.error) {
    fail(
      `升级内容已写入，但执行 harness-gate verify --all 失败: ${verify.error.message}`,
    );
  }
  if (verify?.status !== 0) {
    fail("升级内容已写入，但 harness-gate verify --all 未通过");
  }
}

function buildReminders(touchedPaths) {
  const reminders = [];
  if (touchedPaths.has("frontend/package-lock.json")) {
    reminders.push(
      "本次升级变更了 frontend/package-lock.json，请同步前端依赖: cd frontend && npm ci",
    );
  }
  if (touchedPaths.has("scripts/install-gatehouse.sh")) {
    reminders.push(
      "本次升级变更了 scripts/install-gatehouse.sh，请重新安装门禁工具: ./scripts/install-gatehouse.sh",
    );
  }
  return reminders;
}

export function upgradeProject({
  sourceRoot = SOURCE_ROOT,
  targetRoot,
  checkOnly = false,
  skipVerify = false,
  acceptPaths = [],
  requireReleaseTag = true,
  commandRunner = spawnSync,
  now = () => new Date(),
}) {
  sourceRoot = resolve(sourceRoot);
  targetRoot = resolve(targetRoot);
  if (sourceRoot === targetRoot) {
    fail("升级目标不能是框架源仓库本身");
  }
  assertCleanTarget(targetRoot);

  const metadataPath = join(targetRoot, PROJECT_FILE);
  if (!existsSync(metadataPath)) {
    fail(`目标仓库缺少 ${PROJECT_FILE}，请先执行项目初始化`);
  }
  const metadata = readJsonFile(metadataPath, PROJECT_FILE);
  if (metadata.framework?.name !== "arc-admin" || !metadata.framework.version) {
    fail(`${PROJECT_FILE} 缺少有效的 arc-admin 框架版本`);
  }

  const toVersion = readFileSync(
    join(sourceRoot, "FRAMEWORK_VERSION"),
    "utf8",
  ).trim();
  const fromVersion = metadata.framework.version;
  const fromParsed = parseVersion(fromVersion, "业务仓库框架版本");
  const toParsed = parseVersion(toVersion, "模板仓库框架版本");
  const comparison = compareVersions(fromParsed, toParsed);
  if (comparison > 0) {
    fail(`拒绝从 ${fromVersion} 降级到 ${toVersion}`);
  }
  if (comparison === 0) {
    return {
      fromVersion,
      toVersion,
      current: true,
      writes: 0,
      deletes: 0,
      merged: 0,
      accepted: [],
      writePaths: [],
      mergedPaths: [],
      deletePaths: [],
      conflicts: [],
      reminders: [],
    };
  }

  const fromRef = resolveReleaseRef(sourceRoot, fromVersion, false);
  const toRef = resolveReleaseRef(sourceRoot, toVersion, requireReleaseTag);
  const taggedVersion = showFile(sourceRoot, toRef, "FRAMEWORK_VERSION")
    .toString("utf8")
    .trim();
  if (taggedVersion !== toVersion) {
    fail(`${toVersion} 标签中的 FRAMEWORK_VERSION 不一致`);
  }

  const plan = planUpgrade({
    sourceRoot,
    targetRoot,
    fromRef,
    toRef,
    acceptPaths,
  });
  const writePaths = plan.writes.map((file) => file.path);
  const mergedSet = new Set(plan.mergedPaths);
  const plainWritePaths = writePaths.filter((path) => !mergedSet.has(path));

  if (plan.conflicts.length > 0) {
    const details = [
      `检测到 ${plan.conflicts.length} 个升级冲突，未写入任何文件:`,
      "冲突文件:",
      ...plan.conflicts.map((conflict) => `- ${conflict}`),
    ];
    if (checkOnly) {
      if (plainWritePaths.length > 0) {
        details.push("待写入文件:", ...plainWritePaths.map((p) => `- ${p}`));
      }
      if (plan.mergedPaths.length > 0) {
        details.push(
          "待自动合并文件:",
          ...plan.mergedPaths.map((p) => `- ${p}`),
        );
      }
      if (plan.deletes.length > 0) {
        details.push("待删除文件:", ...plan.deletes.map((p) => `- ${p}`));
      }
    }
    details.push("人工合并并提交后，可用 --accept <相对路径> 显式保留该文件。");
    fail(details.join("\n"));
  }

  const reminders = buildReminders(new Set([...writePaths, ...plan.deletes]));
  const result = {
    fromVersion,
    toVersion,
    current: false,
    writes: plan.writes.length,
    deletes: plan.deletes.length,
    merged: plan.merged,
    accepted: plan.accepted,
    writePaths,
    mergedPaths: plan.mergedPaths,
    deletePaths: plan.deletes,
    conflicts: plan.conflicts,
    reminders,
  };
  if (checkOnly) {
    return result;
  }

  applyPlan(targetRoot, plan, metadata, toVersion, now);
  if (!skipVerify) {
    runVerification(targetRoot, commandRunner);
  }
  return result;
}

export function formatResult(result, options) {
  if (result.current) {
    return [`业务仓库已经是最新框架版本 ${result.toVersion}`];
  }
  const lines = [];
  const action = options.checkOnly ? "升级预检通过" : "框架升级完成";
  lines.push(`${action}: ${result.fromVersion} -> ${result.toVersion}`);
  lines.push(
    `写入 ${result.writes} 个文件，删除 ${result.deletes} 个文件，自动合并 ${result.merged} 个文件，人工保留 ${result.accepted.length} 个文件。`,
  );

  if (options.checkOnly) {
    const mergedSet = new Set(result.mergedPaths ?? []);
    const plainWritePaths = (result.writePaths ?? []).filter(
      (path) => !mergedSet.has(path),
    );
    if (plainWritePaths.length > 0) {
      lines.push("待写入文件:");
      for (const path of plainWritePaths) {
        lines.push(`  - ${path}`);
      }
    }
    if ((result.mergedPaths ?? []).length > 0) {
      lines.push("待自动合并文件:");
      for (const path of result.mergedPaths) {
        lines.push(`  - ${path}`);
      }
    }
    if ((result.deletePaths ?? []).length > 0) {
      lines.push("待删除文件:");
      for (const path of result.deletePaths) {
        lines.push(`  - ${path}`);
      }
    }
    if ((result.accepted ?? []).length > 0) {
      lines.push("人工保留文件:");
      for (const path of result.accepted) {
        lines.push(`  - ${path}`);
      }
    }
    if ((result.conflicts ?? []).length > 0) {
      lines.push("冲突文件:");
      for (const conflict of result.conflicts) {
        lines.push(`  - ${conflict}`);
      }
    }
  }

  if ((result.reminders ?? []).length > 0) {
    lines.push("同步提醒:");
    for (const reminder of result.reminders) {
      lines.push(`  - ${reminder}`);
    }
  }

  if (options.checkOnly) {
    lines.push("当前为 --check 模式，尚未写入任何文件。");
  } else if (options.skipVerify) {
    lines.push(
      "已跳过完整验证；提交前必须手工执行 harness-gate verify --all。",
    );
  } else {
    lines.push("环境体检和全量验证已通过，请检查 git diff 后提交升级结果。");
  }
  return lines;
}

function printResult(result, options) {
  for (const line of formatResult(result, options)) {
    if (line.startsWith("已跳过完整验证")) {
      console.warn(line);
    } else {
      console.log(line);
    }
  }
}

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(HELP);
      return;
    }
    const result = upgradeProject({ sourceRoot: SOURCE_ROOT, ...options });
    printResult(result, options);
  } catch (error) {
    console.error(`框架升级失败: ${error.message}`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
