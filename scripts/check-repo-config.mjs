#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const CHECKS = [
  { label: "框架发布配置", script: "scripts/check-framework-release.mjs" },
  { label: "代码模板质量", script: "scripts/check-templates.mjs" },
  { label: "可观测性配置", script: "scripts/check-observability.mjs" },
  { label: "链路追踪与合规配置", script: "scripts/check-tracing.mjs" },
  { label: "生产部署配置", script: "scripts/check-production-deployment.mjs" },
  { label: "审计日志保留配置", script: "scripts/check-audit-retention.mjs" },
  { label: "供应链安全配置", script: "scripts/check-supply-chain.mjs" },
  { label: "前端业务页边界", script: "scripts/check-pages-boundaries.mjs" },
];

const SHELL_SCRIPTS = [
  "start.sh",
  "scripts/adopt-project.sh",
  "scripts/install-gatehouse.sh",
  "scripts/scaffold-feature.sh",
  "scripts/start-fullstack-smoke.sh",
  "scripts/test-db.sh",
];

const failures = [];

for (const script of SHELL_SCRIPTS) {
  const result = spawnSync("bash", ["-n", join(ROOT, script)], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    failures.push(`Shell 脚本语法 (${script})`);
  }
}

for (const check of CHECKS) {
  const result = spawnSync(process.execPath, [join(ROOT, check.script)], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    failures.push(`${check.label} (${check.script})`);
  }
}

if (failures.length > 0) {
  console.error(`仓库静态配置门禁失败（${failures.length} 项）: ${failures.join(", ")}`);
  process.exit(1);
}

console.log(`仓库静态配置门禁全部通过（${CHECKS.length} 项）`);
