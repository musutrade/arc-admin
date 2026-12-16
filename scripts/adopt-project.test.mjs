import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { adoptProject, parseArguments } from "./adopt-project.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const createdRoots = [];

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function initRepo(prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  createdRoots.push(root);
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "Test User"]);
  git(root, ["config", "user.email", "test@example.test"]);
  return root;
}

function createFixture({ targetVersion = null, sourceVersion = "v2.3.0" } = {}) {
  const sourceRoot = initRepo("arc-adopt-source-");
  const targetRoot = initRepo("arc-adopt-target-");

  if (sourceVersion !== null) {
    writeFileSync(join(sourceRoot, "FRAMEWORK_VERSION"), `${sourceVersion}\n`);
    git(sourceRoot, ["add", "."]);
    git(sourceRoot, ["commit", "-qm", "source baseline"]);
  }

  writeFileSync(join(targetRoot, "README.md"), "# Acme 后台\n");
  if (targetVersion !== null) {
    writeFileSync(join(targetRoot, "FRAMEWORK_VERSION"), `${targetVersion}\n`);
  }
  git(targetRoot, ["add", "."]);
  git(targetRoot, ["commit", "-qm", "target baseline"]);

  return { sourceRoot, targetRoot };
}

function baseArgs(targetRoot, extra = []) {
  return [
    "--target",
    targetRoot,
    "--slug",
    "acme-portal",
    "--title",
    "Acme 后台",
    "--short-name",
    "Acme",
    "--database",
    "acme_portal",
    "--permission-prefix",
    "acme_ops",
    ...extra,
  ];
}

afterEach(() => {
  while (createdRoots.length > 0) {
    rmSync(createdRoots.pop(), { recursive: true, force: true });
  }
});

test("parses valid arguments including optional flags and unified permission prefix", () => {
  const parsed = parseArguments(
    baseArgs("/tmp/acme-portal", [
      "--framework-version",
      "v2.4.0-dev",
      "--api-base-url",
      "/gateway/v2/",
      "--dry-run",
    ]),
  );

  assert.equal(parsed.help, false);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.slug, "acme-portal");
  assert.equal(parsed.title, "Acme 后台");
  assert.equal(parsed.shortName, "Acme");
  assert.equal(parsed.database, "acme_portal");
  assert.equal(parsed.permissionPrefix, "acme_ops");
  assert.equal(parsed.frameworkVersion, "v2.4.0-dev");
  assert.equal(parsed.apiBaseUrl, "/gateway/v2");

  const defaults = parseArguments([
    "--target",
    "/tmp/acme-portal",
    "--slug",
    "acme-portal",
    "--title",
    "Acme 后台",
    "--database",
    "acme_portal",
    "--permission-prefix",
    "acme",
  ]);
  assert.equal(defaults.shortName, "Acme 后台");
  assert.equal(defaults.apiBaseUrl, "/api/v1");
  assert.equal(defaults.frameworkVersion, undefined);
  assert.equal(defaults.dryRun, false);

  assert.deepEqual(parseArguments(["-h"]), { help: true });
  assert.deepEqual(parseArguments(["--help"]), { help: true });
});

test("rejects unknown, duplicate, empty, control-char, and invalid identifier arguments", () => {
  assert.throws(
    () => parseArguments(baseArgs("/tmp/acme", ["--unknown", "1"])),
    /未知参数/,
  );
  assert.throws(
    () => parseArguments(baseArgs("/tmp/acme", ["--slug", "other-slug"])),
    /不能重复指定/,
  );
  assert.throws(
    () => parseArguments(baseArgs("/tmp/acme", ["--dry-run", "--dry-run"])),
    /不能重复指定/,
  );
  assert.throws(
    () =>
      parseArguments([
        "--target",
        "   ",
        "--slug",
        "acme-portal",
        "--title",
        "Acme 后台",
        "--database",
        "acme_portal",
        "--permission-prefix",
        "acme",
      ]),
    /不能为空/,
  );
  assert.throws(
    () =>
      parseArguments([
        "--target",
        "/tmp/acme",
        "--slug",
        "acme-portal",
        "--title",
        "Acme\n后台",
        "--database",
        "acme_portal",
        "--permission-prefix",
        "acme",
      ]),
    /控制字符/,
  );
  assert.throws(
    () =>
      parseArguments([
        "--target",
        "/tmp/acme",
        "--slug",
        "acme-portal",
        "--title",
        "Acme 后台",
        "--database",
        "acme_portal",
        "--permission-prefix",
        "acme-ops",
      ]),
    /--permission-prefix/,
  );
  assert.throws(
    () => parseArguments(baseArgs("/tmp/acme", ["--framework-version", "2.3.0"])),
    /--framework-version/,
  );
  assert.throws(
    () =>
      parseArguments(
        baseArgs("/tmp/acme", ["--api-base-url", "//evil.example/api"]),
      ),
    /--api-base-url/,
  );
});

test("resolves framework version with priority: --framework-version > target FRAMEWORK_VERSION > source FRAMEWORK_VERSION", () => {
  const explicitFixture = createFixture({
    targetVersion: "v2.1.0",
    sourceVersion: "v2.3.0",
  });
  const explicitResult = adoptProject(
    explicitFixture.sourceRoot,
    parseArguments(
      baseArgs(explicitFixture.targetRoot, ["--framework-version", "v2.2.0-dev"]),
    ),
  );
  assert.equal(explicitResult.version, "v2.2.0-dev");

  const targetFixture = createFixture({
    targetVersion: "v2.1.0",
    sourceVersion: "v2.3.0",
  });
  const targetResult = adoptProject(
    targetFixture.sourceRoot,
    parseArguments(baseArgs(targetFixture.targetRoot)),
  );
  assert.equal(targetResult.version, "v2.1.0");

  const fallbackFixture = createFixture({
    targetVersion: null,
    sourceVersion: "v2.3.0",
  });
  const fallbackResult = adoptProject(
    fallbackFixture.sourceRoot,
    parseArguments(baseArgs(fallbackFixture.targetRoot)),
  );
  assert.equal(fallbackResult.version, "v2.3.0");
});

test("refuses to adopt framework source repository, dirty worktree, or already adopted repository", () => {
  const { sourceRoot, targetRoot } = createFixture();

  assert.throws(
    () => adoptProject(sourceRoot, parseArguments(baseArgs(sourceRoot))),
    /框架源仓库/,
  );

  git(targetRoot, [
    "remote",
    "add",
    "origin",
    "https://github.com/musutrade/arc-admin.git",
  ]);
  assert.throws(
    () => adoptProject(sourceRoot, parseArguments(baseArgs(targetRoot))),
    /框架源仓库/,
  );

  git(targetRoot, ["remote", "remove", "origin"]);
  writeFileSync(join(targetRoot, "dirty.txt"), "dirty\n");
  assert.throws(
    () => adoptProject(sourceRoot, parseArguments(baseArgs(targetRoot))),
    /工作区必须干净/,
  );
  rmSync(join(targetRoot, "dirty.txt"));

  adoptProject(sourceRoot, parseArguments(baseArgs(targetRoot)));
  assert.throws(
    () => adoptProject(sourceRoot, parseArguments(baseArgs(targetRoot))),
    /已经存在 \.arc-project\.json/,
  );
});

test("supports --dry-run preview and writes .arc-project.json on normal execution", () => {
  const { sourceRoot, targetRoot } = createFixture({
    targetVersion: "v2.2.0",
    sourceVersion: "v2.3.0",
  });

  const preview = adoptProject(
    sourceRoot,
    parseArguments(
      baseArgs(targetRoot, ["--api-base-url", "/api/v2", "--dry-run"]),
    ),
  );
  assert.equal(preview.dryRun, true);
  assert.equal(preview.version, "v2.2.0");
  assert.equal(existsSync(join(targetRoot, ".arc-project.json")), false);
  assert.equal(git(targetRoot, ["status", "--porcelain"]), "");

  const result = adoptProject(
    sourceRoot,
    parseArguments(baseArgs(targetRoot, ["--api-base-url", "/api/v2"])),
  );
  assert.equal(result.dryRun, false);
  assert.equal(result.version, "v2.2.0");
  assert.equal(existsSync(join(targetRoot, ".arc-project.json")), true);

  const metadata = JSON.parse(
    readFileSync(join(targetRoot, ".arc-project.json"), "utf8"),
  );
  assert.deepEqual(metadata, {
    schemaVersion: 2,
    framework: {
      name: "arc-admin",
      version: "v2.2.0",
      initializedVersion: "v2.2.0",
    },
    project: {
      slug: "acme-portal",
      title: "Acme 后台",
      shortName: "Acme",
      database: "acme_portal",
      permissionPrefix: "acme_ops",
      apiBaseUrl: "/api/v2",
    },
  });
});

test("shell entrypoint has valid syntax and exposes neutral Chinese help", () => {
  const entrypoint = join(SCRIPT_DIR, "adopt-project.sh");
  execFileSync("bash", ["-n", entrypoint]);
  const help = execFileSync("bash", [entrypoint, "--help"], {
    encoding: "utf8",
  });
  const shortHelp = execFileSync("bash", [entrypoint, "-h"], {
    encoding: "utf8",
  });

  assert.equal(shortHelp, help);
  assert.match(help, /acme-portal/);
  assert.match(help, /Acme 后台/);
  assert.match(help, /--framework-version/);
  assert.match(help, /--api-base-url/);
  assert.match(help, /--dry-run/);
  assert.doesNotMatch(help, /aisix/i);
});
