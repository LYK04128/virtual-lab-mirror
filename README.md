# AI 探究式虚拟实验室 - 核心概念分步生成版

本版本把“核心概念阶段”从一次性生成改成三步式 pipeline。首页只保留一个入口按钮：

- `提取实验核心概念`

点击后会进入“实验核心概念”工作台，再在该界面内继续逐步生成任务和器材。

1. 提取实验核心概念
   - 由大模型基于教科书知识列出实验要求学生掌握的核心科学概念。
   - 输出概念、变量、关系、可观察指标和常见误解。

2. 生成任务关系图
   - 在详细任务设计之前，先生成一张以任务为核心的探究流程图。
   - 任务数量保持 `3-4` 个，最多 `5` 个。
   - 每个任务节点只保存 `标题` 和 `核心内容`。
   - 设计依据来自 BSCS 5E：任务序列应从已有想法出发，经过共同探索经验，组织科学解释，再迁移或评价理解。
   - 图中任务是节点，任务之间的影响是箭头；箭头也只保存 `标题` 和 `核心内容`。
   - 任务关系允许分叉、汇合与反馈，例如一个任务同时影响两个任务，或后续任务反馈修正前面任务的解释标准。

3. 设计实验任务
   - 基于任务关系图展开详细任务。
   - 每个任务都包含意图、目的、操作步骤、预期产出、证据和对后续任务的影响。

4. 生成实验器材
   - 基于任务链生成器材注册表。
   - 每个器材说明认知功能、交互方式、出现任务和支持的证据。

生成路线时，系统会使用完整的核心概念机制，而不是只使用一段概念文本。

## 新增接口

- `POST /api/extract-core-concepts`
- `POST /api/design-task-relationships`
- `POST /api/design-concept-tasks`
- `POST /api/generate-concept-materials`

## 运行

```bash
npm install
npm start
```

然后打开：

```text
http://localhost:3000/index.html
```

如果你的后端端口不是 `3000`，可以在浏览器控制台设置：

```js
localStorage.API_BASE = "http://localhost:你的端口";
location.reload();
```

注意：如果看到 `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`，说明前端请求接口时拿到的是 HTML 页面，而不是后端 JSON。通常是后端没有启动、端口不一致，或打开了错误目录下的旧页面。本版本已经给前端和 `/api` 404 增加了更明确的错误提示。

## 本包新增：AI 导师状态结构 v3

本版本新增并整理 `tutor_state.js`，用于把每一轮 AI 导师对话整理成统一状态对象 `TutorState`。它不会替换现有大模型，也不会直接接入 LangGraph；它的作用是为后续 LangGraph 节点提供稳定输入。

`TutorState` 包含：

- `session`：会话编号、轮次。
- `route`：当前路线位置、当前阶段名称。
- `task`：当前任务标题、学生操作、导师操作、推进条件、相关任务、所需器材。
- `concept`：当前任务要显化的核心科学概念和科学思维技能。
- `materials`：完整器材注册表、当前阶段所需器材、当前已激活器材和临时推断器材。
- `controller`：后续 LangGraph 最核心的读取对象，包含当前任务、当前激活器材、允许动作、阻断原因和下一步策略。
- `lab`：当前虚拟实验状态、当前可用器材、允许的场景更新、允许的平台动作。
- `learner`：学生当前输入、最近对话、连续失败次数、最近诊断。
- `control`：后续 LangGraph 用的支架等级、导师动作、是否推进。
- `output`：后续 LangGraph 节点生成的回复、场景更新和阶段推进结果。

`server.js` 已经在 `/api/tutor` 中接入该状态：

- 每轮对话先调用 `buildTutorState(...)`。
- 控制台会打印 `TUTOR STATE V3 LANGGRAPH READY`。
- 大模型请求 payload 中会包含 `tutorState`。
- 导师回复会优先依据 `tutorState.controller.allowedActions` 和 `tutorState.controller.activeMaterials`，避免要求学生操作平台中没有出现的器材。
- 返回 JSON 的 `debug.tutorState` 中可查看完整状态。
- 会话日志中会保存 `tutorStateSnapshot`，便于排查 AI 导师为什么这样引导。

这一步对应 LangGraph 改造的第一天工作：先统一状态结构，再把后续机制拆成图节点。

## 本包新增：器材物理属性与阶段激活

器材现在不再只是文字列表，而会带有基础物理属性：

- 固定器材：平面镜等，只作为参照物。
- 可拖动器材：白纸、刻度尺、不同大小物体、验证蜡烛。
- 辅助叠加层：对称辅助线、光路提示。

实验页会根据当前阶段动态激活器材，并把 `activeMaterials`、`activeMaterialIds`、`materialPositions`、`platformState` 一起上报给后端。后续 LangGraph 节点可以据此判断导师是否应该提示学生拖动、测量、比较或继续观察。

## 本包新增：核心概念包与阶段器材释放

本版本进一步把核心概念阶段、路线阶段和实验平台统一到同一套状态中：

- 新增统一缓存 `coreConceptPackage_current`，保存核心科学概念、实验任务、任务关系和器材注册表。
- 路线生成优先读取 `coreConceptPackage_current`，不再依赖旧缓存或默认路线。
- 新增兼容接口 `POST /api/generate-inquiry-roadmap`，与原 `/api/create-inquiry-plan` 使用同一套后端逻辑。
- 路线会同步写入 `inquiryRoadmap_current` 和旧的 `inquiryRoadmap`，旧页面逻辑仍可读取。
- 实验页进入后优先读取 `inquiryRoadmap_current` 与 `coreConceptPackage_current`。
- AI 导师请求中会包含 `conceptPackage`，避免出现“来源任务 task_1”“显化概念未指定”等断链问题。
- 实验器材不再一次性全部显示。完整器材表只作为候选库，当前阶段只激活 `requiredMaterials` 或当前任务关联的器材。
- 新增“导出对话”按钮，可导出前端对话、后端日志、路线、当前阶段和核心概念包，便于分析 AI 导师问题。

## 本版重点修复的问题

- 刷新页面后旧缓存导致核心概念阶段默认显示已完成。
- 路线生成没有真正依据上一阶段的任务和显化概念。
- AI 导师缺少核心概念与任务上下文，容易脱离虚拟平台。
- 实验开始后白纸、刻度尺等辅助器材一次性全部出现。
- 对话记录只能看前端气泡，缺少后端状态与阶段判断记录。

## 本次修改：上下文增强与大模型自诊断式 AI 导师

本版针对 AI 导师重复追问、回复中混杂提问和操作、阶段推进不稳定的问题，调整了 `/api/tutor` 的核心逻辑。

### 1. 从后端规则控制改为上下文编排

后端不再用固定的“拖动、测量、白纸”等行为规则决定导师怎么说，而是把当前实验路线、核心概念、器材能力、实验现象、对话历史和学生学习记忆组织成 `tutorContextForModel`，交给大模型导师判断下一轮如何引导。

### 2. 新增学生学习记忆 learnerMemory

每轮 AI 导师输出时必须更新：

- `completedExperimentBehaviours`：学生已经完成的实验行为或观察行为。
- `observedEvidence`：学生已经观察或记录到的证据。
- `conceptRelevantStatements`：学生已经说出的核心概念相关表达。
- `answeredTutorQuestions`：学生已经回答过的问题。
- `unresolvedConfusions`：学生仍然困惑的点。
- `avoidRepeating`：下一轮不要重复追问的内容。
- `affectiveState`：学生情绪或互动状态。
- `summaryForNextTurn`：下一轮导师读取的简短记忆摘要。

这些记忆按 session 保存，并随每轮 `tutorState.learner.memory` 一起传给模型，避免学生已经说过但导师忘记。

### 3. 阶段推进由模型基于上下文判断

阶段是否推进不再由后端关键词或正则判断，而是由模型输出 `stageAssessment`：

- `requiredBehavioursCompleted`
- `conceptRelevantExpressionFound`
- `evidenceUsedInExplanation`
- `canAdvance`

只有模型判断学生完成了当前阶段要求的实验行为/观察行为、说出了核心概念相关内容，并能使用证据解释时，才会推进到下一阶段。

### 4. 删除强制拼接式导师回复

`sanitizeTutorReply` 和 `groundReplyInTutorState` 不再强行追加“下一步提示”、不再把模型回复改写成后端固定话术，只做轻量清理和平台边界保护。导师回复以模型基于上下文生成的 `reply` 为主。

### 5. LangGraph 接入准备

当前 `/api/tutor` 已经拆出适合 LangGraph 的节点状态：

- `tutorContextForModel`：上下文编排结果。
- `learnerMemoryUpdate`：学生状态更新节点输出。
- `stageAssessment`：阶段评估节点输出。
- `dialoguePlanning`：导师对话规划节点输出。
- `reply`：最终学生端回复。
- `sceneUpdate`：平台辅助显示更新。

如果本版测试达到预期，下一步可以直接把这些字段拆成 LangGraph 节点。

## 2026-07-08 hotfix：光路提示与可视化支持同步

本次修复针对测试中发现的“导师需要光路提示时，界面一直不打开光路提示”问题。

修复思路不是写死某个实验行为，而是增加通用的 `visualSupportPlan`：

- 后端从当前阶段的 `allowedSceneUpdates` 和阶段文本中整理当前可用的可视化支持。
- 大模型导师会在 `tutorContextForModel.experimentContext.visualSupportPlan` 中看到哪些辅助支持可用、哪些尚未显示。
- 如果导师需要学生依据某个尚未显示的辅助支持进行观察或解释，必须通过 `sceneUpdate` 打开它。
- 如果刚进入的新阶段只有一个明确的隐藏可视化支持，后端会根据路线配置自动打开它，避免导师说到该支持但界面未显示。
- 如果导师回复中明确提到了某个当前阶段允许但尚未显示的辅助支持，后端只做 UI 同步，将对应 `sceneUpdate` 打开；不改变导师教学内容。

这仍然遵循“后端提供上下文，教学判断由大模型完成”的原则。后端不再写死“某个实验必须做某个动作”，只负责保证模型提到的可视化支持和前端显示状态一致。

## 2026-07-08 hotfix v3：核心概念任务生成加入虚拟实验室能力约束

本次修复针对测试中发现的“核心概念阶段总是生成改变观察位置判断像是否可见”等任务，但当前虚拟实验室并不支持观察者位置变化的问题。

### 修改目标

核心概念可以保持教科书完整性，但任务关系图、详细任务和后续路线必须只使用当前虚拟实验室真实支持的操作或可视化辅助。

### 主要改动

1. 新增 `VIRTUAL_LAB_CAPABILITY_SPECS`
   - `supportedStudentActions`：当前平台真实支持的操作和可视化辅助，例如移动物体、距离辅助、对称辅助线、光路提示、白纸/验证物体、记录解释。
   - `unsupportedStudentActions`：当前平台不支持的行为，例如改变观察位置、转动镜面、现实中走动。
   - `generationRules`：要求模型按“核心概念 → 平台可外显证据 → 可执行实验任务”生成任务。

2. 核心概念提取阶段新增平台外显字段
   - `textbookObservableIndicators`：教科书或真实课堂中可观察的指标。
   - `platformSupportedIndicators`：当前虚拟实验室可以直接操作或用可视化辅助外显的指标。
   - `platformUnsupportedIndicators`：当前平台暂时不能实现的指标。

3. 任务关系图生成阶段加入能力约束
   - 删除“改变观察位置”作为好例子的诱导。
   - 模型输入增加 `virtualLabCapabilitySpec` 和 `platformCapabilitySummary`。
   - 任务标题不再只检查“是否具体”，还会检查是否匹配平台支持能力。

4. 详细实验任务生成阶段加入能力校验与修复
   - 详细任务的标题、步骤、证据必须匹配平台支持能力。
   - 如果模型生成了平台不支持的任务，会自动调用一次修复请求，让模型把任务改写成当前平台可执行版本。
   - 如果修复后仍不符合平台能力，接口会返回错误，提示重新生成。

5. 路线生成阶段同步修正
   - 路线 `studentAction` 的示例不再包含“改变观察位置”。
   - 路线应使用前一阶段已经通过能力校验的 `externalizationTasks`。

### 预期效果

修复后，核心概念模块不应再稳定生成“改变观察位置判断像是否可见”这类当前平台不可执行任务。更合理的任务应包括：

- 移动物体观察镜中像的对应变化。
- 用白纸或验证物体尝试检验镜中像是否能被承接或触碰。
- 打开距离辅助比较物距和像距。
- 打开对称辅助线比较物体和像的位置关系。
- 打开光路提示解释反射光进入眼睛和像看起来在镜后的原因。

这次修复不是把 AI 导师对话写死，而是在“任务生成模块”前加入平台能力边界，防止生成虚拟实验室无法执行的任务。

## LangGraph 接入前准备补丁：会话结束态与实验报告

本版本在原有 AI 导师上下文增强基础上，补齐了接入 LangGraph 前最关键的 P0 能力：

1. **全局会话状态**
   - 后端新增 `sessionStatus`：`in_progress | ready_to_complete | completed`。
   - `TutorState.session` 与 `TutorState.route` 中包含当前会话状态、当前阶段和 `isFinalStage`。
   - 当前阶段是最后阶段且模型判断 `stageAssessment.canAdvance = true` 时，不再继续停留在最后阶段追问，而是进入报告生成逻辑。

2. **StageRouter 雏形**
   - 后端新增 `routeAfterStageAssessment(...)`，承担后续 LangGraph 中 `StageRouter` 节点的职责。
   - 路由逻辑为：
     - 当前阶段未完成：继续当前阶段；
     - 当前阶段完成且不是最后阶段：进入下一阶段；
     - 当前阶段完成且是最后阶段：进入 `ReportGenerator`；
     - 报告生成后：进入 `completed` 结束态。

3. **实验报告生成节点雏形**
   - 后端新增 `generateExperimentReportNode(...)`。
   - 输入来自 `learnerMemory`、`dialogueHistory`、`roadmap`、`conceptStrategy`、`conceptPackage` 和 `labState`。
   - 输出结构化 `experimentReport`，包含实验标题、学习目标、完成任务、观察证据、学生结论、核心概念、最终解释、未解决困惑和导师反馈。

4. **planning / reply 隔离增强**
   - 新增 teacher-facing language 检测，拦截 `让学生`、`要求他`、`本轮导师`、`教学意图`、`stageAssessment`、`learnerMemory`、`dialoguePlanning` 等内部规划语。
   - 若模型把内部教学规划泄露到 `reply`，后端会调用轻量改写节点 `rewriteStudentFacingReplyIfNeeded(...)`，将其改写为直接对学生说的自然语言。

5. **前端完成态 UI**
   - 实验页现在能识别 `sessionStatus === "completed"`。
   - 完成后会显示实验报告面板，并禁用普通输入框，避免实验已经结束后继续进入普通导师追问。
   - 报告面板提供“导出记录”和“重新开始”按钮。

这些改动仍未直接引入 `@langchain/langgraph` 依赖，但已经把 `/api/tutor` 拆出了 LangGraph 所需的关键节点语义：

```text
ContextBuilder
→ LearnerMemoryUpdater
→ StageAssessor
→ DialoguePlanner
→ TutorResponder
→ StudentFacingRewriter
→ SceneUpdatePlanner
→ StageRouter
→ ReportGenerator
→ END
```

下一步如果接入 LangGraph，只需要把这些函数迁移到 `graph/nodes/` 并用 `StateGraph` 串联即可。

## 2026-07-08 更新：由大模型生成虚拟实验室操作能力空间

本版本修正了“平台能力约束过死，核心概念任务每次都一样”的问题。

原先后端直接维护 `supportedStudentActions`，任务生成只能在固定能力列表中选择，容易收敛为同一套任务。现在改为两层结构：

1. `labAffordanceManifest`：只描述前端真实存在的低层能力，例如可拖动物体、白纸、距离辅助、对称辅助线、光路提示、可读状态字段，以及当前缺失的观察者位置、镜面旋转等变量。
2. `virtualLabCapabilitySpec`：由大模型根据 `labAffordanceManifest` 动态生成，包含本轮可用于教学任务设计的 `supportedStudentActions`、不可执行边界和任务设计提示。

因此，后端不再把“移动物体、白纸、测距、对称、光路”写成固定教学任务模板，而是把这些作为前端 affordance 交给大模型，由大模型决定本轮如何组织操作空间和任务切入点。

新的关键点：

- 新增 `LAB_AFFORDANCE_MANIFESTS`：低层界面能力清单，不是教学任务模板。
- 新增 `generateVirtualLabCapabilitySpecNode(...)`：用大模型从 affordance 生成本轮学生操作能力空间。
- `/api/extract-core-concepts`、`/api/design-task-relationships`、`/api/design-concept-tasks`、`/api/generate-concept-materials` 和旧 `/api/create-concept-strategy` 都会读取或生成该能力空间。
- 任务校验不再用 `supportedStudentActions` 关键词硬性收窄任务空间，默认只硬拦 `unsupportedStudentActions`，避免多样化任务被误杀。
- 前端 `currentPayload()` 会上传 `labAffordanceManifest` 和 `refreshNonce`；刷新核心概念时会清理旧缓存并重新生成能力空间。

这版的设计原则是：

```text
前端真实 affordance 约束可执行边界
↓
大模型生成本轮 supportedStudentActions
↓
大模型基于能力空间生成核心概念任务
↓
后端只拦截明确不可执行操作，不再固定任务模板
```

测试时可以先访问：

```bash
curl http://localhost:3000/api/health
```

应看到：

```json
{"build":"llm-affordance-generated-capability-v2"}
```


## Hotfix v3：任务标题具体性校验修正

本版本修复了核心概念任务关系图阶段的误拦截问题。上一版会把标题中包含“解释”的任务误判为“偏抽象”，例如：

- 打开光路提示观察反射光路和反向延长线解释镜后像位置

实际上这类标题同时包含学生可执行动作（打开/观察）和实验对象（光路/反射光/反向延长线/像位置），应被视为合格的虚拟实验任务。v3 调整了 `taskGraphValidationIssues`：

- 只有当任务标题缺少具体学生动作或缺少实验对象时，才把“解释、建构、总结”等认知词视为抽象风险。
- 新增支持动作词：打开、开启、显示、查看、读取、读出、微调等。
- 新增实验对象词：入射光、光线、反向延长线、提示、参照物等。
- 保留对平台不支持行为的硬拦截，例如改变观察位置、转动镜面、现实走动。

`/api/health` build 标识更新为：

```json
"llm-affordance-generated-capability-v3-title-validation"
```

## 2026-07-09 修正：任务校验改为行为/affordance 绑定，不再补对象词表

上一版 v3 解决了一个具体误判，但方式仍然偏局部：给校验器新增了一批对象词。这样遇到同类新表达时仍可能误判。

本版改为更通用的行为校验：

- 后端不再维护平面镜专属 `EXPERIMENT_OBJECT_PATTERN`。
- 任务是否具体不再由“标题是否命中某个对象词”决定。
- 校验逻辑改为：任务需要同时包含学生可执行行为，并且任务文本需要绑定到当前 `labAffordanceManifest` 或大模型生成的 `virtualLabCapabilitySpec` 中的 affordance / observable evidence。
- affordance 证据词由运行时从可拖动对象、可视化层、可读状态、模型生成的 supportedStudentActions 中抽取。
- 对长短语使用泛化重叠判断，避免后端为了每个新表达继续补词表。
- 仍然保留平台硬边界：没有前端变量支撑的行为，如改变观察者位置、转动镜面、现实中走动，继续被拦截。

健康检查 build 标识：

```json
{"build":"llm-affordance-generated-capability-v4-behavior-validation"}
```

## 2026-07-09 修复：最后阶段完成判定与报告导出

本版修复了进入最后阶段后长时间停留在“思考中”、无法稳定生成/导出实验报告的问题。

关键变化：

1. 最后阶段增加通用收束判断：当学生在最后阶段给出实质性概念回答，或明确询问“实验结束了吗 / 生成报告”等，后端会进入完成路由，不再继续卡在最后阶段追问。
2. 实验报告生成增加超时兜底：默认 `REPORT_GENERATION_TIMEOUT_MS=6500`。如果报告整理模型响应较慢，系统会使用基于 learnerMemory 的本地结构化报告兜底，避免前端一直显示“思考中”。
3. 前端报告面板增加“导出实验报告”按钮，导出 Markdown；“导出完整记录”会同时包含 `experimentReport` 和 `sessionStatus`。
4. `/api/health` build 标识更新为 `llm-affordance-generated-capability-v5-final-report-timeout`。

测试建议：

- 在最后阶段回答一句完整解释，例如“这是一个不存在的虚像，因为反射光进入眼睛，反向延长线指向镜后”。系统应生成实验报告并进入完成态。
- 如果模型报告生成慢，6.5 秒左右应自动兜底生成报告，而不是一直卡住。
- 完成后输入框会被禁用，报告面板应出现“导出实验报告 / 导出完整记录 / 重新开始”。

## 2026-07-13 update：能力层 AI 导师改造

本次修改不再针对某个单独错误做补丁，而是把 AI 导师的判断链升级为可迁移的能力层：

1. **ExperimentWorldModelBuilder**：为实验构建结构化世界模型，描述实体、物理不变量、可观察状态和最终解释需要包含的科学关系。
2. **StudentClaimExtractor**：先把学生自然语言抽取为科学主张 `claims`，再与实验世界模型比对，避免只看关键词或直接让模型判对错。
3. **PhysicsConsistencyChecker**：根据实验不变量检查学生主张是否与物理机制冲突；一旦冲突，阶段不能直接完成。
4. **EvidenceOperationAssessor**：根据前端实验状态检查学生是否真的完成操作证据链，而不是只接受口头回答。
5. **StageCompletionCapabilityGate**：阶段完成必须同时满足模型判断、物理一致性和操作证据，最后阶段只有全部通过才生成报告。
6. **ReportFinalizer / reportState**：后端统一返回 `reportState.ready`、`reportState.report`、`experimentReport`、`report`、`exportReady` 和 `finalReportReady`，前端据此显示导出按钮。

### 可拖动刻度尺测量

平面镜实验中的距离验证不再默认展示现成数字，而是进入“可拖动刻度尺测量模式”：

- 学生拖动刻度尺端点对准“真实物体—镜面”区间，记录物距。
- 再对准“镜面—镜中像”区间，记录像距。
- 改变真实物体位置后重复第二组测量。
- 后端通过 `measurementRecords.trials`、`rulerAligned` 和 `objectX` 变化判断证据链是否完成。

### 报告导出

实验完成后，前端会显示实验报告面板，并支持：

- 导出 HTML 实验报告。
- 导出 JSON 报告数据。
- 导出完整对话记录。


## 2026-07-14 hotfix：A/B 手动距离尺与无系统记录测量模式

本次修改针对测量阶段 AI 导师反复提示“系统没有两组记录”的问题。

### 修改目标

测量不再依赖系统自动记录两组 `measurementRecords`。学生只需要使用可操作的 A/B 距离尺：

1. 拖动 A、B 两个端点，对齐真实物体与镜面，读取 A-B 距离。
2. 再拖动 A、B 两个端点，对齐镜面与镜中像，读取 A-B 距离。
3. 把自己读出的两个数字或比较结论告诉 AI 导师。

### 主要改动

- 前端新增 A/B 双端点距离尺，学生可拖动端点自行测量。
- 关闭旧的黄色物距/像距直接答案线，右上角不再直接显示物距和像距数字。
- 删除“必须记录第一组/第二组 measurementRecords”的交互依赖。
- 后端 `assessMeasurementOperation` 改为手动读数模式：只确认距离尺工具是否显示；是否完成比较由 AI 导师根据学生报告的读数/结论判断。
- Prompt 约束新增：不要要求学生点击“记录当前测量”，不要要求补 `measurementRecords`。
- 保留 LangGraph Phase 1 节点：`ContextBuilderNode → LegacyTutorNode → CompletionFinalizerNode → ResponseNormalizerNode`。


## 2026-07-14 hotfix：移除刻度尺接像反馈

本次修复删除了把刻度尺当成接像工具的错误反馈。刻度尺/测距工具现在只承担 A-B 两端距离读数功能，不再作为遮挡物、接像工具或真实像承接面参与现象反馈。

- 白纸/光屏类器材仍可用于检验“虚像不能被承接”。
- 刻度尺只显示 A-B 距离读数，学生自行读取并在对话中报告。
- 后端物理模型同步标记 ruler 为 `measurementOnly`，并设置 `blocksLineOfSight: false`。
- AI 导师上下文不再把刻度尺解释为“接像失败”的证据来源。

## 2026-07-14 hotfix：光路提示自动打开与前端显示同步

本次修复将“光路提示”从单纯依赖模型精确输出 `sceneUpdate.showRay`，改为后端和前端共同维护的语义同步机制：

- 当前阶段允许 `showRay` 且阶段文本、学生回答或导师回复进入“光的反射、反射光进入眼睛、反向延长线、虚像位置解释”等机制解释语义时，后端会自动补齐 `sceneUpdate.showRay=true`。
- `sceneUpdateFromReplyReferences` 不再只识别“光路提示”四个字，也能识别“反射光、进入眼睛、反向延长线、像在镜后”等同义表达。
- 前端不再用当前阶段文本再次拦截 `lab.showRay`。只要后端合法返回 `showRay=true`，光路层就会显示，并且 `getLabState()` 会如实上报 `showRay=true`。

这避免了导师说“看光路/反射光”，但实验区没有打开光路层的问题。

## 2026-07-14 hotfix：阶段推进卡在上一阶段的修复

本次修复针对“光路提示阶段无法进入、系统停留在上一阶段”的问题。根因不是光路绘制本身，而是能力层把同一阶段中的多个证据支架（如 A/B 距离尺、对称辅助线、验证物体）错误地当成必须全部完成，导致学生已经完成测量或比较后仍被 `operation_evidence` 门控挡住。

修改后：

- 同一阶段出现多个实验辅助时，默认按“任一合适证据支架满足即可”处理；只有路线文本明确写着“全部、同时、依次、逐一完成”等，才要求全部证据支架满足。
- 新增通用语义推进桥 `shouldBridgeStageAdvance`：当操作证据已满足、学生回答已经包含测量读数/等距比较/对称关系/光路机制等实质性表达时，即使模型输出偏保守，也允许进入下一阶段。
- 保留物理一致性门控：如果学生说“真实光线穿过镜子到镜后”等错误表述，仍不会推进。
- 手动 A/B 测距模式仍然不要求 `measurementRecords`，不会再因为“系统没有记录两组数据”卡住。

这不是针对单句错误的补丁，而是把阶段推进从“所有辅助都必须打开”改为“证据支架组合语义可配置”，更适合后续扩展到其他实验。

## 2026-07-14 hotfix：导出对话稳定化

本次修复针对实验页“导出对话/导出完整记录”无法下载的问题。

- 修复前端 `exportDialogueRecord` 中后端日志响应变量作用域错误，避免点击导出时报 `data is not defined`。
- 导出不再强依赖 `/api/logs/:sessionId` 成功返回；即使后端日志读取失败，也会导出前端已有的聊天气泡、师生记录、路线、阶段、实验状态和核心概念包。
- 导出按钮安装逻辑支持页面已加载后的补丁执行，避免按钮没有挂载。
- 报告面板中的“导出完整记录”改为显式调用 `window.exportDialogueRecord()`，避免全局函数解析失败。

## Phase 1.5：路线约束对话改造

本版本在原有 LangGraph Phase 1 外壳基础上增加了“前两个模块约束 AI 导师对话”的运行时结构：

1. 新增 `experiments/plane_mirror/` 实验适配器雏形，集中管理平面镜实验的物理规则、平台 affordance、A/B 测距工具契约和阶段完成契约。
2. 新增 `ConceptTaskCompilerNode`，把核心概念模块与逻辑路线图模块输出的动态 `roadmap` 编译为 `executableRoadmap`。
3. `LegacyTutorNode` 不再只接收自由文本路线，而会接收 `currentStageRuntime`、`dialoguePolicy`、`completionContract` 和 `measurementToolContract`。
4. 新增 `DialogueConstraintGuardNode`，用于过滤未授权 `sceneUpdate`、清理旧测量话术，并阻止在证据槽位未满足时推进。
5. 新增 `CompletionGuardNode`，最终完成和阶段推进必须满足当前阶段 `completionContract`，否则继续围绕缺失槽位追问。
6. 后端 prompt 已加入 route-constrained dialogue 约束，AI 导师必须服从当前阶段的 `taskGoal / evidenceSlots / conceptSlots / allowedTutorMoves / forbiddenTutorMoves`。
7. 测距工具语义统一为 A/B 双端点手动测距：学生拖动两端并口头报告读数，系统不会自动记录物距/像距数据。

当前 LangGraph 流程：

```text
ContextBuilder
→ ConceptTaskCompiler
→ LegacyTutorNode
→ DialogueConstraintGuard
→ CompletionGuard
→ CompletionFinalizer
→ ResponseNormalizer
```

注意：本阶段仍保留 `LegacyTutorNode`，目标是先让原导师系统受到核心概念与逻辑路线图生成结果的约束；完整的 `LearnerMemoryUpdater / EvidenceExtractor / StageAssessor / DialoguePlanner / SceneUpdatePlanner / ReportGenerator` 拆分应放到下一阶段。

## v1.6.3.4 阶段权威恢复说明

本版恢复用户原始代码中的阶段推进权威。教师介入和路线调整作为旁路会话控制能力存在；未启用教师控制时，不会改变原 `stageProgress`。最终评价先于报告生成，但不会取消原导师已经判定完成的最终阶段。


## v1.6.3.5 最终收束评价

本版修复最终阶段已经满足要求却再次要求学生回看白纸、距离或其他前序行为的问题。

最终阶段的工作方式为：

1. 原 AI 导师判断最后阶段是否形成核心解释；
2. 前序阶段已经提交的操作与证据只用于整体总结，不再重新考核；
3. AI 生成对学生最后回答和整个实验过程的自然收束评价；
4. 报告生成器读取该评价并生成实验报告；
5. 同一轮回复告知学生报告已生成，可点击“查看报告详情”。

最终评价不能提出问题、补缺任务或要求学生回看实验。物理一致性仍为系统内部质量审计，不作为学生端评分或任务。

运行测试：

```bash
npm test
```

## v1.6.3.7：精简最终实验评价

最终导师回复从完整长篇回顾调整为简短收束：保留最后回答评价、核心科学解释、最多两条代表性实验依据、主要结论和报告入口。该调整仅发生在报告生成后的回复组装层，不参与阶段推进判定。
