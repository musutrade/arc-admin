# 项目全局公约（Angular + Rust 双端工作流）

## 📁 目录结构

```
仓库根/
├── frontend/                  # Angular 22 + Material M3 前端
├── backend/                   # Rust + Axum + SQLX 后端（handlers/services/repositories/models）
├── templates/                 # 项目业务代码模板（由 scripts/check-templates.mjs 校验）
└── .harness-gate/             # GateHouse (harness-gate) schema v2 项目配置与门禁规则
    ├── flow.toml              # 范围路由、步骤与门禁编排
    ├── audit.toml             # 架构与 SQL 写入硬性规则
    ├── secrets.toml           # 密钥扫描规则
    └── hooks/pre-commit       # pre-commit 极薄启动器
```

所有命令从仓库根执行，`harness-gate` 通过 `.harness-gate/flow.toml` 自动定位仓库根。安装固定版本可执行 `./scripts/install-gatehouse.sh`。

## 🔐 GateHouse 门禁保护
- `.harness-gate/hooks/` 及其调用链不得通过改代码绕过审计、测试或提交门禁。
- 项目行为、流程范围和规则调整只能依据项目要求修改 `.harness-gate/` 下的配置文件；修改前应通过 `harness-gate config check` 确认配置项属于现有 schema 支持范围，不得借配置变更规避安全红线。
- `harness-gate` CLI 由 [musutrade/GateHouse](https://github.com/musutrade/GateHouse) 独立交付，业务仓库不再内嵌门禁源码；若现有能力无法满足需求，应在变更说明中记录限制并请求人工维护。

## ⛔ 数据库安全红线
- SQL 写操作（INSERT/UPDATE/DELETE/DROP/ALTER/TRUNCATE、`.execute()`/`.exec()`）**只允许出现在 Repository / db / migrations / tests / seed 层**。
- Service、Handler、路由层出现写操作 SQL 会被 auditor 硬性扫描判定为 blocker，直接打回。
- AI 或任何子代理禁止直接连接生产数据库；测试一律走显式隔离的 `TEST_DATABASE_URL`（本地可用 `./scripts/test-db.sh up` 启动常驻测试库，测试内部按次创建并销毁临时逻辑库）。

## 🚫 读取策略（Token 节约 + 准确性平衡）
- **默认不读源码**。编码/修复阶段先读 `.harness-gate/reports/review_context.json`（完整明细，含文件:行号），按行号精准读取，单次 ≤ 200 行。
- **reviewer 子代理例外**：允许读取 `.harness-gate/reports/changed_files.txt` 中列出的变更文件（评审必须基于真实代码）。
- 严禁读取 `node_modules/`、`target/` 目录。
- `.harness-gate/reports/review_context.md` 是截断版（≤4KB），只用于给 LLM 展示；**判定以 review_context.json 完整数据为准**。

## 🔧 代码修复输出规范
1. 禁止输出整个文件。
2. 必须使用 `git diff` 补丁格式，仅输出改动部分：
   ```diff
   --- a/backend/src/services/user.rs
   +++ b/backend/src/services/user.rs
   @@ -40,7 +40,7 @@
   -    let data = cache.get(key).unwrap();
   +    let data = cache.get(key)?;
   ```
3. 多文件修改时，每个文件单独一个 diff 块。

## 🤖 状态码协议
### Reviewer
- `PASS:0` → 无违规，进入下一环节。
- `FAIL:文件:行号,...` → 按补丁格式修复指定行号，重新提交审核。
### Tester
- `PASS:0` → 测试通过，执行本地提交。
- `FAIL:错误简述` → 定位问题，按补丁格式修复，重新测试。
### 熔断
- 连续 2 次收到相同文件+行号的 `FAIL` → 输出 `⛔ 熔断: 连续违规未修复，请求人工介入`，终止循环。

## 📁 模板优先策略
- 涉及 CRUD / Repository / Service / Angular Service / Model 时：
  1. 先检查 `templates/` 是否存在对应 `.tmpl`。
  2. 存在则禁止从零编写，先读模板，仅替换 `{{PLACEHOLDER}}`。

## 🧭 变更范围路由（替代 git diff HEAD~1）
- 编码前先执行：`harness-gate scope`。
- `scope` 支持默认工作区、`--staged`（pre-commit）、`--base <ref>`（PR 增量）和 `--all`（完整验证），并写入 `scope.json`。
- 以输出的 backend / frontend / fullstack / workflow components 决定调用哪些 reviewer 与测试范围：
  - 仅 backend → `reviewer-rust`，执行 `harness-gate verify --components backend`
  - 仅 frontend → `reviewer-angular`，执行 `harness-gate verify --components frontend`
  - 跨端契约/全栈 → 执行 `harness-gate verify --components fullstack`
  - 双端 → 串行调用两端
- 判定顺序由 `harness-gate verify` 固定为：secret scan → 审计门禁 → lint/compile/test/build → LLM reviewer（可选）。

## 🔒 提交安全
- 提交变更时仅允许使用 `git add <变更文件清单>` 和 `git commit -m "..."`。
- 允许执行普通 `git push`，并允许创建或更新 PR。
- **严禁** `git push --force` / `git push --force-with-lease` / `git reset --hard`。
- 提交完成后输出：`✅ 代码已提交，可执行 git push 并创建或更新 PR。`
- 提交前快速门禁由 `.harness-gate/hooks/pre-commit` 执行（lint + 审计），完整测试不在提交钩子里跑。
- 提交到远端前必须执行 `harness-gate verify --all`；该命令不会修改源码，后端与全栈测试只使用隔离的 `TEST_DATABASE_URL`。

## 🧠 错误诊断规范
- `tester` 返回失败时，按顺序排查：
  1. 若日志为 JSON Lines：优先取 `level == "ERROR"` 的日志所在 `trace_id`（`harness-gate parse-logs` 已按此实现），再回溯同 trace_id 的 info 日志。
  2. 检查错误上下文中 `error` 字段，那是根因。
  3. 若无非结构化日志，直接看测试报告失败详情。

## 🌐 界面语言
- 用户可见文案统一使用简体中文，包括标题、按钮、表单标签、提示、错误消息、Tooltip 和 ARIA 标签。
- `RBAC`、`API`、角色代码、权限代码、接口字段及用户自行录入的内容属于技术或业务数据，不做自动翻译。
- 新增功能不得引入未翻译的英文界面文案；当前系统不提供语言切换，也不维护第二套翻译资源。

## 🎨 页面 UI 与 CSS 规范
- 页面必须遵循现有 Angular + Material M3 设计体系，优先复用已有组件、主题变量、布局模式和图标库，不得为单个页面另起一套视觉语言。
- UI 以业务操作和信息扫描为中心：保持层级清晰、间距和控件尺寸一致，避免无必要的装饰性渐变、悬浮大卡片、重复嵌套卡片和过度圆角。
- 工具按钮使用现有图标库（优先 Lucide 或项目已启用的图标），图标按钮必须提供中文 Tooltip、可访问名称和明确的禁用/加载状态；二元设置使用开关或复选框，选项集合使用菜单、标签页或分段控件。
- CSS 必须采用响应式布局，覆盖桌面和移动端；固定格式的工具栏、网格、按钮和面板应使用稳定尺寸约束，防止文本、图标或状态变化造成布局抖动、重叠或溢出。
- 新增样式应优先使用组件样式和主题 token，避免全局污染、深层选择器、重复颜色值和 `!important`；颜色、字号、边框、阴影和圆角应与现有主题保持一致，并确保足够的文字与控件对比度。
- 页面必须满足键盘操作、焦点可见、语义化结构和必要 ARIA 属性等可访问性要求；界面文案仍遵守本公约的简体中文要求。
- 完成前应在桌面和移动视口检查页面截图或实际交互，确认无文字截断、元素遮挡、横向溢出、空白内容或不可操作控件。

## 🔄 完整工作流
```
用户发起需求
  → 1. harness-gate scope 确定范围
  → 2. 模板优先：命中 CRUD/Repository/Service 则读模板替换占位符
  → 3. 编码（仅输出 diff 补丁）
  → 4. harness-gate verify（secret → audit → lint/check/test/build）
  → 5. 可选 LLM reviewer：只读变更文件做语义/架构审查
  → 6. harness-gate verify --all 做交付前完整验证
  → 7. 本地提交并按需 push / 创建或更新 PR，pre-commit 调用 harness-gate hook
```
