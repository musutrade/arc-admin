#!/usr/bin/env bash
set -euo pipefail

# 管理本地常驻测试 PostgreSQL 实例（默认端口 5433，使用 tmpfs 内存盘）。
# 镜像仅首次需要，后续测试通过逻辑库隔离直接复用同一实例，避免反复拉镜像与重建容器。

CONTAINER_NAME="${ARC_ADMIN_TEST_PG_CONTAINER:-arc-admin-test-pg}"
HOST_PORT="${ARC_ADMIN_TEST_PG_PORT:-5433}"
POSTGRES_IMAGE="${ARC_ADMIN_TEST_PG_IMAGE:-postgres:16-alpine}"
PG_USER="arc_admin_test"
PG_PASSWORD="arc_admin_test"
PG_DB="arc_admin_test"
TEST_URL="postgres://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${HOST_PORT}/${PG_DB}"

detect_runtime() {
  if [ -n "${CONTAINER_RUNTIME:-}" ]; then
    printf '%s\n' "${CONTAINER_RUNTIME}"
    return
  fi
  for candidate in docker podman; do
    if command -v "${candidate}" >/dev/null 2>&1; then
      printf '%s\n' "${candidate}"
      return
    fi
  done
  echo "未找到 docker 或 podman，请直接使用本机 PostgreSQL 并设置 TEST_DATABASE_URL" >&2
  exit 1
}

wait_ready() {
  local runtime="$1"
  local attempt=0
  while [ "${attempt}" -lt 30 ]; do
    if "${runtime}" exec "${CONTAINER_NAME}" pg_isready -h 127.0.0.1 -U "${PG_USER}" -d "${PG_DB}" >/dev/null 2>&1; then
      return 0
    fi
    attempt=$((attempt + 1))
    sleep 1
  done
  echo "常驻测试 PostgreSQL 在 30 秒内未就绪" >&2
  exit 1
}

cmd="${1:-up}"

case "${cmd}" in
  url)
    printf '%s\n' "${TEST_URL}"
    ;;
  up)
    runtime="$(detect_runtime)"
    if "${runtime}" inspect "${CONTAINER_NAME}" >/dev/null 2>&1; then
      running="$("${runtime}" inspect -f '{{.State.Running}}' "${CONTAINER_NAME}")"
      if [ "${running}" != "true" ]; then
        "${runtime}" start "${CONTAINER_NAME}" >/dev/null
      fi
    else
      "${runtime}" run -d \
        --name "${CONTAINER_NAME}" \
        -p "127.0.0.1:${HOST_PORT}:5432" \
        --tmpfs /var/lib/postgresql/data:rw,noexec,nosuid,size=512m \
        -e "POSTGRES_USER=${PG_USER}" \
        -e "POSTGRES_PASSWORD=${PG_PASSWORD}" \
        -e "POSTGRES_DB=${PG_DB}" \
        "${POSTGRES_IMAGE}" \
        postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null
    fi
    wait_ready "${runtime}"
    printf '%s\n' "${TEST_URL}"
    ;;
  status)
    runtime="$(detect_runtime)"
    if ! "${runtime}" inspect "${CONTAINER_NAME}" >/dev/null 2>&1; then
      echo "未创建常驻测试容器 ${CONTAINER_NAME}"
      exit 1
    fi
    state="$("${runtime}" inspect -f '{{.State.Status}}' "${CONTAINER_NAME}")"
    echo "${CONTAINER_NAME}: ${state} (${TEST_URL})"
    ;;
  clean)
    runtime="$(detect_runtime)"
    if ! "${runtime}" inspect -f '{{.State.Running}}' "${CONTAINER_NAME}" 2>/dev/null | grep -qx true; then
      echo "常驻测试容器 ${CONTAINER_NAME} 未运行，无需清理"
      exit 0
    fi
    stale_dbs="$("${runtime}" exec "${CONTAINER_NAME}" psql -U "${PG_USER}" -d "${PG_DB}" -tAc \
      "SELECT datname FROM pg_database WHERE datistemplate = false AND (datname LIKE 'arc_admin_it_%_test' OR datname LIKE 'arc_admin_smoke_%_test' OR datname = 'arc_admin_fullstack_smoke_test');")"
    if [ -z "${stale_dbs}" ]; then
      echo "无残留临时测试库"
      exit 0
    fi
    while IFS= read -r db; do
      [ -z "${db}" ] && continue
      "${runtime}" exec "${CONTAINER_NAME}" psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 -q \
        -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid();" >/dev/null
      "${runtime}" exec "${CONTAINER_NAME}" psql -U "${PG_USER}" -d "${PG_DB}" -v ON_ERROR_STOP=1 -q \
        -c "DROP DATABASE IF EXISTS \"${db}\";" >/dev/null
      echo "已清理临时测试库: ${db}"
    done <<< "${stale_dbs}"
    ;;
  down)
    runtime="$(detect_runtime)"
    if "${runtime}" inspect "${CONTAINER_NAME}" >/dev/null 2>&1; then
      "${runtime}" rm -f "${CONTAINER_NAME}" >/dev/null
      echo "已停止并移除测试容器 ${CONTAINER_NAME}"
    else
      echo "测试容器 ${CONTAINER_NAME} 不存在"
    fi
    ;;
  *)
    echo "用法: $0 {up|url|status|clean|down}" >&2
    exit 1
    ;;
esac
