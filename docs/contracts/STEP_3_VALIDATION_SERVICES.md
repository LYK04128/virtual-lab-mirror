# 步骤 3：契约校验服务与策略层

## 设计边界

1. 不修改 StableTutor 的回复和阶段判断。
2. 不允许教师命令直接写入阶段权威字段。
3. 不修改现有 Graph 主链。
4. 所有路线修改均产生新版本，不原地覆盖旧版本。
5. 当前代码只由测试或未来独立 API 调用，不进入生产导师路径。

## 服务清单

| 文件 | 职责 |
|---|---|
| `schemaRegistry.js` | 加载和缓存 7 个 Schema，解析跨文件 `$ref` |
| `contractValidator.js` | 依赖零第三方库的 JSON Schema 基础校验 |
| `roadmapValidator.js` | 路线 ID、边、无环、可达性、证据、器材与操作校验 |
| `conceptRevisionValidator.js` | 版本、概念引用、无效修改和路线影响分析 |
| `teacherCommandPolicy.js` | 教师命令授权及阶段权威字段保护 |
| `routeRevisionPolicy.js` | 未来阶段保护、版本递增、修订应用与路线重校验 |
| `microStageFactory.js` | 生成并校验标准科学探究微阶段 |
| `sessionStateValidator.js` | 路线、学习证据、器材、报告和推进状态一致性 |

## 教师命令禁止直接写入

```text
shouldAdvance
currentStageCompleted
nextStageIndex
currentStageIndex
sessionStatus
experimentCompleted
reportGenerated
experimentReport
```

`confirm_mastery` 是未来显式教师授权入口，但它仍然只产生一条结构化命令；真正阶段提交必须由未来的 `SessionStageAuthority` 完成。

## 路线保护

- 已完成阶段不可修改或删除；
- 当前阶段不可修改、删除或替换；
- 只允许修订未来阶段；
- `baseVersion` 必须等于当前路线版本；
- `proposedVersion` 必须递增；
- 修订应用后重新运行完整路线校验；
- 合法 `add_stage` 会在副本中插入阶段并重连相邻路径，原路线对象不变。

## 微阶段模板

```text
observe_before_explain
prediction_then_test
repeat_measurement
compare_evidence
claim_evidence_link
prediction_revision
transfer_challenge
```
