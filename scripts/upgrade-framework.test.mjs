import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { formatResult, upgradeProject } from "./upgrade-framework.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const createdRoots = [];

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function write(root, path, contents) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function initializeGit(root) {
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "Test User"]);
  git(root, ["config", "user.email", "test@example.test"]);
}

function commit(root, message) {
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", message]);
}

function createUpgradeFixture({ conflict = false, reclassify = false } = {}) {
  const sourceRoot = mkdtempSync(join(tmpdir(), "arc-framework-source-"));
  const targetRoot = mkdtempSync(join(tmpdir(), "arc-framework-target-"));
  createdRoots.push(sourceRoot, targetRoot);
  initializeGit(sourceRoot);

  const manifest = `${JSON.stringify(
    {
      schemaVersion: 1,
      framework: "arc-admin",
      managedRoots: [".arc-framework", "framework"],
      managedFiles: ["CHANGELOG.md", "FRAMEWORK_VERSION"],
    },
    null,
    2,
  )}\n`;
  write(sourceRoot, ".arc-framework/manifest.json", manifest);
  write(sourceRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(sourceRoot, "CHANGELOG.md", "## [v1.1.0]\n");
  write(
    sourceRoot,
    "framework/settings.txt",
    "name=arc-admin\ncolor=blue\nfooter=old\n",
  );
  write(sourceRoot, "framework/remove.txt", "remove me\n");
  commit(sourceRoot, "v1.1.0");
  git(sourceRoot, ["tag", "v1.1.0"]);

  initializeGit(targetRoot);
  write(targetRoot, ".arc-framework/manifest.json", manifest);
  write(targetRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(targetRoot, "CHANGELOG.md", "## [v1.1.0]\n");
  write(
    targetRoot,
    "framework/settings.txt",
    conflict
      ? "name=arc-admin\ncolor=blue\nfooter=business\n"
      : "name=stock-analysis\ncolor=blue\nfooter=old\n",
  );
  write(targetRoot, "framework/remove.txt", "remove me\n");
  write(
    targetRoot,
    ".arc-project.json",
    `${JSON.stringify(
      {
        schemaVersion: 1,
        framework: { name: "arc-admin", version: "v1.1.0" },
        project: { slug: "stock-analysis" },
      },
      null,
      2,
    )}\n`,
  );
  commit(targetRoot, "business baseline");

  write(sourceRoot, "FRAMEWORK_VERSION", "v1.2.0\n");
  write(sourceRoot, "CHANGELOG.md", "## [v1.2.0]\n\n## [v1.1.0]\n");
  if (reclassify) {
    write(
      sourceRoot,
      ".arc-framework/manifest.json",
      `${JSON.stringify(
        {
          schemaVersion: 1,
          framework: "arc-admin",
          managedRoots: [".arc-framework"],
          managedFiles: ["CHANGELOG.md", "FRAMEWORK_VERSION"],
        },
        null,
        2,
      )}\n`,
    );
  }
  write(
    sourceRoot,
    "framework/settings.txt",
    "name=arc-admin\ncolor=blue\nfooter=framework-v2\n",
  );
  unlinkSync(join(sourceRoot, "framework/remove.txt"));
  write(sourceRoot, "framework/new.txt", "new framework file\n");
  commit(sourceRoot, "v1.2.0");
  git(sourceRoot, ["tag", "v1.2.0"]);

  return { sourceRoot, targetRoot };
}

afterEach(() => {
  while (createdRoots.length > 0) {
    rmSync(createdRoots.pop(), { recursive: true, force: true });
  }
});

test("previews and applies a release while preserving non-conflicting business changes", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture();

  const preview = upgradeProject({
    sourceRoot,
    targetRoot,
    checkOnly: true,
    skipVerify: true,
  });
  assert.equal(preview.fromVersion, "v1.1.0");
  assert.equal(preview.toVersion, "v1.2.0");
  assert.equal(preview.merged, 1);
  assert.equal(
    readFileSync(join(targetRoot, "FRAMEWORK_VERSION"), "utf8"),
    "v1.1.0\n",
  );
  assert.equal(git(targetRoot, ["status", "--porcelain"]), "");

  const result = upgradeProject({
    sourceRoot,
    targetRoot,
    skipVerify: true,
    now: () => new Date("2026-08-08T08:00:00.000Z"),
  });
  assert.equal(result.merged, 1);
  assert.equal(
    readFileSync(join(targetRoot, "framework/settings.txt"), "utf8"),
    "name=stock-analysis\ncolor=blue\nfooter=framework-v2\n",
  );
  assert.equal(
    readFileSync(join(targetRoot, "framework/new.txt"), "utf8"),
    "new framework file\n",
  );
  assert.equal(
    git(targetRoot, ["status", "--short", "framework/remove.txt"]),
    "D framework/remove.txt",
  );
  const metadata = JSON.parse(
    readFileSync(join(targetRoot, ".arc-project.json"), "utf8"),
  );
  assert.equal(metadata.schemaVersion, 2);
  assert.equal(metadata.framework.initializedVersion, "v1.1.0");
  assert.equal(metadata.framework.version, "v1.2.0");
  assert.equal(metadata.framework.upgradedAt, "2026-08-08T08:00:00.000Z");
});

test("reports same-line conflicts before writing any file", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture({ conflict: true });

  assert.throws(
    () =>
      upgradeProject({
        sourceRoot,
        targetRoot,
        skipVerify: true,
      }),
    /framework\/settings\.txt.*冲突/s,
  );
  assert.equal(
    readFileSync(join(targetRoot, "FRAMEWORK_VERSION"), "utf8"),
    "v1.1.0\n",
  );
  assert.equal(git(targetRoot, ["status", "--porcelain"]), "");
});

test("allows an explicitly reviewed conflict to keep the business version", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture({ conflict: true });

  const result = upgradeProject({
    sourceRoot,
    targetRoot,
    acceptPaths: ["framework/settings.txt"],
    skipVerify: true,
  });
  assert.deepEqual(result.accepted, ["framework/settings.txt"]);
  assert.match(
    readFileSync(join(targetRoot, "framework/settings.txt"), "utf8"),
    /footer=business/,
  );
  assert.equal(
    readFileSync(join(targetRoot, "FRAMEWORK_VERSION"), "utf8"),
    "v1.2.0\n",
  );
});

test("preserves files that still exist after leaving the managed manifest", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture({ reclassify: true });

  upgradeProject({ sourceRoot, targetRoot, skipVerify: true });

  assert.equal(
    readFileSync(join(targetRoot, "framework/settings.txt"), "utf8"),
    "name=stock-analysis\ncolor=blue\nfooter=old\n",
  );
  assert.equal(existsSync(join(targetRoot, "framework/new.txt")), false);
  assert.equal(
    readFileSync(join(targetRoot, "FRAMEWORK_VERSION"), "utf8"),
    "v1.2.0\n",
  );
});

test("rejects dirty targets and framework downgrades", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture();
  write(targetRoot, "business.txt", "uncommitted\n");
  assert.throws(
    () => upgradeProject({ sourceRoot, targetRoot, skipVerify: true }),
    /必须保持干净/,
  );

  rmSync(join(targetRoot, "business.txt"));
  const metadataPath = join(targetRoot, ".arc-project.json");
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
  metadata.framework.version = "v9.0.0";
  writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
  commit(targetRoot, "future framework");
  assert.throws(
    () => upgradeProject({ sourceRoot, targetRoot, skipVerify: true }),
    /拒绝.*降级/,
  );
});

test("requires the template checkout to point exactly at the target release tag", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture();
  write(sourceRoot, "after-release.txt", "not released\n");
  commit(sourceRoot, "post-release work");

  assert.throws(
    () => upgradeProject({ sourceRoot, targetRoot, skipVerify: true }),
    /必须检出目标标签 v1\.2\.0/,
  );
  assert.equal(git(targetRoot, ["status", "--porcelain"]), "");
});

test("prunes empty parent directories after deleting framework files without leaving targetRoot", () => {
  const sourceRoot = mkdtempSync(join(tmpdir(), "arc-framework-prune-src-"));
  const targetRoot = mkdtempSync(join(tmpdir(), "arc-framework-prune-dst-"));
  createdRoots.push(sourceRoot, targetRoot);
  initializeGit(sourceRoot);
  initializeGit(targetRoot);

  const manifest = `${JSON.stringify(
    {
      schemaVersion: 1,
      framework: "arc-admin",
      managedRoots: [".arc-framework", "framework"],
      managedFiles: ["FRAMEWORK_VERSION"],
    },
    null,
    2,
  )}\n`;

  write(sourceRoot, ".arc-framework/manifest.json", manifest);
  write(sourceRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(sourceRoot, "framework/obsolete/nested/old.txt", "legacy\n");
  write(sourceRoot, "framework/keep.txt", "keep\n");
  commit(sourceRoot, "v1.1.0");
  git(sourceRoot, ["tag", "v1.1.0"]);

  write(targetRoot, ".arc-framework/manifest.json", manifest);
  write(targetRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(targetRoot, "framework/obsolete/nested/old.txt", "legacy\n");
  write(targetRoot, "framework/keep.txt", "keep\n");
  write(
    targetRoot,
    ".arc-project.json",
    `${JSON.stringify(
      {
        schemaVersion: 2,
        framework: { name: "arc-admin", version: "v1.1.0" },
        project: { slug: "acme-portal" },
      },
      null,
      2,
    )}\n`,
  );
  commit(targetRoot, "target baseline");

  write(sourceRoot, "FRAMEWORK_VERSION", "v1.2.0\n");
  unlinkSync(join(sourceRoot, "framework/obsolete/nested/old.txt"));
  commit(sourceRoot, "v1.2.0");
  git(sourceRoot, ["tag", "v1.2.0"]);

  const result = upgradeProject({
    sourceRoot,
    targetRoot,
    skipVerify: true,
  });

  assert.equal(result.deletes, 1);
  assert.deepEqual(result.deletePaths, ["framework/obsolete/nested/old.txt"]);
  assert.equal(existsSync(join(targetRoot, "framework/obsolete/nested")), false);
  assert.equal(existsSync(join(targetRoot, "framework/obsolete")), false);
  assert.equal(existsSync(join(targetRoot, "framework/keep.txt")), true);
  assert.equal(existsSync(targetRoot), true);
});

test("skips no-op writes when local content and executable mode already match incoming release", () => {
  const sourceRoot = mkdtempSync(join(tmpdir(), "arc-framework-noop-src-"));
  const targetRoot = mkdtempSync(join(tmpdir(), "arc-framework-noop-dst-"));
  createdRoots.push(sourceRoot, targetRoot);
  initializeGit(sourceRoot);
  initializeGit(targetRoot);

  const manifest = `${JSON.stringify(
    {
      schemaVersion: 1,
      framework: "arc-admin",
      managedRoots: [".arc-framework", "framework"],
      managedFiles: ["FRAMEWORK_VERSION"],
    },
    null,
    2,
  )}\n`;

  write(sourceRoot, ".arc-framework/manifest.json", manifest);
  write(sourceRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(sourceRoot, "framework/same.txt", "v1\n");
  write(sourceRoot, "framework/tool.sh", "#!/usr/bin/env bash\necho ok\n");
  commit(sourceRoot, "v1.1.0");
  git(sourceRoot, ["tag", "v1.1.0"]);

  write(targetRoot, ".arc-framework/manifest.json", manifest);
  write(targetRoot, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(targetRoot, "framework/same.txt", "v2\n");
  write(targetRoot, "framework/added-early.txt", "added\n");
  write(targetRoot, "framework/tool.sh", "#!/usr/bin/env bash\necho ok\n");
  write(
    targetRoot,
    ".arc-project.json",
    `${JSON.stringify(
      {
        schemaVersion: 2,
        framework: { name: "arc-admin", version: "v1.1.0" },
        project: { slug: "acme-portal" },
      },
      null,
      2,
    )}\n`,
  );
  commit(targetRoot, "target already synced");

  write(sourceRoot, "FRAMEWORK_VERSION", "v1.2.0\n");
  write(sourceRoot, "framework/same.txt", "v2\n");
  write(sourceRoot, "framework/added-early.txt", "added\n");
  chmodSync(join(sourceRoot, "framework/tool.sh"), 0o755);
  commit(sourceRoot, "v1.2.0");
  git(sourceRoot, ["tag", "v1.2.0"]);

  const preview = upgradeProject({
    sourceRoot,
    targetRoot,
    checkOnly: true,
    skipVerify: true,
  });
  assert.deepEqual(preview.writePaths, ["FRAMEWORK_VERSION", "framework/tool.sh"]);
  assert.equal(preview.writes, 2);

  upgradeProject({ sourceRoot, targetRoot, skipVerify: true });
  assert.notEqual(statSync(join(targetRoot, "framework/tool.sh")).mode & 0o111, 0);
});

test("prints detailed file lists in --check mode and sync reminders for lockfile/gatehouse changes", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture();

  const preview = upgradeProject({
    sourceRoot,
    targetRoot,
    checkOnly: true,
    skipVerify: true,
  });
  const lines = formatResult(preview, { checkOnly: true, skipVerify: true }).join(
    "\n",
  );
  assert.match(lines, /待写入文件:/);
  assert.match(lines, /FRAMEWORK_VERSION/);
  assert.match(lines, /framework\/new\.txt/);
  assert.match(lines, /待自动合并文件:/);
  assert.match(lines, /framework\/settings\.txt/);
  assert.match(lines, /待删除文件:/);
  assert.match(lines, /framework\/remove\.txt/);

  const conflictFixture = createUpgradeFixture({ conflict: true });
  assert.throws(
    () =>
      upgradeProject({
        sourceRoot: conflictFixture.sourceRoot,
        targetRoot: conflictFixture.targetRoot,
        checkOnly: true,
        skipVerify: true,
      }),
    /冲突文件:.*framework\/settings\.txt.*待写入文件:.*framework\/new\.txt.*待删除文件:.*framework\/remove\.txt/s,
  );

  // Test reminders when package-lock.json and install-gatehouse.sh are touched
  const remSource = mkdtempSync(join(tmpdir(), "arc-framework-rem-src-"));
  const remTarget = mkdtempSync(join(tmpdir(), "arc-framework-rem-dst-"));
  createdRoots.push(remSource, remTarget);
  initializeGit(remSource);
  initializeGit(remTarget);

  const manifest = `${JSON.stringify(
    {
      schemaVersion: 1,
      framework: "arc-admin",
      managedRoots: [".arc-framework", "scripts"],
      managedFiles: ["FRAMEWORK_VERSION", "frontend/package-lock.json"],
    },
    null,
    2,
  )}\n`;

  write(remSource, ".arc-framework/manifest.json", manifest);
  write(remSource, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(remSource, "frontend/package-lock.json", '{"lockfileVersion":3}\n');
  write(remSource, "scripts/install-gatehouse.sh", "#!/usr/bin/env bash\necho v1\n");
  chmodSync(join(remSource, "scripts/install-gatehouse.sh"), 0o755);
  commit(remSource, "v1.1.0");
  git(remSource, ["tag", "v1.1.0"]);

  write(remTarget, ".arc-framework/manifest.json", manifest);
  write(remTarget, "FRAMEWORK_VERSION", "v1.1.0\n");
  write(remTarget, "frontend/package-lock.json", '{"lockfileVersion":3}\n');
  write(remTarget, "scripts/install-gatehouse.sh", "#!/usr/bin/env bash\necho v1\n");
  chmodSync(join(remTarget, "scripts/install-gatehouse.sh"), 0o755);
  write(
    remTarget,
    ".arc-project.json",
    `${JSON.stringify(
      {
        schemaVersion: 2,
        framework: { name: "arc-admin", version: "v1.1.0" },
        project: { slug: "acme-portal" },
      },
      null,
      2,
    )}\n`,
  );
  commit(remTarget, "target baseline");

  write(remSource, "FRAMEWORK_VERSION", "v1.2.0\n");
  write(remSource, "frontend/package-lock.json", '{"lockfileVersion":3,"v":2}\n');
  write(remSource, "scripts/install-gatehouse.sh", "#!/usr/bin/env bash\necho v2\n");
  chmodSync(join(remSource, "scripts/install-gatehouse.sh"), 0o755);
  commit(remSource, "v1.2.0");
  git(remSource, ["tag", "v1.2.0"]);

  const remResult = upgradeProject({
    sourceRoot: remSource,
    targetRoot: remTarget,
    checkOnly: true,
    skipVerify: true,
  });
  const remOutput = formatResult(remResult, {
    checkOnly: true,
    skipVerify: true,
  }).join("\n");
  assert.match(remOutput, /cd frontend && npm ci/);
  assert.match(remOutput, /\.\/scripts\/install-gatehouse\.sh/);
});

test("gives clear guidance when harness-gate is missing (ENOENT) during verification", () => {
  const { sourceRoot, targetRoot } = createUpgradeFixture();
  const invoked = [];

  assert.throws(
    () =>
      upgradeProject({
        sourceRoot,
        targetRoot,
        skipVerify: false,
        commandRunner: (command, args) => {
          invoked.push([command, args]);
          return {
            status: null,
            error: Object.assign(new Error("spawn harness-gate ENOENT"), {
              code: "ENOENT",
            }),
          };
        },
      }),
    /未检测到 harness-gate.*install-gatehouse\.sh/s,
  );
  assert.deepEqual(invoked, [["harness-gate", ["doctor"]]]);
});

test("shell entrypoint has valid syntax and Chinese help", () => {
  const entrypoint = join(SCRIPT_DIR, "upgrade-framework.sh");
  execFileSync("bash", ["-n", entrypoint]);
  const help = execFileSync("bash", [entrypoint, "--help"], {
    encoding: "utf8",
  });
  assert.match(help, /升级的业务仓库/);
  assert.match(help, /--accept/);
});
