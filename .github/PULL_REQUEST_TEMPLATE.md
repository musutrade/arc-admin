## 变更摘要

<!-- 简述本次 PR 解决的问题或新增的能力，并关联对应 Issue（例如 Closes #123） -->

## 变更类型

- [ ] 功能新增（`feat`）
- [ ] 缺陷修复（`fix`）
- [ ] 架构/代码重构（`refactor`）
- [ ] 性能优化（`perf`）
- [ ] 模板/工程工具与文档（`chore` / `docs`）

## 验证与门禁检查清单

- [ ] 已在本地执行 `harness-gate verify --all` 并全部通过
- [ ] 涉及前后端生产代码变更时，新增/修改函数均满足 `CRAP <= 10` 且已补齐对应测试
- [ ] 涉及后端接口或 DTO 变更时，已执行 `cd frontend && npm run generate:api:all` 同步 OpenAPI 契约与 Angular 客户端
- [ ] 涉及数据库写操作时，仅落在 `repositories/`、`db.rs`、`migrations/`、`tests/` 或 `seed/`，并已完成隔离库（`TEST_DATABASE_URL`）验证
- [ ] 涉及前端页面或组件变更时，符合 Angular 22 规范（standalone 默认、Signals、`shared/ui/` 优先、中文文案、桌面与移动视口响应式及键盘无障碍）
- [ ] 未绕过 `.harness-gate/hooks/`，未包含任何密钥或生产凭据
