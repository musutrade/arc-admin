# 变更日志

本项目遵循语义化版本。每个发布版本必须对应一个不可移动的同名 Git 标签，派生项目升级时使用标签内容作为三方合并基线。

## [未发布]

### 破坏性变更

- 工作流与审计门禁全面迁移至 GateHouse (`harness-gate`) schema v2（`.harness-gate/{flow,audit,secrets}.toml`），替代历史自研 `cargo flow` / `codex-audit-pipeline`；
- audit 配置要求显式声明 `version = 2`、`[engine]`、`comment_syntax` 及结构化 allowlist（`path-prefix` 或 `regex`）；
- 前后端新增 `CRAP <= 10` 生产函数门禁（`scripts/check-crap.mjs`、`backend.crap` / `frontend.crap`）。

### 新增与改进

- **PostgreSQL 升级至最新稳定版 19.0**：生产镜像升级为 `postgres:19.0-trixie` 并适配 PG 18+/19 数据卷挂载路径（`/var/lib/postgresql` 与独立 WAL 归档目录 `/var/lib/postgresql-wal-archive`），本地与 CI 测试统一采用 `postgres:19.0-alpine`（tmpfs）；
- **模板与脚手架体系升级**：新增一键业务域脚手架 `scripts/scaffold-feature.{mjs,sh}`；补齐业务表迁移、Angular 22 特性页/路由/单测、Rust 集成测试等 5 个模板并全面升级既有 8 个模板；修复 `init-project`、`adopt-project`、`upgrade-framework` 缺陷并新增 `--dry-run` 与空目录清理；补齐 `.github/PULL_REQUEST_TEMPLATE.md`、`.github/ISSUE_TEMPLATE/` 与 `SECURITY.md`，移除 4.1MB 追踪冗余 `extracted/`；
- **共享 UI 组件库与视觉升级**：建设 `frontend/src/app/shared/ui/`（12 个共享组件），统一全站 9 个弹窗与 9 个页面的视觉、交互、暗黑模式与键盘无障碍体验；
- **全栈安全与性能加固**：补齐用户/角色支配关系校验、数据范围子集校验、TOTP 防重放与挂起 MFA 挑战吊销、事务内连接复用与分页上限保护；升级 Angular 至 `22.3.x`，`npm audit` 漏洞清零；
- **CI 缓存优化**：启用 `Swatinem/rust-cache@v2`、`cargo-audit` 缓存与复用 composite actions。

### 升级说明

- 从旧版迁移到 GateHouse 门禁时，先运行 `./scripts/install-gatehouse.sh`、`git config core.hooksPath .harness-gate/hooks`，并安装 `rustup component add llvm-tools-preview` 与 `cargo install cargo-llvm-cov --locked`；
- 从 PostgreSQL 17 或更早版本升级到 PostgreSQL 19.0 时，官方镜像已将默认 `PGDATA` 迁至 `/var/lib/postgresql/19/docker` 且数据卷目标变更为 `/var/lib/postgresql`，升级已有生产数据卷前请先完成备份与版本迁移演练；
- 升级后执行 `cd frontend && npm ci` 同步 Angular `22.3` 依赖，再运行 `harness-gate verify --all` 验收。

## [v2.3.0] - 2026-08-08

### 新增

- 用户目录改为服务端搜索、角色筛选、排序和分页，避免前端并发拉取全部用户；
- 由 Rust DTO 生成 OpenAPI 3.1，再生成 Angular DTO/API Client，并增加契约漂移门禁；
- 增加连接真实 Angular、Axum 与一次性 PostgreSQL 的跨端冒烟测试；
- 增加 RustSec、`cargo deny`、CodeQL、Trivy 镜像扫描和 SPDX SBOM 工作流；
- 增加 Prometheus 应用与连接池指标、Blackbox 内部探测、外部心跳接入说明，以及可选的 OpenTelemetry/Tempo 链路追踪；
- 审计日志增加来源指纹、数据库级只追加保护、JSON Lines 归档、SHA-256 清单与保留任务。

### 升级说明

- 前端不再维护手写 API 字段定义；修改接口时先更新 Rust DTO 与 `backend/src/openapi.rs`，再运行 `npm run generate:api:all`；
- 生产环境应配置独立的审计归档目录与异地不可变存储，并按 `docs/audit-retention.md` 执行恢复演练；
- Prometheus、Blackbox 和 Tempo 通过 `arc-admin-monitoring` 容器网络访问应用；真正的外部可用性监测仍需部署在故障域之外；
- Tempo 与高合规参数默认不启用，只有明确的数据分类、保留策略和容量预算后才应使用。

## [v2.2.0] - 2026-08-08

### 新增

- 增加组织、层级部门、角色数据范围和统一 `ActorContext`，用户目录、仪表盘与审计日志按数据范围查询；
- CRUD 模板默认传递 Actor，并在 Repository SQL 中强制过滤组织、部门树和资源所有者；
- 增加前后端多阶段非 root 镜像、TLS 反向代理、资源限制、健康检查和最小生产 Compose；
- 增加独立 migration job、数据库连接池与查询超时配置，以及 PostgreSQL 备份、PITR 和恢复演练文档。

### 升级说明

- 迁移会创建默认组织和根部门，并把历史用户及审计记录归入该组织；现有业务数据表需按数据范围文档补齐归属列；
- 生产环境 `AUTO_MIGRATE` 默认关闭，部署流程必须先运行 `/app/migrate`；开发环境仍默认自动迁移；
- 角色新增 `dataScope` 字段。内置角色由迁移赋予默认范围，自定义角色默认仅本人；
- 使用生产 Compose 前必须配置真实 TLS 证书、数据库凭据和 `DATABASE_URL`，并把 WAL 归档复制到独立故障域。

## [v2.1.0] - 2026-08-08

### 安全

- 登录失败限制扩展为账号、来源 IP、账号与来源 IP 组合三个独立哈希桶；
- 增加受信代理网段配置，只有受信反向代理的转发链才参与来源 IP 判定；
- 所有实际会话撤销统一写入 `auth.session.revoked`，包含撤销原因和数量且不记录原始 IP；
- 将 `super_admin` 多因素认证列入安全待办，并定义无降级旁路的验收条件。

### 升级说明

- 反向代理部署应按 `backend/.env.example` 配置 `TRUSTED_PROXY_CIDRS`；直连部署保持为空；
- 可按企业 NAT 和攻击面调整 `LOGIN_IP_MAX_FAILURES` 与 `LOGIN_ACCOUNT_IP_MAX_FAILURES`，配置值必须为正整数；
- 本版本不新增数据库结构，既有 `auth_login_attempts` 表会按新的哈希键自然承载三个限流维度。

## [v2.0.0] - 2026-08-08

### 安全

- 使用数据库持久化的 256-bit 随机会话替代浏览器可读 JWT，数据库仅保存会话与 CSRF Token 的 SHA-256 哈希；
- 会话 Cookie 启用 HttpOnly、`SameSite=Strict`，生产环境额外启用 `Secure` 与 `__Host-` 前缀；
- 所有受保护写请求增加会话绑定的双提交 CSRF 校验；
- 增加多实例共享的登录失败窗口与账号锁定、单用户会话上限、空闲/绝对过期和过期数据清理；
- 登录成功、登录失败和退出登录写入结构化安全审计，密码变更与管理员重置会撤销已有会话；
- 用户密码策略统一为 12-128 个字符，引导超级管理员仍要求至少 16 个字符。

### 变更

- 登录响应删除 `accessToken`、`tokenType` 和 `expiresIn`，改为返回 `expiresAt` 与用户信息；
- Angular 删除 Web Storage 认证凭据，改用 Cookie 凭据与 CSRF 拦截器，并增加服务端退出接口；
- 删除 `JWT_SECRET`、`TOKEN_TTL_SECS`，增加会话寿命、会话上限和登录锁定配置。

### 升级说明

- 前后端必须同时升级，旧 Bearer 客户端与新 Cookie 会话接口不兼容；升级后需清理浏览器中的 `arc-auth` Local/Session Storage；
- 生产环境前后端必须处于同一站点并使用 HTTPS；跨 origin 部署需明确配置 `CORS_ALLOWED_ORIGINS`，不能使用 `*`；
- 部署前检查并按 `backend/.env.example` 补齐新的会话配置，旧 JWT 环境变量不再读取；
- 数据库启动迁移会新增 `auth_sessions` 与 `auth_login_attempts`，不会迁移或继续接受旧 JWT，所有用户需要重新登录。

## [v1.1.0] - 2026-08-08

### 新增

- 增加运行时产品配置和一次性项目初始化命令；
- 建立前后端业务扩展边界与业务权限模板；
- 增加模板质量门禁、结构化请求日志、Loki、Alloy 和 Grafana 集中日志；
- 增加基于版本标签、框架文件清单和三方合并的派生项目升级命令。

### 安全

- 禁用历史默认管理员，改为显式安全初始化；
- 加固超级管理员授权、会话撤销、事务一致性和 RBAC 审计；
- 增加生产 JWT、CORS、敏感日志和错误响应保护。

### 升级说明

- `v1.1.0` 是首个支持自动升级的基线版本；更早版本需要先人工合并到本版本。
- 从本版本开始，数据库迁移文件使用 UTC 时间戳版本，降低框架与业务迁移重名风险。

## [v1.0.0] - 2026-08-08

- 提供 Angular、Axum、PostgreSQL RBAC 管理基础功能。
