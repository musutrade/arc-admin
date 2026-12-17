# 业务模块扩展指南

## 边界目标

模板内置认证、RBAC、审计、运行时产品配置和开发工作流。股票分析、OA、Token 流转等业务应作为独立业务域接入，不修改认证协议，也不把业务状态塞进 RBAC 平台模块。

前端依赖方向：

```text
app.routes.ts / app.navigation.ts
              |
              v
      features/<domain>
          /       \
         v         v
    shared/ui     core
```

后端调用方向：

```text
Router -> Handler -> Service -> Repository -> PostgreSQL
```

`core` 不依赖 `features`，`pages/*` 禁止跨业务页相对引用，业务组件禁止硬编码十六进制色值、`!important` 与废弃按钮类，Handler 不直连 Repository，Repository 不依赖 Handler 或 Service；这些方向与规范均由 `audit.toml` 自动检查。

## 一键脚手架（推荐）

新增完整前后端业务域（含 SQL 建表/权限迁移、Rust 权限/Repository/Service/Handler/集成测试、Angular 模型/服务/单测/路由/列表页）时，优先在仓库根执行脚手架：

```bash
./scripts/scaffold-feature.sh \
  --domain quotes \
  --entity StockQuote \
  --label 股票行情 \
  --permission-prefix stock \
  --dry-run
```

确认文件清单后去掉 `--dry-run` 生成文件，并按命令输出的装配清单完成模块登记。

## 新建前端业务域

推荐结构：

```text
frontend/src/app/features/stock/
├── data-access/
│   ├── stock-quote.service.ts
│   └── stock-quote.service.spec.ts
├── models/stock-quote.model.ts
├── pages/stock-quote.page.ts
├── stock-quote.permissions.ts
└── stock-quote.routes.ts
```

业务域内部负责 DTO 映射、页面状态和业务交互。页面优先复用 `frontend/src/app/shared/ui/` 中的共享组件与指令（`ButtonDirective`、`PageHeaderComponent`、`ListToolbarComponent`、`SegmentedComponent`、`SearchInputComponent`、`AvatarComponent`、`RoleChipComponent`、`RoleIconComponent`、`RolePicker`、`SwitchComponent`、`TimelineComponent`、`TableSkeletonComponent`、`EmptyStateComponent`、`StatusBadgeComponent`、`CodeBadgeComponent`、`DialogShellComponent`、`PaginationBarComponent`、`StatsGridComponent`、`AuthenticatorCodeField` 等）与 `@angular/forms/signals`；按钮统一使用 `appButton` 指令，列表工具栏置于 `.table-card` 内部，单例服务统一使用 `@Service()` 与 `inject()`；API DTO 由 Rust 契约生成到 `frontend/src/app/generated/api`，通过 `Api` 客户端调用，避免手写重复接口定义。

在 `app.navigation.ts` 增加权限要求和中文导航项，再由 `app.routes.ts` 懒加载业务路由。两处必须引用同一个 `ROUTE_ACCESS` 成员，受保护路由未声明权限时守卫会拒绝访问。

## 新建后端业务域

沿用现有扁平分层，为同一业务名分别增加：

```text
backend/src/handlers/stock.rs
backend/src/services/stock.rs
backend/src/repositories/stock.rs
```

同时完成以下接入：

1. 在各层 `mod.rs` 注册模块，并在 `backend/src/lib.rs` 组合路由及 `API_ROUTE_CONTRACT`。
2. Handler 只解析请求、声明类型化 `RequirePermission<...>`、校验敏感操作 `step_up::consume` 并映射 HTTP 结果。
3. Service 校验业务规则、管理事务，并在同一事务中调用 `repositories::audit_logs::record` 写入审计日志。
4. Repository 承担全部 SQL（读操作使用 `impl PgExecutor<'e>` 以便事务内复用）；schema 变化只新增 migration，不修改历史 migration。
5. 更新 Rust DTO 与 `backend/src/openapi.rs`，执行 `cd frontend && npm run generate:api:all`，再补齐契约测试和集成测试确保 `CRAP <= 10`。

每张业务主表必须包含以下归属列、复合外键与软删除部分索引（参见 `templates/business_table.sql.tmpl`）：

```sql
organization_id BIGINT NOT NULL REFERENCES organizations (id),
department_id   BIGINT,
owner_user_id   BIGINT NOT NULL REFERENCES users (id),
deleted_at      TIMESTAMPTZ,
FOREIGN KEY (department_id, organization_id) REFERENCES departments (id, organization_id)
```

CRUD 模板要求 `ActorContext` 从 Handler 传到 Repository，并在查询、更新和删除 SQL 中同时应用角色数据范围。`all` 才能跨组织；其他范围都先限定 `organization_id`，再分别限定组织、部门树、当前部门或 `owner_user_id`。禁止在 Service 或前端对未过滤结果做二次筛选。

权限码使用项目初始化时的业务前缀，例如 `stock:quote:read`、`oa:approval:write`、`token:transfer:approve`。数据库、Rust 和 Angular 应从同一套[业务权限模板](business-permissions.md)开始，菜单权限、按钮权限和 API 权限按实际动作拆分，后端每个受保护接口都必须校验对应权限。

## 跨业务域协作

- 前端业务域之间不直接引用页面、组件内部状态或私有数据服务。
- 后端跨域流程由 Service 编排；不要通过另一个域的 Handler 调用业务。
- 仅当类型或工具稳定、无业务归属且至少被两个域复用时，才提取为共享基础能力。
- 暂不拆微服务或 Rust workspace crate。先保持单体内清晰分层，只有独立部署、扩缩容或团队所有权成为真实需求时再拆分。

## 完成清单

1. 新增带组织、部门和所有者列的 migration、Repository、Service、Handler 和 OpenAPI 契约。
2. 从业务权限模板创建权限 migration、Rust 标记和 Angular 常量，并用后端提取器保护接口。
3. 新增 `features/<domain>` 页面、资源服务、模型与测试。
4. 在共享权限表、导航和路由中注册入口。
5. 执行 `harness-gate scope`、`harness-gate verify` 和交付前的 `harness-gate verify --all`。
