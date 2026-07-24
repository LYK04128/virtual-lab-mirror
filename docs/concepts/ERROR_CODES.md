# 概念版本服务主要错误码

| 错误码 | 含义 |
|---|---|
| `CONCEPT_PACKAGE_NOT_INITIALIZED` | 尚未导入第一版概念包 |
| `CONCEPT_PACKAGE_ALREADY_INITIALIZED` | 重复初始化 |
| `CONCEPT_VERSION_NOT_FOUND` | 指定版本不存在 |
| `CONCEPT_VERSION_IMMUTABLE` | 尝试覆盖已存在版本 |
| `CONCEPT_VERSION_CONFLICT` | 修改建议基于旧版本 |
| `CONCEPT_REVISION_SCHEMA_INVALID` | 修改建议不符合 Schema |
| `CONCEPT_REVISION_NOT_PUBLISHABLE` | 语义校验或版本检查失败 |
| `REVISION_NO_EFFECT` | 修改没有产生实际变化 |
| `PUBLISHED_REVISION_IMMUTABLE` | 已发布建议不可拒绝或覆盖 |
| `RESTORE_VERSION_ALREADY_ACTIVE` | 试图恢复当前已激活版本 |
| `MIGRATED_CONCEPT_PACKAGE_INVALID` | 旧数据迁移后仍不符合契约 |
