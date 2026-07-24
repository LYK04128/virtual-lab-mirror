# 合并与版本控制说明

1. 确认当前工作区干净。
2. 从 `develop/teacher-collaboration` 创建 `feature/structured-roadmap-contracts`。
3. 将本包的 `schemas/`、`tests/fixtures/contracts/`、`docs/contracts/` 合并到项目根目录。
4. 不修改现有 Tutor 主链和阶段推进代码。
5. 提交建议：`feat: add structured data contract schemas and fixtures`。

## 兼容边界

这些 Schema 是新结构化层的契约，不要求 v1.6.3.7 现有非结构化对象立即全部通过校验。后续应建立显式迁移/适配器，禁止直接用新 Schema 覆盖生产会话。
