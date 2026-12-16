# 安全策略（Security Policy）

## 安全漏洞上报

请勿在公开 Issue 或 Pull Request 中披露疑似安全漏洞（包括认证绕过、越权访问、CSRF/MFA 缺陷、SQL 注入或敏感信息泄露）。

请通过仓库的 **GitHub Security Advisories**（`Security -> Advisories -> Report a vulnerability`）提交私密报告，并尽量提供：

1. 受影响版本或提交哈希；
2. 最小复现步骤与影响范围评估；
3. 潜在缓解建议（如有）。

## 模板派生项目安全责任

从本模板创建的业务项目在上线生产前，必须独立完成以下安全基线配置：

- 重新生成强随机的 `POSTGRES_PASSWORD`、`MFA_ENCRYPTION_KEY` 与会话配置，严禁复用示例配置；
- 配置真实 HTTPS TLS 证书、明确的 `CORS_ALLOWED_ORIGINS`、`TRUSTED_PROXY_CIDRS` 以及生产域名的 `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_ORIGIN`；
- 使用 `bootstrap_admin` 初始化高强度管理员密码并为高权限角色启用强制 MFA；
- 按 [`docs/production-deployment.md`](docs/production-deployment.md) 与 [`docs/security-roadmap.md`](docs/security-roadmap.md) 完成发布前安全验收。
