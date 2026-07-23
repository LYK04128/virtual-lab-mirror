# Stage Authority Contract

## 1. 普通阶段判断

- 判断产生者：
- 主要实现文件：
- 输出字段：
- 使用的证据：
- 允许的后续处理：

## 2. 阶段提交

- 唯一提交者：
- 修改字段：
- 写入的会话位置：
- 前端职责：

## 3. 最终阶段

- 最终阶段完成判断者：
- 最终反馈生成者：
- 报告生成者：
- completed 状态提交者：

## 4. 未启用节点

- CompletionGuard：
- DialogueConstraintGuard：

## 5. 禁止路径

- ResponseNormalizer 不得修改阶段语义。
- FinalEvaluation 不得重新打开已完成阶段。
- ReportGenerator 不得修改阶段索引。
- SceneUpdate 不得修改阶段状态。
- 前端不得自行推进阶段。
- Audit 节点不得修改生产状态。