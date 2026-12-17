# UI 与 CSS 规范

本文档是 arc-admin 页面设计、实现与评审的统一基线。用户管理和权限目录定义了数据管理页的结构基准；部门、角色、权限分配、审计日志、账号安全和错误页遵循同一视觉语言，并针对各自内容采用响应式呈现。

## 视觉基调

视觉基准为 [v2 暖橙原型与规范](design/v2/README.md)。登录页采用居中标题、同心圆背景和玻璃表单。浏览器标签、登录页与侧栏共用 `frontend/public/arc.svg`。应用名、登录标语和副标题可通过 `config.js` 中的 `appName`、`loginTitle`、`loginSubtitle` 配置。登录标语支持换行。先输入账号和密码，按服务端返回的验证方式展示通行密钥等二次验证操作。

- 以暖灰色作为底色，页面共用背景光晕和颗粒。橙色用于主要操作、选中态和图形，警告用黄色，危险操作用红色。
- `--ui-brand-500` 用于图形，`--ui-brand-600` 承载白字，`--ui-brand-700` 用于链接和焦点。玻璃层上的辅助文字使用加深或提亮的颜色，保证可读性。
- `.ui-glass` 封装玻璃表面。浏览器不支持背景模糊或用户偏好减少透明度时使用实色面板。
- 桌面使用图标导航栏，手机使用底部导航和“更多”菜单。按 `Ctrl+K` 或 `⌘K` 打开快速跳转，按 `/` 聚焦页面搜索。搜索结果遵循现有页面与成员目录权限。
- 成员页在宽度超过 1280px 时并排展示详情，在更窄的窗口使用覆盖面板，手机上全屏显示。新增成员仍使用居中弹窗。仅展示接口提供的统计，账号占比从对应数量和总数计算。

## 规范来源

样式按以下优先级维护：

1. `frontend/src/styles/_tokens.scss`：设计语义的唯一基础，包括字体、间距、圆角、控制高度、动效、亮暗颜色和 Material M3 token 映射；
2. `frontend/src/styles.scss`：两个及以上页面复用的页面模式和组件样式；
3. 页面 `.scss`：只保留页面独有的布局、列宽或内容表现；
4. Angular Material 组件：通过 `--mat-sys-*` 语义变量适配，不在页面内穿透覆盖其内部实现。

新增颜色、尺寸或动效前，先确认现有 `--ui-*` 是否已经表达该语义。只有跨页面确实缺少新语义时才增加 token，并同时补齐亮色、暗色和必要的强制颜色表现。

## 页面结构

标准数据页使用以下层级：

```html
<section class="page">
  <header class="page-header">
    <div>
      <h1>页面标题</h1>
      <p>一句话说明页面用途</p>
    </div>
    <div class="header-actions">主要操作</div>
  </header>

  <section class="stats-grid">可选统计摘要</section>
  <div class="table-card">
    <div class="filter-bar">搜索、筛选和结果数</div>
    <div class="table-scroll">表格、加载、错误或空状态</div>
  </div>
</section>
```

- 每个页面只有一个可感知的 `h1`，标题与说明使用 `.page-header`；
- 桌面内容区左、右内边距分别为 36px 和 32px，1024px 及以下收至 20px，768px 及以下收至 16px；
- 主要操作放在右侧 `.header-actions`，窄屏允许自然换行；
- 统计摘要位于标题与列表之间，使用统一 `.stats-grid` 和 `.stat-card`，不为单页创建另一套卡片视觉；
- 应用壳层提供唯一的 `main` landmark，页面组件不得再嵌套 `<main>`。

## 共享 UI 组件库（`frontend/src/app/shared/ui/`）

新页面和弹窗必须优先复用共享 UI 组件，避免在页面模板中重复复制通用结构：

| 组件 | 选择器 | 用途 |
| --- | --- | --- |
| `PageHeaderComponent` | `app-page-header` | 语义化页面头部（标题、说明、`[pageHeaderActions]` 槽） |
| `SegmentedComponent` | `app-segmented` | 带计数的分段筛选，支持左右方向键、Home 和 End |
| `SearchInputComponent` | `app-search-input` | 带一键清空、`Escape` 清除与可选防抖的搜索输入 |
| `TableSkeletonComponent` | `app-table-skeleton` | 首次加载骨架屏（支持 `prefers-reduced-motion`） |
| `EmptyStateComponent` | `app-empty-state` | 统一空态与错误重试态（错误态自动绑定 `role="alert"`） |
| `StatusBadgeComponent` | `app-status-badge` | 统一状态徽章与语义标签（启用/停用/已暂停/信息/告警） |
| `AlertBannerComponent` | `app-alert-banner` | 统一错误、警告、信息、成功与加载横幅 |
| `PasswordFieldComponent` | `app-password-field` | 适配 Signal Forms（`FormValueControl<string>`）的显隐切换密码输入 |
| `CodeBadgeComponent` | `app-code-badge` | 等宽编码展示与一键复制（含 CDK 剪贴板回退与 `aria-live` 播报） |
| `RecoveryCodesPanelComponent` | `app-recovery-codes-panel` | 登录与安全页共享恢复码展示、复制与 `.txt` 下载面板 |
| `DialogShellComponent` | `app-dialog-shell` | 统一三段式弹窗壳（固定头、关闭按钮、语义图标、可滚动体、固定底栏） |
| `StatsGridComponent` | `app-stats-grid` | 语义化 KPI 统计摘要卡片网格 |
| `PaginationBarComponent` | `app-pagination-bar` | 统一页码分页、游标分页与汇总底栏 |

## 共享样式

| 模式       | 共享类                                                                                                      | 约束                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 页面与标题 | `.page`、`.page-header`、`.header-actions`                                                                  | 优先使用 `<app-page-header>`，不得重复实现宽度和间距   |
| 操作按钮   | `.btn-primary`、`.btn-danger`、`.btn-outline`、`.row-btn`                                                   | 主操作每个区域通常不超过一个；图标按钮须配中文 `MatTooltip` 与 `aria-label` |
| 筛选       | `.filter-bar`、`.filter-right`、`.filter-select-group`、`.filter-select`、`.filter-count`                   | 搜索优先使用 `<app-search-input>`，结果数随筛选更新    |
| 数据表     | `.table-card`、`.table-scroll`、`.data-table`、`.data-table.sticky-actions`、`.table-refresh-bar`           | 使用真实 `table` 语义、唯一 `caption` 与 `scope="col"` |
| 状态       | `.status-badge`、`.status-dot`、`.st-active`、`.st-suspended`                                               | 优先使用 `<app-status-badge>`，颜色与文字同时表达状态  |
| 页面状态   | `.loading-wrap`、`.empty-state`                                                                             | 首次加载用骨架屏，刷新用 `.table-refresh-bar`，空/错用 `<app-empty-state>` |
| 统计摘要   | `.stats-grid`、`.stat-card`、`.stat-label`、`.stat-value-row`                                               | 优先使用 `<app-stats-grid>` 保持统一密度和层级         |

跨页面重复的类应提升到全局样式；只被单页使用、且包含该页业务语义的样式保留在组件内。不要用复制粘贴制造视觉相同但维护分叉的实现。

## Token 与 CSS 规则

- 间距使用 `--ui-space-*` 的 4px 阶梯；常用页面间距为 16px、20px、24px 和 32px；
- 控件高度使用 `--ui-control-sm/md/lg`，移动端可触控目标不小于 40px；
- 小控件、表单和卡片分别使用现有 `--ui-radius-*`，状态胶囊只使用 `--ui-radius-pill`；
- 文本、表面、边框、状态和遮罩全部使用 `--ui-color-*`，页面 SCSS 不写十六进制业务颜色；
- 层级使用 `--ui-shadow-sm/md/lg`，数据表与基础卡片优先使用边框和轻阴影；
- 交互过渡使用 `--ui-duration-*` 和 `--ui-ease-*`，不要用 `transition: all`；
- 选择器保持组件可读性，避免无必要的 `!important`、深层后代选择器和高 specificity；
- 禁止移除焦点轮廓。需要自定义时使用 `--ui-focus-ring` 并保证键盘可见；
- 不以固定高度裁切动态文案，不依赖横向页面滚动承载主要操作。

## 表格与移动端

桌面数据页优先使用语义表格：

- 每张表只提供一个描述内容的 `<caption>`；可视觉隐藏，但不能重复；
- 表头使用 `scope="col"`，行操作列置于末尾并保持足够宽度；
- 加载时设置 `aria-busy`，空状态和错误状态替换数据行或卡片内容；
- 状态、角色和权限等含义必须有文字，不把 tooltip 当作唯一信息来源。

响应式策略按信息密度选择：

- 常规表格由 `.table-scroll` 承载横向滚动，不让整个页面溢出；
- 用户、部门、角色、权限目录和分配表格使用 `.data-table.responsive-rows`。面板内容宽度不超过 768px 时，保留表格语义，按行分区显示数据和操作，取消固定操作列。批量操作模式中显示全选框，窄屏仅在视觉上隐藏表头；
- 审计日志字段多且内容长，面板内容宽度小于 `920px` 时切换为卡片列表，按“动作与时间、操作者、目标、追踪号、详情”顺序展示；
- 筛选栏在窄屏将搜索框单独放一行，多个选择器按可用宽度排列；
- 不能仅靠缩小字体把桌面表格塞进手机。

应用壳层在 `768px` 及以下切换至底部导航。页面可以根据内容使用更小断点，但必须同时在 Desktop Chrome 和 Pixel 7 视口验证。

## 交互状态

每个异步页面都应覆盖四种可见状态：

1. 加载：显示进度和说明，容器设置 `aria-busy="true"`；
2. 成功：显示数据，操作完成后就地更新或重新加载；
3. 空数据：说明当前没有什么，并在用户可解决时提供下一步；
4. 失败：保留页面上下文，显示简洁错误与“重试”，不能留下空白页面。

提交按钮在进行中禁用并显示动作状态；成功反馈使用 `role="status"`，错误使用 `role="alert"`。危险操作必须说明对象和影响，并要求明确确认。除全屏成员面板外，对话框在移动端距离视口边缘至少 8px，关闭后焦点返回触发控件。

## 无障碍

- 保持应用级“跳到主要内容”链接和唯一 `main` landmark；
- 图标按钮、复制按钮、菜单开关和主题开关必须提供准确的可访问名称；
- 移动菜单维护 `aria-expanded`，关闭后把焦点还给菜单按钮；
- 表单控件有可见标签或等价的程序化名称，错误信息与控件关联；
- 颜色不作为唯一状态表达，文本与背景在亮暗主题下都保持可读；
- 动画在 `prefers-reduced-motion: reduce` 下关闭；
- Windows 强制颜色模式下保留焦点、边框与状态结构。

## 评审与验证

实现前先搜索全局模式，避免重复 CSS。完成后至少执行：

```bash
VISUAL_REVIEW=1 harness-gate verify --components frontend
```

视觉复核逐页检查：

- 标题、说明、主要操作、统计卡、过滤栏和表格的顺序是否一致；
- 桌面和移动端是否没有页面级横向溢出、裁切或遮挡；
- 加载、空、失败、禁用和提交中状态是否可见；
- 键盘焦点、菜单返回焦点、对话框尺寸和 snackbar 位置是否正确；
- 亮色、暗色、减少动效和强制颜色是否仍能理解；
- 表格 caption、landmark、按钮名称和状态反馈是否符合语义；
- 新样式是否只使用语义 token，且没有复制已有共享类。

PR 前从仓库根执行 `harness-gate verify --all`，以相同门禁覆盖前端、后端、工作流、E2E 与生产构建。
