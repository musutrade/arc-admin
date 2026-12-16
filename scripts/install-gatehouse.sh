#!/usr/bin/env bash
set -euo pipefail

# 安装固定版本的 GateHouse (harness-gate) 预编译二进制，并按官方 SHA-256 清单严格校验。
# 如需完整 Sigstore 证书签名校验，可使用 GateHouse 官方 tag 的 install.sh：
#   https://raw.githubusercontent.com/musutrade/GateHouse/v0.14.1/install.sh

VERSION="${GATEHOUSE_VERSION:-v0.14.1}"
INSTALL_DIR="${HOME}/.local/bin"

while [ $# -gt 0 ]; do
  case "$1" in
    --install-dir)
      INSTALL_DIR="${2:?--install-dir 需要路径参数}"
      shift 2
      ;;
    --help|-h)
      echo "用法: $0 [--install-dir <DIR>]"
      exit 0
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 1
      ;;
  esac
done

OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}/${ARCH}" in
  Linux/x86_64|Linux/amd64)
    ASSET="harness-gate-linux-amd64"
    EXPECTED_SHA256="6b4f36d432266e43e22d82776729d76f04098c5cf63ae2295f508359a37e060c"
    ;;
  Darwin/arm64|Darwin/aarch64)
    ASSET="harness-gate-macos-arm64"
    EXPECTED_SHA256="1418fa0598730720713cc1452ee0a4856ca7defbc70b4aa10d4d587368233f81"
    ;;
  Darwin/x86_64|Darwin/amd64)
    ASSET="harness-gate-macos-amd64"
    EXPECTED_SHA256="43e3975c44c7609d3eafcab8523ee588130313f7807d634ddc75df8ab291301c"
    ;;
  *)
    echo "暂不支持的平台: ${OS}/${ARCH}，请改用 cargo install harness-gate --version ${VERSION#v} --locked" >&2
    exit 1
    ;;
esac

if [ "${VERSION}" != "v0.14.1" ]; then
  echo "本脚本仅绑定已审核的 GateHouse v0.14.1 摘要，拒绝未知版本: ${VERSION}" >&2
  exit 1
fi

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "未找到 sha256sum 或 shasum，无法校验二进制完整性" >&2
    exit 1
  fi
}

mkdir -p "${INSTALL_DIR}"
TARGET="${INSTALL_DIR}/harness-gate"

if [ -x "${TARGET}" ] && [ "$(sha256_file "${TARGET}")" = "${EXPECTED_SHA256}" ]; then
  echo "harness-gate ${VERSION} 已就绪且摘要匹配: ${TARGET}"
  exit 0
fi

TMP_FILE="$(mktemp "${INSTALL_DIR}/.harness-gate.XXXXXX")"
trap 'rm -f "${TMP_FILE}"' EXIT

URL="https://github.com/musutrade/GateHouse/releases/download/${VERSION}/${ASSET}"
curl --fail --show-error --location --proto '=https' --tlsv1.2 -o "${TMP_FILE}" "${URL}"

ACTUAL_SHA256="$(sha256_file "${TMP_FILE}")"
if [ "${ACTUAL_SHA256}" != "${EXPECTED_SHA256}" ]; then
  echo "SHA-256 校验失败: 期望 ${EXPECTED_SHA256}，实际 ${ACTUAL_SHA256}" >&2
  exit 1
fi

chmod 0755 "${TMP_FILE}"
mv -f "${TMP_FILE}" "${TARGET}"
echo "已安装并校验 harness-gate ${VERSION}: ${TARGET}"
"${TARGET}" --version
