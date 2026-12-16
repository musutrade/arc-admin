#!/usr/bin/env bash
set -euo pipefail

TEST_DB_URL="${FULLSTACK_TEST_DATABASE_URL:-${TEST_DATABASE_URL:-}}"
: "${TEST_DB_URL:?必须提供隔离的 TEST_DATABASE_URL}"
export TEST_DATABASE_URL="${TEST_DB_URL}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
BACKEND_MANIFEST="${REPOSITORY_ROOT}/backend/Cargo.toml"

# 校验 TEST_DATABASE_URL 并解析基础连接信息，防止误连非测试库。
read -r BASE_DB_NAME TEST_DB_HOST TEST_DB_PORT TEST_DB_USER ISOLATED_DB_NAME ISOLATED_DATABASE_URL < <(
  node -e '
    const raw = process.env.TEST_DATABASE_URL || "";
    const runtime = process.env.DATABASE_URL || "";
    if (runtime && runtime.trim() === raw.trim()) {
      console.error("TEST_DATABASE_URL 不得与 DATABASE_URL 相同");
      process.exit(1);
    }
    const url = new URL(raw);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      console.error("TEST_DATABASE_URL 必须使用 postgres:// 或 postgresql:// 协议");
      process.exit(1);
    }
    const baseDb = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (!baseDb || baseDb.includes("/") || !(baseDb.endsWith("_test") || baseDb.endsWith("-test"))) {
      console.error(`TEST_DATABASE_URL 数据库名必须以 _test 或 -test 结尾，当前为: ${baseDb}`);
      process.exit(1);
    }
    const allowRemote = ["1", "true", "TRUE"].includes(process.env.ARC_FLOW_ALLOW_REMOTE_TEST_DATABASE || "")
      || ["1", "true", "TRUE"].includes(process.env.HARNESS_GATE_ALLOW_REMOTE_TEST_DATABASE || "");
    const localHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
    if (!localHosts.has(url.hostname) && !allowRemote) {
      console.error(`TEST_DATABASE_URL 主机必须是本地地址，当前为: ${url.hostname}`);
      process.exit(1);
    }
    const isolatedDb = "arc_admin_fullstack_smoke_test";
    const isolatedUrl = new URL(raw);
    isolatedUrl.pathname = `/${isolatedDb}`;
    const port = url.port || "5432";
    const user = decodeURIComponent(url.username || "postgres");
    console.log([baseDb, url.hostname, port, user, isolatedDb, isolatedUrl.toString()].join(" "));
  '
)

ADMIN_MODE=""
CONTAINER_BIN=""
CONTAINER_NAME="${ARC_ADMIN_TEST_PG_CONTAINER:-arc-admin-test-pg}"
CONTAINER_PORT="${ARC_ADMIN_TEST_PG_PORT:-5433}"

if command -v psql >/dev/null 2>&1; then
  ADMIN_MODE="psql"
else
  for candidate in docker podman; do
    if command -v "${candidate}" >/dev/null 2>&1; then
      if [ "${TEST_DB_PORT}" = "${CONTAINER_PORT}" ] \
        && "${candidate}" inspect -f '{{.State.Running}}' "${CONTAINER_NAME}" 2>/dev/null | grep -qx true; then
        ADMIN_MODE="container"
        CONTAINER_BIN="${candidate}"
        break
      fi
    fi
  done
fi

run_admin_sql() {
  local sql="$1"
  if [ "${ADMIN_MODE}" = "psql" ]; then
    psql "${TEST_DATABASE_URL}" -v ON_ERROR_STOP=1 -q -c "${sql}" >/dev/null
  elif [ "${ADMIN_MODE}" = "container" ]; then
    "${CONTAINER_BIN}" exec "${CONTAINER_NAME}" \
      psql -U "${TEST_DB_USER}" -d "${BASE_DB_NAME}" -v ON_ERROR_STOP=1 -q -c "${sql}" >/dev/null
  fi
}

SERVER_PID=""
ISOLATED_CREATED=0

cleanup() {
  if [ -n "${SERVER_PID}" ] && kill -0 "${SERVER_PID}" 2>/dev/null; then
    kill "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
  fi
  if [ "${ISOLATED_CREATED}" -eq 1 ]; then
    run_admin_sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${ISOLATED_DB_NAME}' AND pid <> pg_backend_pid();" || true
    run_admin_sql "DROP DATABASE IF EXISTS \"${ISOLATED_DB_NAME}\";" || true
  fi
}

trap cleanup EXIT INT TERM

if [ -n "${ADMIN_MODE}" ]; then
  run_admin_sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${ISOLATED_DB_NAME}' AND pid <> pg_backend_pid();" || true
  run_admin_sql "DROP DATABASE IF EXISTS \"${ISOLATED_DB_NAME}\";"
  run_admin_sql "CREATE DATABASE \"${ISOLATED_DB_NAME}\";"
  ISOLATED_CREATED=1
  export DATABASE_URL="${ISOLATED_DATABASE_URL}"
else
  export DATABASE_URL="${TEST_DATABASE_URL}"
fi

export APP_ENV=test
export AUTO_MIGRATE=false
export PORT=18081
export CORS_ALLOWED_ORIGINS=http://localhost:4300
export LOG_FORMAT=json
export RUST_LOG=warn,sqlx=warn,tower_http=warn
export SERVICE_NAME=arc-admin-fullstack-smoke
export WEBAUTHN_RP_ID=localhost
export WEBAUTHN_RP_ORIGIN=http://localhost:4300
export BOOTSTRAP_ADMIN_USERNAME=fullstack_admin
export BOOTSTRAP_ADMIN_PASSWORD=Fullstack-Smoke-Password-2026!
export BOOTSTRAP_ADMIN_DISPLAY_NAME=全栈测试管理员
export BOOTSTRAP_ADMIN_EMAIL=fullstack-admin@example.test

BIN_DIR="${BACKEND_BIN_DIR:-${REPOSITORY_ROOT}/backend/target/debug}"
if [ ! -x "${BIN_DIR}/migrate" ] || [ ! -x "${BIN_DIR}/bootstrap_admin" ] || [ ! -x "${BIN_DIR}/arc-admin-backend" ]; then
  cargo build --quiet --locked --manifest-path "${BACKEND_MANIFEST}" \
    --bin migrate --bin bootstrap_admin --bin arc-admin-backend
  BIN_DIR="${REPOSITORY_ROOT}/backend/target/debug"
fi

"${BIN_DIR}/migrate"
"${BIN_DIR}/bootstrap_admin"

"${BIN_DIR}/arc-admin-backend" &
SERVER_PID=$!
wait "${SERVER_PID}"
