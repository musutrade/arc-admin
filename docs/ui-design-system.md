# UI 与 CSS 规范

本文档是 arc-admin 页面设计、实现与评审的统一基线。用户管理和权限目录定义了数据管理页的结构基准；部门、角色、权限分配、审计日志、账号安全和错误页遵循同一视觉语言，并针对各自内容采用响应式呈现。

## 视觉基调

视觉基准为 [v2 暖橙原型与规范](design/v2/README.md)。登录页采用居中标题、同心圆背景和玻璃表单。浏览器标签、登录页与侧栏共用 `frontend/public/arc.svg`。应用名、登录标语、副标题、公告胶囊、顶栏外部链接与页脚状态可通过 `config.js` 中的 `appName`、`loginTitle`、`loginSubtitle`、`loginAnnouncement`、`docsUrl`、`statusUrl`、`contactAdminUrl`、`systemStatusText`、`privacyUrl`、`termsUrl` 配置。登录标语支持换行。先输入账号和密码，按服务端返回的验证方式展示通行密钥、身份验证器或恢复码等二次验证操作。

- 以暖灰色作为底色，页面共用背景光晕和颗粒。橙色用于主要操作、选中态和图形，警告用黄色，危险操作用红色。
- `--ui-brand-500` 用于图形、开关与指示点，`--ui-brand-600` 承载白字，`--ui-brand-700` 用于链接和焦点。玻璃层上的辅助文字使用实测更安全的微调色值（亮色 `--ui-text-3: #6e6762`、暗色 `--ui-color-error: #ff8585`），由 `tokens-contrast.spec.ts` 自动断言亮暗双主题 WCAG 2.1 AA 对比度（正文与按钮白字 ≥ 4.5:1、非文字图形 ≥ 3.0:1）。
- `.ui-glass` 封装玻璃表面。浏览器不支持背景模糊或用户偏好减少透明度时使用实色面板。
- 桌面（`≥ 1025px`）侧边栏默认常驻并排展开（约 `232px` 玻璃面板，含品牌名、可折叠二级分组导航与底部账号区），支持一键收起为 `76px` 图标栏并将偏好持久化到 `localStorage`（`${appSlug}-sidebar-collapsed`）；展开态禁用冗余右侧 Tooltip，收起态分组图标点击在右侧弹出子菜单。中窄屏（`769px–1024px`）主网格固定保留 `76px` 图标栏，展开时以 `232px` 玻璃浮层抽屉覆盖，按 `Esc`、点击遮罩或跳转后自动关闭；手机（`≤ 768px`）保持底部导航和“更多”菜单。按 `Ctrl+K` 或 `⌘K` 打开快速跳转，按 `/` 聚焦页面搜索。搜索结果遵循现有页面与成员目录权限。
- 成员页集成后端真实统计 Bento 指标与趋势图（30 天活跃趋势、7 天新增柱点、MFA 覆盖率）及“验证”列；侧边栏收起时 `≥ 1281px`、侧边栏常驻展开时 `≥ 1440px` 并排展示成员详情面板（TS 与 CSS 共享相同正向 `min-width` 断点，小数视口无空档），更窄桌面视口自动切换覆盖面板；全桌面视口已按 `.table-card` 两侧 `2px` 边框与 `17px` 占宽纵向滚动条预留余量，且侧栏列宽、主区留白与面板右边距同步过渡仅在用户主动切换侧栏时启用并在窗口缩放时立即终止，确保稳态、缩窗与切换过渡帧中 `.page` 外框与 `.table-card` 内容宽度均 `≥ 769px`，手机全屏显示。成员详情面板支持点击整行打开、面板内联编辑资料与角色、未保存离开拦截、MFA 状态展示及按目标成员过滤的最近审计活动；新增成员仍使用居中弹窗。

## 规范来源

样式按以下优先级维护：

1. `frontend/src/styles/_tokens.scss`：设计语义的唯一基础，包括字体、间距、圆角、控制高度、动效、亮暗颜色、7 色头像和 Material M3 token 映射；
2. `frontend/src/styles/_button.scss` 与 `frontend/src/styles.scss`：按钮指令 `appButton` 样式及两个及以上页面复用的页面模式；
3. `frontend/src/app/shared/ui/`：全部跨页复用的无业务基础组件与指令（唯一入口 `shared/ui/index.ts`）；
4. 页面 `.scss`：只保留页面独有的布局、列宽或内容表现；禁止业务页之间跨目录引用私有组件、工具或样式（由 `frontend.pages-boundaries` 门禁阻断）；
5. Angular Material 组件：通过 `--mat-sys-*` 语义变量适配，不在页面内穿透覆盖其内部实现。

新增颜色、尺寸或动效前，先确认现有 `--ui-*` 是否已经表达该语义。只有跨页面确实缺少新语义时才增加 token，并同时补齐亮色、暗色、对比度单测和强制颜色表现。

## 页面结构

标准数据页使用以下层级（总数显示在页头 `[count]`，列表工具栏内置于 `.table-card` 内部，不再使用 `.table-card` 外部的 `.filter-bar` / `.filter-count`）：

```html
<div class="page">
  <app-page-header
    title="页面标题"
    [count]="hasLoaded() && !error() ? total() : null"
    description="一句话动态摘要或页面说明"
  >
    <button pageHeaderActions type="button" appButton variant="brand">主要操作</button>
  </app-page-header>

  <app-stats-grid [items]="stats()" ariaLabel="指标概览" />

  <div class="table-card">
    <app-list-toolbar
      [segments]="segments()"
      [(segmentValue)]="status"
      [(search)]="keyword"
      (resetFilters)="resetFilters()"
    />
    <div class="table-scroll" role="region" tabindex="0" aria-label="数据列表">
      <table class="data-table responsive-rows">
        <caption class="visually-hidden">数据列表</caption>
        <thead>
          <tr>
            <th scope="col">列标题</th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>
    <app-pagination-bar [page]="page()" [pageSize]="pageSize" [total]="total()" />
  </div>
</div>
```

- 每个页面只有一个可感知的 `h1`，标题、计数与说明统一使用 `<app-page-header>`；
- 桌面内容区左、右内边距分别为 36px 和 32px，1024px 及以下收至 20px，768px 及以下收至 16px；
- 主要操作放在 `[pageHeaderActions]` 槽位并使用 `appButton`，窄屏允许自然换行；
- 统计摘要位于标题与列表之间，使用 `<app-stats-grid>`，不为单页创建另一套卡片视觉；
- 应用壳层提供唯一的 `main` landmark，页面组件不得再嵌套 `<main>`。

## 共享 UI 组件库（`frontend/src/app/shared/ui/`）

新页面和弹窗必须优先从 `shared/ui` 统一入口导入并复用以下共享组件与指令，禁止重复复制通用结构：

| 组件 / 指令 | 选择器 | 用途 |
| --- | --- | --- |
| `ButtonDirective` | `button[appButton], a[appButton]` | 统一全胶囊按钮指令（`variant`: `brand` / `glass` / `ghost` / `danger` / `icon`，`size`: `sm` / `md` / `lg`，`tone`: `default` / `primary` / `danger` / `warning` / `success`，`loading` 自动设 `aria-busy` 并拦截重复点击） |
| `PageHeaderComponent` | `app-page-header` | 语义化页面头部（标题、可选 `[count]` 计数、说明、`[pageHeaderActions]` 槽） |
| `ListToolbarComponent` | `app-list-toolbar` | 列表卡片内置工具栏（`[toolbarLeading]` 槽 + 分段标签 + 紧凑胶囊搜索 + `[toolbarActions]` 槽 + 重置按钮） |
| `SegmentedComponent` | `app-segmented` | 带计数的分段筛选，支持左右方向键、Home 和 End |
| `SearchInputComponent` | `app-search-input` | 带一键清空、`Escape` 清除、`/` 快捷键与可选防抖的搜索输入 |
| `AvatarComponent` | `app-avatar` | 1–7 暖色渐变底头像，封装首字提取、4 档尺寸（`xs` / `sm` / `md` / `lg`）、可选白环与在线状态点 |
| `RoleChipComponent` | `app-role-chip` | 实色胶囊 + 8px 角色色点标签，支持可选虚线操作/添加态 |
| `RoleIconComponent` | `app-role-icon` | 角色渐变底图标容器（支持 `md` / `lg` 尺寸、角色配色与停用态） |
| `RolePicker` | `app-role-picker` | 带实时搜索过滤的角色多选器，供弹窗与成员面板复用 |
| `SwitchComponent` | `app-switch` | v2 品牌色轨道开关（`role="switch"`、`aria-checked`、Space/Enter 切换、Signal Forms `FormValueControl<boolean>`） |
| `TimelineComponent` | `app-timeline` | 1px 竖线时间线，最新节点带 `--ui-brand-500` 光晕，支持加载/错误/主条目与尾部条目 |
| `StatusBadgeComponent` | `app-status-badge` | 统一状态徽章与语义标签（启用/停用/已暂停/成功/告警/危险/信息） |
| `CodeBadgeComponent` | `app-code-badge` | 等宽编码展示与一键复制（含 CDK 剪贴板回退与 `aria-live` 播报） |
| `AlertBannerComponent` | `app-alert-banner` | 统一错误、警告、信息、成功与加载横幅 |
| `PasswordFieldComponent` | `app-password-field` | 适配 Signal Forms（`FormValueControl<string>`）的显隐切换密码输入，支持登录外观与后缀动作槽 |
| `AuthenticatorCodeField` | `app-authenticator-code-field` | 适配 Signal Forms（`FormValueControl<string>`）的 6 位数字验证码输入 |
| `RecoveryCodesPanelComponent` | `app-recovery-codes-panel` | 登录与安全页共享恢复码展示、复制与 `.txt` 下载面板 |
| `TableSkeletonComponent` | `app-table-skeleton` | 首次加载骨架屏（支持 `prefers-reduced-motion`） |
| `EmptyStateComponent` | `app-empty-state` | 统一空态与错误重试态（错误态自动绑定 `role="alert"`） |
| `DialogShellComponent` | `app-dialog-shell` | 统一三段式弹窗壳（固定头、关闭按钮、语义图标、可滚动体、固定底栏） |
| `StatsGridComponent` | `app-stats-grid` | 语义化 KPI 统计摘要卡片网格（含进度环与趋势图） |
| `PaginationBarComponent` | `app-pagination-bar` | 统一页码分页、游标分页与汇总底栏 |

## 共享样式与废弃类约束

| 模式 | 推荐用法 | 约束 |
| --- | --- | --- |
| 页面与标题 | `<app-page-header>` + `.page` | 不得重复实现宽度和间距 |
| 操作按钮 | `button[appButton]` / `a[appButton]` | 主操作每个区域通常不超过一个；图标按钮须配中文 `MatTooltip` 与 `aria-label`；**禁止回退使用已废弃的 `.btn-primary` / `.btn-outline` / `.btn-danger` / `.row-btn` / `.reset-filters`**（由 GateHouse 审计阻断） |
| 筛选工具栏 | `<app-list-toolbar>` 置于 `.table-card` 内部 | 不在 `.table-card` 外手写 `.filter-bar` / `.filter-count` |
| 数据表 | `.table-card`、`.table-scroll`、`.data-table.responsive-rows`、`.table-refresh-bar` | 使用真实 `table` 语义、唯一 `caption` 与 `scope="col"` |
| 状态与角色 | `<app-status-badge>`、`<app-role-chip>`、`<app-role-icon>` | 颜色与文字同时表达状态，禁止在业务页内私写 `.status` / `.mfa-pill` / `.chip` |
| 头像与活动 | `<app-avatar>`、`<app-timeline>` | 统一复用共享组件，禁止在页面 SCSS 重复定义 `.avatar` / `.timeline` |
| 页面状态 | `<app-table-skeleton>`、`.table-refresh-bar`、`<app-empty-state>` | 首次加载用骨架屏，刷新用顶条，空/错用 `<app-empty-state>` |

跨页面重复的结构必须提升到 `shared/ui/`；只被单页使用且含该页业务语义的样式保留在组件内。

## Token 与 CSS 规则

- 间距使用 `--ui-space-*` 的 4px 阶梯；常用页面间距为 16px、20px、24px 和 32px；
- 控件高度使用 `--ui-control-sm/md/lg`，移动端可触控目标不小于 40px；
- 小控件、表单和卡片分别使用现有 `--ui-radius-*`，按钮与胶囊标签统一使用 `--ui-radius-pill`；
- 文本、表面、边框、状态和遮罩全部使用 `--ui-color-*` / `--ui-*`，**业务组件 `.scss` 与 `.ts` 严禁硬编码十六进制色值**（由 GateHouse 审计阻断）；
- 层级使用 `--ui-shadow-sm/md/lg`，数据表与基础卡片优先使用边框和轻阴影；
- 交互过渡使用 `--ui-duration-*` 和 `--ui-ease-*`，不要用 `transition: all`；
- 选择器保持组件可读性，**业务组件严禁使用 `!important`**（由 GateHouse 审计阻断），避免深层后代选择器和高 specificity；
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
- 用户、部门、角色、权限目录、分配表格及模板生成列表页使用 `.data-table.responsive-rows`。面板内容宽度不超过 768px 时，保留表格语义，按行分区显示数据和操作，取消固定操作列；
- 审计日志字段多且内容长，面板内容宽度小于 `920px` 时切换为卡片列表，按“动作与时间、操作者、目标、追踪号、详情”顺序展示；
- 筛选栏在窄屏将分段标签或搜索框合理换行，避免拥挤截断；
- 不能仅靠缩小字体把桌面表格塞进手机。

应用壳层在 `768px` 及以下切换至底部导航。页面可以根据内容使用更小断点，但必须同时在 Desktop Chrome 和 Pixel 7 视口验证。

## 交互状态

每个异步页面都应覆盖四种可见状态：

1. 加载：显示进度和说明，容器设置 `aria-busy="true"`；
2. 成功：显示数据，操作完成后就地更新或重新加载；
3. 空数据：说明当前没有什么，并在用户可解决时提供下一步；
4. 失败：保留页面上下文，显示简洁错误与“重试”，不能留下空白页面。

提交按钮通过 `appButton` `[loading]` 与 `[disabled]` 在进行中禁用并阻止重复激活；成功反馈使用 `role="status"`，错误使用 `role="alert"`。危险操作必须说明对象和影响，并要求明确确认。除全屏成员面板外，对话框在移动端距离视口边缘至少 8px，关闭后焦点返回触发控件。

## 无障碍

- 保持应用级“跳到主要内容”链接和唯一 `main` landmark；
- 图标按钮、侧栏展开/收起开关（配 `aria-expanded`）、带受控折叠面板的分组头按钮（配 `aria-expanded` 与 `aria-controls`）、复制按钮、菜单开关和主题开关必须提供准确的可访问名称；
- 中窄屏侧栏浮层抽屉提供 `role="dialog"`、`aria-modal="true"` 与焦点捕获，支持 `Esc`、遮罩点击与导航跳转关闭并在手动关闭后将焦点还给展开按钮；移动菜单维护 `aria-expanded`，关闭后把焦点还给菜单按钮；
- 表单控件有可见标签或等价的程序化名称，错误信息与控件关联；
- 颜色不作为唯一状态表达，文本与背景在亮暗主题下均通过 `tokens-contrast.spec.ts` WCAG 2.1 AA 对比度校验；
- 动画在 `prefers-reduced-motion: reduce` 下关闭；
- Windows 强制颜色模式下保留焦点、按钮边框、开关轨道与状态结构。

## 评审与验证

实现前先搜索 `shared/ui/` 与全局模式，避免重复 CSS。完成后至少执行：

```bash
VISUAL_REVIEW=1 harness-gate verify --components frontend
```

视觉复核逐页检查：

- 标题（含计数）、说明、主要操作、统计卡、内置工具栏和表格的顺序是否一致；
- 桌面和移动端是否没有页面级横向溢出、裁切或遮挡；
- 加载、空、失败、禁用和提交中状态是否可见；
- 键盘焦点、菜单返回焦点、对话框尺寸和 snackbar 位置是否正确；
- 亮色、暗色、减少动效和强制颜色是否仍能理解；
- 表格 caption、landmark、按钮名称和状态反馈是否符合语义；
- 新样式是否只使用语义 token，且通过 GateHouse 前端硬规则（0 violation）。

PR 前从仓库根执行 `harness-gate verify --all`，以相同门禁覆盖前端、后端、工作流、E2E 与生产构建。
