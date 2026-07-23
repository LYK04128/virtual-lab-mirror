function asArray(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
  if (typeof value === "string") return value.split(/[、,，;；\n]/).map((v) => v.trim()).filter(Boolean);
  if (value && typeof value === "object") return Object.values(value).filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
  return [];
}

function asText(value) {
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(asText).filter(Boolean).join(" ");
  return String(value || "").trim();
}

function unique(items) {
  return Array.from(new Set(asArray(items).map((x) => String(x || "").trim()).filter(Boolean)));
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function joinedStageText(stage = {}, projected = {}) {
  return [
    stage.stageName,
    stage.title,
    stage.taskTitle,
    stage.studentFacingRouteBrief,
    stage.observationPrompt,
    stage.experimentTask,
    stage.studentAction,
    stage.tutorAction,
    stage.pedagogicalMove,
    stage.operationRouteSummary,
    stage.advanceCondition,
    stage.successCriteria,
    projected.title,
    projected.taskGoal,
    ...(asArray(stage.studentOperations)),
    ...(asArray(stage.expectedStudentActions)),
    ...(asArray(stage.keyOperations)),
    ...(asArray(stage.aiTutorOperations)),
    ...(asArray(stage.allowedSceneUpdates)),
    ...(asArray(stage.targetConcepts)),
    ...(asArray(stage.targetConceptIds))
  ].filter(Boolean).join(" ");
}

export function inferInquiryStageKind(stage = {}, projected = {}) {
  const text = joinedStageText(stage, projected);
  if (/新位置|迁移|没试过|新情境|挑战/.test(text)) return "transfer";
  if (/predictionMode|预测|预想|猜想|先说|原有想法|会怎样/.test(text)) return "prediction";
  if (/showDistance|measurementMode|showRuler|测量|距离|读数|A.?B|物距|像距/.test(text)) return "measure";
  if (/showProbeObject|白纸|光屏|验证物体|定位|承接|触碰/.test(text)) return "probe";
  if (/showRay|光路|反射|眼睛|光线|路径|延长线/.test(text)) return "ray";
  if (/showSymmetryLine|对称线|辅助线|两侧|位置关系|对应位置|上下|左右|对应/.test(text)) return "position";
  return "observe";
}

const SPOILER_PATTERN = /显化概念|推进条件|训练技能|AI导师|导师参考|阶段总结|等距关系|物距\s*=\s*像距|物距等于像距|像与物.*等距|镜面对称关系|镜面像一条对称轴|对称轴|虚像|反向延长线|镜后没有|镜后不是真|镜后真的|镜后像|像所在|镜后.*位置|真实光线并未|并未.*会聚|不能.*承接|光屏不能|白纸.*不能|证明|验证.*结论|平面镜成像规律|正确结论/;

function isSpoilerText(text = "") {
  return SPOILER_PATTERN.test(String(text || ""));
}

function sceneSupportNames(keys = []) {
  const map = {
    predictionMode: "预测提示",
    promptOverlay: "屏幕提示语",
    showSymmetryLine: "位置辅助线",
    showDistance: "A/B 距离尺",
    measurementMode: "A/B 距离尺",
    showRuler: "A/B 距离尺",
    showProbeObject: "白纸/验证物体",
    showRay: "光路提示"
  };
  return unique(keys.map((key) => map[key] || key));
}

function neutralTitle(kind, index) {
  const titles = {
    prediction: "先预测，再观察变化",
    measure: "用两次读数比较变化",
    position: "用位置辅助线整理观察",
    probe: "用白纸/验证物体核对位置",
    ray: "用光路提示描述路径",
    transfer: "换一个新位置做判断挑战",
    observe: "完成本步观察任务"
  };
  return titles[kind] || `实验步骤 ${index + 1}`;
}

function neutralReferenceLogic(kind) {
  const map = {
    prediction: "先表达你的想法，再用拖动操作核对",
    measure: "先提出一种可能解释，再用两次读数检查它是否站得住",
    position: "把前面观察到的变化整理成更清楚的位置描述",
    probe: "用额外参照物和画面提示核对你看到的位置",
    ray: "把前面的位置观察和画面中的路径提示联系起来",
    transfer: "把前面形成的方法用到一个新位置中",
    observe: "按当前路线完成操作、观察和记录"
  };
  return map[kind] || map.observe;
}

function materialNames(details = [], ids = []) {
  const fromDetails = asArray(details).map((item) => {
    if (typeof item === "string") return item;
    return item?.studentFacingName || item?.name || item?.title || item?.label || item?.id || "";
  }).filter(Boolean);
  if (fromDetails.length) return unique(fromDetails);
  const map = {
    manual_ab_distance_tool: "A/B 距离尺",
    paper_or_probe_object: "白纸/验证物体",
    plane_mirror: "平面镜",
    front_object: "镜前蜡烛/可移动物体"
  };
  return unique(asArray(ids).map((id) => map[id] || id));
}

function defaultActionSteps(kind) {
  const defaults = {
    prediction: [
      "先不要拖动，写下你认为画面会怎样变化",
      "水平拖动蜡烛一小段距离",
      "再上下拖动蜡烛一小段距离",
      "观察画面中哪些位置发生了变化",
      "把预测和实际观察告诉 AI 导师"
    ],
    measure: [
      "打开 A/B 距离尺",
      "在当前位置读取需要比较的两侧距离",
      "把蜡烛拖到另一个位置",
      "再次读取两侧距离",
      "把两次读数告诉 AI 导师"
    ],
    position: [
      "打开位置辅助线",
      "观察蜡烛和画面中对应位置分别在镜面的哪一侧",
      "拖动蜡烛到新的位置",
      "继续观察这种位置对应是否保持稳定",
      "用自己的话描述你看到的位置变化"
    ],
    probe: [
      "打开白纸/验证物体",
      "把它拖到你认为看到的位置附近",
      "观察它和画面中看到的位置有什么关系",
      "保持蜡烛不动，再按提示观察路径变化",
      "把白纸和路径提示分别帮你确认了什么告诉 AI 导师"
    ],
    ray: [
      "打开光路提示",
      "沿提示线观察光从哪里出发、经过哪里、最后到哪里",
      "用自己的话按顺序描述这条路径",
      "把这个描述和前面的位置观察联系起来告诉 AI 导师"
    ],
    transfer: [
      "选择一个还没有试过的新位置",
      "在拖动之前先判断画面中看到的位置会在哪里",
      "说出你这次判断依据了前面哪些观察",
      "再拖动蜡烛进行验证",
      "如果判断不完全一致，说明哪一步想法需要调整"
    ],
    observe: [
      "按当前提示完成操作",
      "观察画面变化",
      "记录你实际看到的现象",
      "把观察结果告诉 AI 导师"
    ]
  };
  return defaults[kind] || defaults.observe;
}

function projectOperation(text, kind) {
  const value = String(text || "").trim();
  if (!value) return "";
  if (kind === "measure" && /物距|像距|像贴|贴在镜面/.test(value)) return /再次|第二|另一|新位置/.test(value) ? "再次读取需要比较的两侧距离" : "读取当前位置需要比较的两侧距离";
  if (kind === "probe" && /镜后|像所在|像的位置/.test(value)) return "把白纸/验证物体拖到你认为看到的位置附近";
  if (isSpoilerText(value)) return "";
  return value;
}

function actionStepsForStudent({ stage = {}, expectedStudentActions = [], sourceTaskOperations = [], kind }) {
  const raw = [
    ...asArray(stage.studentFacingRouteSteps),
    ...asArray(stage.studentFacingActions),
    ...asArray(stage.studentOperations),
    ...asArray(expectedStudentActions),
    ...asArray(sourceTaskOperations),
    ...asArray(stage.keyOperations),
    ...asArray(stage.studentAction)
  ];
  const cleaned = unique(raw.map((item) => projectOperation(item, kind)).filter(Boolean));
  if (cleaned.length >= 3) return cleaned.slice(0, 6);
  return defaultActionSteps(kind);
}

function observationPromptForStudent(stage = {}, kind) {
  const explicit = firstString(stage.studentFacingObservationPrompt, stage.observationPrompt);
  if (explicit && !isSpoilerText(explicit)) return explicit;
  const prompts = {
    prediction: "你的预测和实际看到的变化有哪些相同或不同？",
    measure: "两次读数有什么变化？这些读数支持你原来的想法吗？",
    position: "拖动前后，两个位置之间有什么保持不变？",
    probe: "白纸/验证物体和路径提示分别帮你确认了什么？",
    ray: "你能按顺序说出画面中提示的路径吗？它和前面的观察有什么联系？",
    transfer: "你这次判断主要依据了前面哪些观察？",
    observe: "你做了什么操作？看到了什么变化？"
  };
  return prompts[kind] || prompts.observe;
}

function safeStudentTitle(stage = {}, kind, index) {
  const explicit = firstString(stage.studentFacingRouteBrief, stage.safeStudentTitle, stage.displayTitle);
  if (explicit && explicit.length <= 36 && !isSpoilerText(explicit)) return explicit;
  return neutralTitle(kind, index);
}

function buildStudentVisibleStage(input) {
  const { stage, index, kind, requiredMaterialDetails, requiredMaterials, allowedSceneUpdates, expectedStudentActions, sourceTaskOperations } = input;
  return {
    title: safeStudentTitle(stage, kind, index),
    referenceLogic: neutralReferenceLogic(kind),
    shortGoal: neutralReferenceLogic(kind),
    materials: materialNames(requiredMaterialDetails, requiredMaterials),
    actionSteps: actionStepsForStudent({ stage, expectedStudentActions, sourceTaskOperations, kind }),
    observationPrompt: observationPromptForStudent(stage, kind),
    availableSupports: sceneSupportNames(allowedSceneUpdates),
    routeProjection: "studentVisibleStage_from_logic_route",
    displayPolicy: "student_action_view_no_answer_leak"
  };
}

function buildTutorGuidanceStage(input) {
  const { stage, targetConceptIds, tutorPolicy, completionContract } = input;
  return {
    targetConcepts: unique(stage.targetConcepts || targetConceptIds),
    pedagogicalMove: firstString(stage.pedagogicalMove, stage.tutorAction),
    tutorMoves: unique(stage.aiTutorOperations || tutorPolicy.allowedTutorMoves),
    allowedTutorMoves: tutorPolicy.allowedTutorMoves,
    forbiddenTutorMoves: unique([
      ...asArray(tutorPolicy.forbiddenTutorMoves),
      "不要把 targetConcepts、completionContract 或推进条件直接展示给学生",
      "不要直接替学生说出阶段结论",
      "不要把学生可见路线写成答案提示"
    ]),
    expectedStudentThinkingBehavior: firstString(stage.expectedStudentThinkingBehavior, stage.advanceCondition),
    doNotReveal: unique([
      ...(completionContract.requiredSlots || []).map((slot) => slot.label || slot.id),
      ...(asArray(stage.targetConcepts || targetConceptIds))
    ]).filter(Boolean)
  };
}

function buildAssessmentStage(input) {
  const { stage, evidenceSlots, conceptSlots, requiredEvidence, completionContract } = input;
  return {
    evidenceSlots,
    conceptSlots,
    requiredEvidence,
    completionContract,
    transitionCondition: firstString(stage.transitionCondition, stage.advanceCondition, stage.successCriteria),
    sourceAdvanceCondition: firstString(stage.advanceCondition, stage.successCriteria),
    hiddenFromStudent: true
  };
}

export function buildInquiryRouteProjection(input = {}) {
  const kind = inferInquiryStageKind(input.stage || {}, input);
  const studentVisibleStage = buildStudentVisibleStage({ ...input, kind });
  const tutorGuidanceStage = buildTutorGuidanceStage(input);
  const assessmentStage = buildAssessmentStage(input);
  const internalStageRuntime = {
    targetConceptIds: input.targetConceptIds || [],
    evidenceSlots: input.evidenceSlots || [],
    conceptSlots: input.conceptSlots || [],
    allowedTutorMoves: input.tutorPolicy?.allowedTutorMoves || [],
    forbiddenTutorMoves: tutorGuidanceStage.forbiddenTutorMoves || [],
    allowedSceneUpdates: input.allowedSceneUpdates || [],
    requiredMaterials: input.requiredMaterials || [],
    completionContract: input.completionContract || {},
    transitionCondition: assessmentStage.transitionCondition
  };
  return {
    inquiryStageKind: kind,
    studentVisibleStage,
    tutorGuidanceStage,
    assessmentStage,
    internalStageRuntime
  };
}
