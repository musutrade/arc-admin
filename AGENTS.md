# 项目全局公约（Angular 22 + Rust 双端工作流）

## 📁 目录结构

```
仓库根/
├── frontend/                  # Angular 22 + Material M3 前端
├── backend/                   # Rust + Axum + SQLx 后端（handlers/services/repositories/models）
├── templates/                 # 业务代码模板（由 scripts/check-templates.mjs 校验）
└── .harness-gate/             # GateHouse (harness-gate) schema v2 门禁配置
    ├── flow.toml              # 范围路由、测试与 CRAP 门禁编排
    ├── audit.toml             # 架构分层与 SQL 写入硬性规则
    ├── secrets.toml           # 密钥扫描规则
    └── hooks/pre-commit       # pre-commit 极薄启动器
```

所有命令从仓库根执行；安装固定版本门禁 CLI 执行 `./scripts/install-gatehouse.sh`。禁止读取 `node_modules/`、`target/`；查看审计明细以 `.harness-gate/reports/review_context.json` 为准。

## 🔐 门禁与质量红线
- 不得绕过 `.harness-gate/hooks/` 及其调用链；修改 `.harness-gate/` 配置前须执行 `harness-gate config check` 校验 schema。
- **数据库写入隔离**：SQL 写操作（INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE、`.execute()`/`.exec()`）只允许出现在 `repositories/`、`db.rs`、`migrations/`、`tests/`、`seed/`；禁止直连生产库，测试统一使用隔离的 `TEST_DATABASE_URL`（本地可用 `./scripts/test-db.sh up`）。
- **CRAP 门禁**：前后端生产函数须满足 `CRAP <= 10`（由 `harness-gate verify` 自动执行 `backend.crap` 与 `frontend.crap`）；超标函数必须通过拆分复杂度或补齐测试达标，禁止调高阈值或跳过门禁。
- **模板优先**：新增 CRUD / Repository / Service / Angular Service / Model 时，先检查 `templates/` 是否存在对应 `.tmpl` 并基于模板替换 `{{PLACEHOLDER}}`。

## 🧭 工作流与提交安全
1. 编码前执行 `harness-gate scope` 确定受影响组件（`backend` / `frontend` / `fullstack` / `workflow`）。
2. 开发期间按组件运行 `harness-gate verify --components <组件>`；若失败且日志为 JSON Lines，优先用 `harness-gate parse-logs` 定位 `ERROR` 对应 `trace_id` 与根因。
3. 推送远端前必须执行 `harness-gate verify --all`。
4. 提交仅允许使用 `git add <变更文件清单>` 与 `git commit -m "..."`（pre-commit 自动执行 `harness-gate hook`）；允许普通 `git push` 及创建/更新 PR，**严禁** `git push --force`、`git push --force-with-lease`、`git reset --hard`。

## ⚡ Angular 22 前端规范
- 遵循 [angular.dev/ai/develop-with-ai](https://angular.dev/ai/develop-with-ai) 最新规范：
  - 始终使用 standalone 组件/指令/管道，**不显式声明** `standalone: true` 与 `changeDetection: ChangeDetectionStrategy.OnPush`（v22 默认生效）。
  - 使用 `signal()`、`computed()`、`linkedSignal()`、`input()`、`output()`、`model()`；禁止对 signal 调用 `mutate`。
  - 宿主机绑定统一写在装饰器 `host` 对象内，禁止使用 `@HostBinding` / `@HostListener`。
  - 单例服务优先使用 `@Service()`（替代 `@Injectable({ providedIn: 'root' })`），统一使用 `inject()` 替代构造注入。
  - 表单优先使用 Signal Forms（`@angular/forms/signals`）；模板使用 `@if`/`@for`/`@switch` 与 `class`/`style` 绑定，禁止引入 `CommonModule`、`ngClass`、`ngStyle` 与 `any`。
  - 特性路由统一懒加载（`loadComponent`）；静态图片使用 `NgOptimizedImage`（内联 base64 图片除外）。

## 🌐 界面语言与 UI 规范
- 视觉与组件规范以 [v2 设计规范](docs/design/v2/README.md) 与 [UI 与 CSS 规范](docs/ui-design-system.md) 为准。
- 用户可见文案（标题、按钮、标签、提示、错误消息、Tooltip、ARIA）统一使用简体中文；`RBAC`、`API`、角色/权限代码、接口字段及用户录入内容不自动翻译。
- 新增或修改页面与弹窗须优先复用 `frontend/src/app/shared/ui/` 共享组件与 `appButton` 指令；禁止 `frontend/src/app/pages/<feature>` 跨业务目录互相引用私有代码/样式，禁止业务组件硬编码十六进制颜色、回退使用已废弃按钮类（`.btn-primary`/`.btn-outline`/`.btn-danger`/`.row-btn`/`.reset-filters`）或 `!important`（由 GateHouse 门禁 `.harness-gate/audit.toml` 与 `frontend.pages-boundaries` 自动阻断）。
- 图标按钮须提供中文 Tooltip、可访问名称及禁用/加载状态；布局须覆盖桌面与移动视口，满足键盘导航、焦点可见与 WCAG AA 对比度要求。
