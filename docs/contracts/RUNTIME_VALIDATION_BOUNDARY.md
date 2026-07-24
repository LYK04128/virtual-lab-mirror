# JSON Schema 与运行时校验边界

JSON Schema 负责：

- 类型、必填字段、枚举值、格式和附加字段限制；
- 教师命令不能夹带阶段推进字段；
- 平面镜器材、操作和场景更新使用受控词表；
- 发布状态必须包含验证/发布时间等基本条件。

下一步 Validator/Policy 服务负责：

- conceptId、stageId、edgeId、order 的跨对象唯一性；
- 所有引用是否真实存在；
- 路线是否无非法环；
- proposedVersion 是否恰好为 baseVersion + 1；
- 已完成阶段和当前阶段是否受到保护；
- 器材与操作是否与运行时 Experiment Adapter 一致；
- 概念修订发布后是否需要路线影响分析；
- 教师命令权限、冲突和幂等性。
