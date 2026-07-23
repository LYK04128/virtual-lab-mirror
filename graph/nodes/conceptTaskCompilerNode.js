import { getExperimentAdapter } from "../../experiments/plane_mirror/adapter.js";
import { buildInquiryRouteProjection } from "./inquiryRouteProjection.js";

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function strings(value) {
  if (Array.isArray(value)) return value.map((x) => String(x || "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value.split(/[、,，;；\n]/).map((x) => x.trim()).filter(Boolean);
  }
  return [];
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function stageText(stage = {}) {
  return [
    stage.stageName,
    stage.title,
    stage.inquiryTask,
    stage.experimentTask,
    stage.studentAction,
    stage.tutorAction,
    stage.thinkingGoal,
    stage.advanceCondition,
    stage.successCriteria,
    ...(Array.isArray(stage.completionEvidence) ? stage.completionEvidence : []),
    ...(Array.isArray(stage.expectedEvidence) ? stage.expectedEvidence : []),
    ...(Array.isArray(stage.requiredEvidence) ? stage.requiredEvidence : [])
  ].filter(Boolean).join(" ");
}

function unique(items) {
  return Array.from(new Set(strings(items)));
}

function inferAllowedSceneUpdates(stage = {}, adapter) {
  const explicit = unique(stage.allowedSceneUpdates || stage.sceneUpdates || stage.supportedSceneUpdates);
  const text = stageText(stage);
  const inferred = [];
  if (/预测|想一想|先判断|会怎样/.test(text)) inferred.push("predictionMode", "promptOverlay");
  if (/对称|位置关系|镜面两侧/.test(text)) inferred.push("showSymmetryLine");
  if (/测量|距离|物距|像距|等距|A.?B|读数|比较.*距离/.test(text)) inferred.push("showDistance", "measurementMode", "showRuler");
  if (/白纸|光屏|验证物体|定位|放在|承接/.test(text)) inferred.push("showProbeObject");
  if (/光路|反射|反向延长线|眼睛|虚像|镜后|为什么/.test(text)) inferred.push("showRay");

  const supported = new Set(adapter?.affordanceManifest?.supportedSceneUpdates || []);
  return Array.from(new Set([...explicit, ...inferred])).filter((key) => supported.has(key));
}

function inferTutorMoves(stage = {}, completionContract = {}, adapter) {
  const text = stageText(stage);
  const moves = [];
  const forbidden = [
    "跳过当前任务直接进入后续阶段",
    "在完成条件未满足时生成实验报告",
    "请求当前阶段不支持的实验辅助或平台操作",
    "直接替学生说出核心结论"
  ];

  if (/预测|会怎样/.test(text)) {
    moves.push("要求学生先提出预测", "引导学生通过操作观察预测是否成立", "追问预测和观察是否一致");
  }
  if (/测量|距离|物距|像距|等距|A.?B|读数/.test(text)) {
    moves.push(...adapter.measurementToolContract.allowedTutorMoves);
    forbidden.push(...adapter.measurementToolContract.forbiddenTutorMoves);
  }
  if (/对称|位置关系/.test(text)) {
    moves.push("引导学生观察物体和像位于镜面两侧", "追问学生用自己的话描述对称关系", "总结位置关系但不替学生直接完成解释");
  }
  if (/白纸|光屏|验证物体|定位/.test(text)) {
    moves.push("提示学生使用白纸或验证物体定位", "追问定位结果与前面距离或对称证据是否一致", "纠正把平面镜虚像当成真实承接像的误解");
  }
  if (/光路|反射|反向延长线|虚像|镜后|眼睛/.test(text) || completionContract.contractType?.includes("mechanism")) {
    moves.push("引导学生描述真实光路", "追问为什么人会觉得光来自镜后", "追问镜后是否有真实物体", "要求学生把光路解释与前面证据联系起来");
  }
  if (!moves.length) moves.push("承认学生已有观察", "围绕当前任务追问缺失证据", "在证据充分时做阶段小结");

  return { allowedTutorMoves: Array.from(new Set(moves)), forbiddenTutorMoves: Array.from(new Set(forbidden)) };
}

function inferRequiredMaterials(stage = {}, adapter) {
  const explicit = unique(stage.requiredMaterials || stage.materials || stage.materialIds);
  const text = stageText(stage);
  const inferred = [];
  if (/测量|距离|物距|像距|等距|A.?B|读数/.test(text)) inferred.push(adapter.measurementToolContract.id);
  if (/白纸|光屏|验证物体|定位/.test(text)) inferred.push("paper_or_probe_object");
  return Array.from(new Set([...explicit, ...inferred]));
}

function normalizeStage(stage = {}, index = 0, context = {}, adapter) {
  const title = firstString(stage.stageName, stage.title, stage.taskTitle, `阶段 ${index + 1}`);
  const sourceTaskIds = unique(stage.sourceTaskIds || stage.sourceTaskId || stage.relatedTaskIds || stage.taskId || stage.id);
  const targetConceptIds = unique(stage.targetConceptIds || stage.targetConcepts || stage.conceptIds || stage.coreConcepts);
  const completionContract = adapter.buildCompletionContract(stage, {
    ...context,
    isFinalStage: index === context.stageCount - 1
  });
  const tutorPolicy = inferTutorMoves(stage, completionContract, adapter);
  const requiredEvidence = unique(stage.requiredEvidence || stage.expectedEvidence || stage.completionEvidence || completionContract.requiredSlots?.map((slot) => slot.label));
  const expectedStudentActions = unique(stage.expectedStudentActions || stage.keyOperations || stage.studentActions || stage.studentAction || stage.experimentTask);
  const evidenceSlots = unique(stage.evidenceSlots || completionContract.requiredSlots?.map((slot) => slot.id) || requiredEvidence);
  const conceptSlots = unique(stage.conceptSlots || completionContract.requiredSlots?.map((slot) => slot.label) || targetConceptIds);
  const allowedSceneUpdates = inferAllowedSceneUpdates(stage, adapter);
  const requiredMaterials = inferRequiredMaterials(stage, adapter);
  const sourceTaskOperations = unique(
    stage.sourceTaskOperations ||
    stage.studentOperations ||
    stage.keyOperations ||
    stage.operationSteps ||
    stage.steps
  );
  const requiredMaterialDetails = asArray(stage.requiredMaterialDetails || stage.materialDetails || stage.taskSpecificMaterials);

  const projection = buildInquiryRouteProjection({
    stage,
    index,
    title,
    sourceTaskIds,
    targetConceptIds,
    tutorPolicy,
    completionContract,
    expectedStudentActions,
    sourceTaskOperations,
    evidenceSlots,
    conceptSlots,
    requiredEvidence,
    allowedSceneUpdates,
    requiredMaterials,
    requiredMaterialDetails
  });

  return {
    stageId: firstString(stage.stageId, stage.id, stage.taskId, `stage_${index + 1}`),
    stageIndex: index,
    title,
    sourceTaskIds,
    targetConceptIds,
    taskGoal: firstString(stage.taskGoal, stage.thinkingGoal, stage.inquiryTask, stage.experimentTask, stage.studentAction),
    expectedStudentActions,
    sourceTaskOperations,
    evidenceSlots,
    conceptSlots,
    requiredEvidence,
    allowedTutorMoves: tutorPolicy.allowedTutorMoves,
    forbiddenTutorMoves: tutorPolicy.forbiddenTutorMoves,
    allowedSceneUpdates,
    requiredMaterials,
    requiredMaterialDetails,
    completionContract,
    transitionCondition: firstString(stage.transitionCondition, stage.advanceCondition, stage.successCriteria),
    ...projection,
    raw: stage
  };
}

function extractConceptPackage(state = {}) {
  const request = state.request || {};
  return state.concept?.conceptPackage || request.conceptPackage || request.conceptStrategy || request.confirmedConceptStrategy || request.labState?.conceptPackage || {};
}

function extractRoadmap(state = {}) {
  const request = state.request || {};
  const candidate = state.route?.roadmap || request.roadmap || request.inquiryRoadmap || request.route || request.taskGraph?.stages || [];
  return Array.isArray(candidate) ? candidate : [];
}

export async function conceptTaskCompilerNode(state = {}) {
  const request = state.request || {};
  const experimentType = request.experimentType || request.labState?.experiment || "plane_mirror";
  const adapter = getExperimentAdapter(experimentType);
  const conceptPackage = extractConceptPackage(state);
  const roadmap = extractRoadmap(state);
  const stageCount = roadmap.length;
  const executableRoadmap = roadmap.map((stage, index) => normalizeStage(stage, index, { conceptPackage, stageCount }, adapter));
  const currentStageIndex = Number(state.route?.currentStageIndex ?? request.currentStageIndex ?? 0) || 0;
  const boundedIndex = Math.max(0, Math.min(currentStageIndex, Math.max(executableRoadmap.length - 1, 0)));
  const currentStageRuntime = executableRoadmap[boundedIndex] || null;

  return {
    concept: {
      ...(state.concept || {}),
      conceptPackage,
      executableRoadmap,
      measurementToolContract: adapter.measurementToolContract
    },
    route: {
      ...(state.route || {}),
      roadmap,
      executableRoadmap,
      currentStageRuntime,
      routeVersion: state.route?.routeVersion || request.routeVersion || 1
    },
    controller: {
      ...(state.controller || {}),
      routeConstrainedDialogue: true,
      currentStageRuntime
    },
    dialogue: {
      ...(state.dialogue || {}),
      policy: currentStageRuntime ? {
        mode: "compiled_context_only",
        note: "当前版本只编译路线上下文，不启用硬门控覆盖导师回复。",
        studentVisibleStage: currentStageRuntime.studentVisibleStage || null,
        tutorGuidanceStage: currentStageRuntime.tutorGuidanceStage || null,
        assessmentStage: currentStageRuntime.assessmentStage || null,
        allowedTutorMoves: currentStageRuntime.allowedTutorMoves,
        forbiddenTutorMoves: currentStageRuntime.forbiddenTutorMoves,
        evidenceSlots: currentStageRuntime.evidenceSlots,
        conceptSlots: currentStageRuntime.conceptSlots,
        completionContract: currentStageRuntime.completionContract
      } : null
    },
    measurementToolContract: adapter.measurementToolContract,
    experimentAdapter: {
      experimentType: adapter.experimentType,
      physicsRules: adapter.physicsRules,
      affordanceManifest: adapter.affordanceManifest
    },
    trace: {
      conceptTaskCompilerNode: {
        status: "ok",
        experimentType: adapter.experimentType,
        stageCount: executableRoadmap.length,
        currentStageIndex: boundedIndex,
        currentStageId: currentStageRuntime?.stageId || null,
        currentContractType: currentStageRuntime?.completionContract?.contractType || null,
        timestamp: new Date().toISOString()
      }
    }
  };
}
