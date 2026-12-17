import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPagesBoundaries } from "./check-pages-boundaries.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");
const CHECK_SCRIPT = join(SCRIPT_DIR, "check-pages-boundaries.mjs");

const createdDirs = [];

afterEach(() => {
  while (createdDirs.length > 0) {
    rmSync(createdDirs.pop(), { recursive: true, force: true });
  }
});

function createFixture(files) {
  const root = mkdtempSync(join(tmpdir(), "arc-pages-boundary-test-"));
  createdDirs.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(root, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, "utf8");
  }
  return root;
}

test("blocks all cross-feature TS and SCSS relative imports including static backtick dynamic import and nested detours", () => {
  const root = createFixture({
    "frontend/src/app/pages/roles/index.ts": "export const X = 1;\n",
    "frontend/src/app/pages/roles/init.ts": "export {};\n",
    "frontend/src/app/pages/roles/example.ts": "export const Y = 2;\n",
    "frontend/src/app/pages/roles/lazy.ts": "export const Z = 3;\n",
    "frontend/src/app/pages/roles/_role-icon.scss": "$size: 16px;\n",
    "frontend/src/app/pages/users/example.ts": [
      "import { X } from '../roles';",
      "import '../roles/init';",
      "import { Y } from '../roles/example';",
      "export { Y as ReExported } from '../roles/example';",
      "const lazy = import('../roles/lazy');",
      "const backtickLazy = import(\n  `../roles/example`\n);",
      "import { Y as Detour } from '../../pages/roles/example';",
      "void X; void Y; void lazy; void backtickLazy; void Detour;",
    ].join("\n"),
    "frontend/src/app/pages/users/detail/sub.ts": "import { Y } from '../../roles/example';\nvoid Y;\n",
    "frontend/src/app/pages/users/example.scss": [
      "@use '../roles/role-icon';",
      "@forward '../roles/role-icon';",
      "@import '../roles/role-icon';",
    ].join("\n"),
  });

  const { violations } = checkPagesBoundaries(root);
  assert.deepEqual(
    violations.map((v) => `${v.file}:${v.line}:${v.sourceFeature}->${v.targetFeature}:${v.specifier}`),
    [
      "frontend/src/app/pages/users/detail/sub.ts:1:users->roles:../../roles/example",
      "frontend/src/app/pages/users/example.scss:1:users->roles:../roles/role-icon",
      "frontend/src/app/pages/users/example.scss:2:users->roles:../roles/role-icon",
      "frontend/src/app/pages/users/example.scss:3:users->roles:../roles/role-icon",
      "frontend/src/app/pages/users/example.ts:1:users->roles:../roles",
      "frontend/src/app/pages/users/example.ts:2:users->roles:../roles/init",
      "frontend/src/app/pages/users/example.ts:3:users->roles:../roles/example",
      "frontend/src/app/pages/users/example.ts:4:users->roles:../roles/example",
      "frontend/src/app/pages/users/example.ts:5:users->roles:../roles/lazy",
      "frontend/src/app/pages/users/example.ts:7:users->roles:../roles/example",
      "frontend/src/app/pages/users/example.ts:9:users->roles:../../pages/roles/example",
    ],
  );

  const cli = spawnSync(process.execPath, [CHECK_SCRIPT, "--root", root], { encoding: "utf8" });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /发现 11 处违规/);
});

test("allows same-feature imports (including pages/ self-return), shared/core/styles, string literals, interpolated dynamic templates, and comments", () => {
  const root = createFixture({
    "frontend/src/app/pages/users/helper.ts": "export const H = 1;\n",
    "frontend/src/app/pages/users/filters/helper.ts": "export const F = 2;\n",
    "frontend/src/app/pages/users/detail/local.ts": "export const L = 3;\n",
    "frontend/src/app/pages/users/example.ts": [
      "import { H } from '../../pages/users/helper';",
      "export const help = \"import { X } from '../roles/example';\";",
      "export const tpl = `import('../roles/example')`;",
      "export const dyn = (name: string) => import(`../${name}/example`);",
      "void H;",
    ].join("\n"),
    "frontend/src/app/pages/users/detail/sub.ts": [
      "import { H } from '../helper';",
      "import { F } from '../filters/helper';",
      "import { L } from './local';",
      "import { AuthService } from '../../../core/models';",
      "import { ButtonDirective } from '../../../shared/ui';",
      "import { routes } from '../../../app.routes';",
      "// import { X } from '../../roles/foo';",
      "/* import '../roles/init';",
      "   export { X } from '../roles'; */",
      "const note = 'https://example.test/docs';",
      "void H; void F; void L; void AuthService; void ButtonDirective; void routes; void note;",
    ].join("\n"),
    "frontend/src/app/pages/users/detail/sub.scss": [
      "@use '../../../../styles/tokens';",
      "@use '../filters/styles';",
      "// @use '../../roles/role-icon';",
      "/* @import '../roles/legacy'; */",
      ".doc::after { content: \"@use '../../roles/role-icon';\"; }",
    ].join("\n"),
  });

  const { violations } = checkPagesBoundaries(root);
  assert.deepEqual(violations, []);

  const cli = spawnSync(process.execPath, [CHECK_SCRIPT, "--root", root], { encoding: "utf8" });
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /0 违规/);
});

test("passes on the real repository with zero cross-page violations", () => {
  const { scannedFiles, violations } = checkPagesBoundaries(REPO_ROOT);
  assert.ok(scannedFiles > 0, "should scan real pages files");
  assert.deepEqual(violations, []);
});
