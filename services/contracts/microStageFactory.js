import crypto from "node:crypto";
import { validateContract } from "./contractValidator.js";
import { issue, validationResult } from "./result.js";
import { resolveExperimentCapabilities } from "./vocabulary.js";

const TEMPLATE_DEFINITIONS = Object.freeze({
  observe_before_explain: {
    capabilityTarget: "scientific_observation",
    instruction: "先完成观察，只描述看到的现象，再进行解释。",
    tutorGoal: "要求学生区分观察与解释，并用自己的话准确描述现象。",
    requiredOperationIds: ["observe_image_location"],
    requiredMaterialIds: ["plane_mirror", "front_object"],
    allowedSceneUpdates: [],
    evidenceType: "observation",
    evidenceDescription: "学生准确描述当前实验现象",
    expression: "学生先报告观察到的现象，不直接给出机制解释。",
  },
  prediction_then_test: {
    capabilityTarget: "prediction_testing",
    instruction: "先写出预测，再拖动物体进行验证并比较。",
    tutorGoal: "先收集学生预测，再要求学生用真实操作核对。",
    requiredOperationIds: ["state_prediction", "move_real_object", "compare_prediction_with_observation"],
    requiredMaterialIds: ["plane_mirror", "front_object"],
    allowedSceneUpdates: ["predictionMode", "promptOverlay"],
    evidenceType: "prediction_revision",
    evidenceDescription: "学生比较预测与实际观察",
    expression: "学生说明预测是否得到支持以及是否需要修正。",
  },
  repeat_measurement: {
    capabilityTarget: "measurement_reliability",
    instruction: "把物体移到一个新位置，再次读取物距和像距并比较。",
    tutorGoal: "要求学生独立完成新一组测量，只在操作困难时提供最小支架。",
    requiredOperationIds: ["move_real_object", "manual_measure_object_distance", "manual_measure_image_distance", "compare_distance_readings"],
    requiredMaterialIds: ["front_object", "manual_ab_distance_tool"],
    allowedSceneUpdates: ["showDistance", "measurementMode", "showRuler"],
    evidenceType: "measurement",
    evidenceDescription: "学生报告一组新的物距和像距并进行比较",
    expression: "学生说明新读数是否支持原有关系。",
  },
  compare_evidence: {
    capabilityTarget: "data_comparison",
    instruction: "把已有的两组或多组证据放在一起比较，说明共同规律。",
    tutorGoal: "要求学生比较证据，而不是只复述单次观察。",
    requiredOperationIds: ["compare_distance_readings", "connect_evidence_to_conclusion"],
    requiredMaterialIds: ["manual_ab_distance_tool"],
    allowedSceneUpdates: ["showDistance", "showRuler"],
    evidenceType: "comparison",
    evidenceDescription: "学生比较多组证据并说明共同规律",
    expression: "学生用比较结果支持一个明确结论。",
  },
  claim_evidence_link: {
    capabilityTarget: "evidence_based_reasoning",
    instruction: "选择本次实验中的证据，说明它们如何支持你的结论。",
    tutorGoal: "引导学生明确区分主张、证据和解释。",
    requiredOperationIds: ["connect_evidence_to_conclusion"],
    requiredMaterialIds: [],
    allowedSceneUpdates: [],
    evidenceType: "explanation",
    evidenceDescription: "学生建立主张与实验依据之间的联系",
    expression: "学生按证据—结论的顺序进行说明。",
  },
  prediction_revision: {
    capabilityTarget: "hypothesis_revision",
    instruction: "回顾原来的预测，并根据观察结果说明需要保留或修正什么。",
    tutorGoal: "帮助学生依据证据修正预测，而不是只给出最终答案。",
    requiredOperationIds: ["reflect_on_prediction"],
    requiredMaterialIds: [],
    allowedSceneUpdates: [],
    evidenceType: "prediction_revision",
    evidenceDescription: "学生根据证据修正或确认原预测",
    expression: "学生说明预测与证据之间的关系。",
  },
  transfer_challenge: {
    capabilityTarget: "transfer_application",
    instruction: "把物体移到一个新的位置，先预测像的位置，再进行验证。",
    tutorGoal: "检查学生能否把已形成的规律迁移到新位置。",
    requiredOperationIds: ["transfer_to_new_position", "state_prediction", "move_real_object", "compare_prediction_with_observation"],
    requiredMaterialIds: ["plane_mirror", "front_object"],
    allowedSceneUpdates: ["predictionMode"],
    evidenceType: "prediction_revision",
    evidenceDescription: "学生在新位置正确应用并验证已学规律",
    expression: "学生说明新情境中的预测及验证结果。",
  },
});

function safeId(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "stage";
}

export function listMicroStageTemplates() {
  return Object.keys(TEMPLATE_DEFINITIONS);
}

export function createMicroStage(templateId, options = {}) {
  const template = TEMPLATE_DEFINITIONS[templateId];
  if (!template) throw new Error(`Unknown micro-stage template: ${templateId}`);
  const now = options.createdAt || new Date().toISOString();
  const suffix = options.idSuffix || crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  const stageId = options.stageId || `micro_${safeId(templateId)}_${suffix}`;
  const evidenceId = options.evidenceId || `evidence_${safeId(templateId)}_${suffix}`;
  const createdBy = options.createdBy || { actorType: "teacher", actorId: "teacher" };
  return {
    schemaVersion: "1.0.0",
    stageId,
    experimentId: options.experimentId || "plane_mirror",
    templateId,
    temporary: true,
    capabilityTarget: options.capabilityTarget || template.capabilityTarget,
    reason: options.reason || "教师根据学生当前表现插入一个临时科学探究阶段。",
    insertedAfterStageId: options.insertedAfterStageId,
    returnToStageId: options.returnToStageId,
    targetConceptIds: options.targetConceptIds || [],
    studentTask: {
      instruction: options.instruction || template.instruction,
      requiredOperationIds: options.requiredOperationIds || template.requiredOperationIds,
    },
    tutorGoal: options.tutorGoal || template.tutorGoal,
    requiredMaterialIds: options.requiredMaterialIds || template.requiredMaterialIds,
    allowedSceneUpdates: options.allowedSceneUpdates || template.allowedSceneUpdates,
    expectedEvidence: [{
      evidenceId,
      description: options.evidenceDescription || template.evidenceDescription,
      evidenceType: options.evidenceType || template.evidenceType,
      sourceOperationIds: options.requiredOperationIds || template.requiredOperationIds,
      relatedMaterialIds: options.requiredMaterialIds || template.requiredMaterialIds,
      required: true,
    }],
    completionCondition: {
      policy: "all_required",
      requiredOperationIds: options.requiredOperationIds || template.requiredOperationIds,
      requiredEvidenceIds: [evidenceId],
      studentExpression: {
        required: true,
        description: options.studentExpression || template.expression,
      },
    },
    createdBy,
    createdAt: now,
    lifecycle: {
      status: options.status || "draft",
      restoreOriginalRouteAfterCompletion: true,
    },
    metadata: {
      source: "teacher_control",
      ...(options.metadata || {}),
    },
  };
}

export function validateMicroStage(microStage, { roadmap = null, experimentAdapter = null } = {}) {
  const schemaResult = validateContract("micro-stage", microStage);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!microStage || typeof microStage !== "object") return validationResult(errors, warnings);

  if (microStage.temporary !== true) errors.push(issue("micro_stage_not_temporary", "A micro-stage must be temporary.", "/temporary"));
  if (microStage.lifecycle?.restoreOriginalRouteAfterCompletion !== true) errors.push(issue("missing_route_restore", "A micro-stage must restore the original route after completion.", "/lifecycle/restoreOriginalRouteAfterCompletion"));
  if (microStage.insertedAfterStageId === microStage.returnToStageId) warnings.push(issue("same_insert_and_return", "The return stage is the same as the insertion stage.", "/returnToStageId"));

  if (roadmap) {
    const stageIds = new Set((roadmap.stages || []).map((stage) => stage.stageId));
    if (!stageIds.has(microStage.insertedAfterStageId)) errors.push(issue("unknown_insert_stage", `Unknown insertion stage: ${microStage.insertedAfterStageId}.`, "/insertedAfterStageId"));
    if (!stageIds.has(microStage.returnToStageId)) errors.push(issue("unknown_return_stage", `Unknown return stage: ${microStage.returnToStageId}.`, "/returnToStageId"));
    if (stageIds.has(microStage.stageId)) errors.push(issue("duplicate_micro_stage_id", `Stage ID already exists: ${microStage.stageId}.`, "/stageId"));
  }

  const capabilities = resolveExperimentCapabilities(microStage.experimentId, experimentAdapter);
  for (const materialId of microStage.requiredMaterialIds || []) {
    if (capabilities.materialIds.size && !capabilities.materialIds.has(materialId)) errors.push(issue("unsupported_material", `Unsupported material: ${materialId}.`, "/requiredMaterialIds"));
  }
  for (const operationId of microStage.studentTask?.requiredOperationIds || []) {
    if (capabilities.operationIds.size && !capabilities.operationIds.has(operationId)) errors.push(issue("unsupported_operation", `Unsupported operation: ${operationId}.`, "/studentTask/requiredOperationIds"));
  }
  for (const sceneUpdate of microStage.allowedSceneUpdates || []) {
    if (capabilities.sceneUpdates.size && !capabilities.sceneUpdates.has(sceneUpdate)) errors.push(issue("unsupported_scene_update", `Unsupported scene update: ${sceneUpdate}.`, "/allowedSceneUpdates"));
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema });
}
