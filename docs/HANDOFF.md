# 项目状态与交接

更新日期：2026-12-17。长期约定以根目录 `AGENTS.md`、[开发指南](development.md)、[架构说明](architecture.md)、[UI 与 CSS 规范](ui-design-system.md) 和生成的 [OpenAPI 契约](openapi.json) 为准。

## 当前基线

| 领域     | 当前状态                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------ |
| 版本     | 框架 `v2.3.0`（含后续未发版演进）；Node.js `24.18.0`；Rust `stable`；Angular `22.3` / Material `22.1`；PostgreSQL `19.0` |
| 工作流   | `harness-gate`（GateHouse）统一范围检测、Secret Scan、架构审计、格式、lint、编译、测试、`CRAP <= 10` 门禁与报告 |
| 后端分层 | Handler → Service → Repository → PostgreSQL；SQL 写入位置和反向依赖由 auditor 阻断                     |
| 认证     | HttpOnly Cookie 服务端会话、CSRF、三维登录限流、会话上限、即时撤销和安全审计                           |
| MFA      | `super_admin` 强制 TOTP；支持通行密钥、恢复码、敏感操作 step-up 和会话撤销                             |
| RBAC     | 组织、层级部门、用户、角色、权限目录、角色授权，以及 organization/department/self 数据范围             |
| 契约     | Rust DTO/utoipa 生成 OpenAPI 3.1，再生成 Angular DTO 与 API Client；漂移由门禁阻断                     |
| 前端     | Angular 22 standalone、signals、zoneless、Signal Forms、真实 API、权限守卫、亮暗主题和运行时产品配置   |
| UI       | 22 项 `shared/ui/` 共享组件与 `appButton` 指令覆盖全部页面与弹窗；v2 暖橙主题、WCAG 2.1 AA 自动对比度单测、Bento 真实趋势图、成员面板内联编辑与 GateHouse 前端防破窗规则均已落地 |
| 模板     | `templates/` 13 个全栈业务模板 + `scripts/scaffold-feature.sh` 一键脚手架 + 初始化/登记/升级工具链     |
| 响应式   | Desktop Chrome 与 Pixel 7 双端覆盖；审计日志在手机切换卡片，权限分配保留可操作的固定末列               |
| 无障碍   | 跳转链接、唯一 main landmark、表格 caption、`scope="col"`、`MatTooltip`、焦点管理、状态播报与减少动效 |
| 测试     | ESLint、Prettier、175 项 Angular 单测、Playwright 桌面/移动端 E2E、Rust/PostgreSQL 集成测试、全栈 smoke 与前后端 `CRAP <= 10` |
| 运维     | 生产 Compose、独立 migration、JSON 日志、Prometheus/Loki/Grafana、Blackbox、可选 Tempo、备份与审计归档 |
| 供应链   | Dependabot、RustSec、`cargo deny`、CodeQL、Trivy 镜像扫描和 SPDX SBOM                                  |

## 常用命令

```bash
./scripts/install-gatehouse.sh
export TEST_DATABASE_URL="$(./scripts/test-db.sh up)"
harness-gate doctor
harness-gate scope
harness-gate verify
harness-gate verify --all
```

前端视觉复核：

```bash
cd frontend
VISUAL_REVIEW=1 npm run e2e -- --project=chromium --project=mobile-chromium
```

后端集成测试与全栈冒烟通过 `./scripts/test-db.sh up` 启动本地 `postgres:19.0-alpine`（tmpfs）常驻容器提供 `TEST_DATABASE_URL`，测试按次自动创建并销毁临时逻辑库；也可显式导出指向其他隔离测试库的 `TEST_DATABASE_URL`。测试库不得与开发库或生产库相同。

## 生产环境仍需完成

这些事项依赖具体域名、基础设施、密钥和责任人，不能由仓库默认值代替：

1. 配置真实 TLS、`DATABASE_URL`、`MFA_ENCRYPTION_KEY`、WebAuthn RP 与 CORS origin，并完成 MFA 全流程演练；
2. 配置 Grafana 联系点和通知策略，验证 `Firing` 与 `Resolved` 均能送达；
3. 在应用故障域之外配置 HTTPS 心跳，覆盖主机、网络、证书、代理和应用整体故障；
4. 保护 `main`，将 Quality gate、Backend verification、Frontend verification 设为 required checks，并启用 secret scanning 与 push protection；
5. 将审计归档、SBOM、备份和发布证据写入权限独立的不可变存储，并执行恢复演练；
6. 根据业务 RPO/RTO、数据分类、司法辖区与合同要求补齐高合规控制；
7. 继续完成 [代码审计工具生产化待办](audit-template-production-todo.md) 中 P1/P2 的词法边界、稳健性、性能和跨平台验证。

## 已知边界

- 漏洞库和容器镜像结果会随时间变化，真实结论以 GitHub Actions 的 PR 和定时安全任务为准；
- 同一 Docker 环境中的 Blackbox 和 Tempo 无法覆盖整机或区域故障，也不是不可变证据库；
- 数据库触发器、宿主机卷和本机日志都受其管理员控制，高合规证据必须外置；
- 前端权限只改善体验，所有新增 API 与行级数据范围仍必须在后端强制执行；
- `harness-gate` auditor 是确定性补充门禁，不能替代语言解析器、Clippy、ESLint、CodeQL 或人工安全评审。
