import { validateContract } from "./contractValidator.js";
import { validateRoadmap } from "./roadmapValidator.js";
import { validateMicroStage } from "./microStageFactory.js";
import { issue, validationResult } from "./result.js";
import { FORBIDDEN_TEACHER_STATE_FIELDS, resolveExperimentCapabilities } from "./vocabulary.js";

function findForbiddenFields(value, path = "", findings = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findForbiddenFields(item, `${path}/${index}`, findings));
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}/${key}`;
      if (FORBIDDEN_TEACHER_STATE_FIELDS.includes(key)) findings.push({ key, path: childPath });
      findForbiddenFields(child, childPath, findings);
    }
  }
  return findings;
}

export function validateTeacherCommand(input, options = {}) {
  const command = input?.command || input;
  const sessionState = input?.command ? input.sessionState : options.sessionState;
  const roadmap = input?.command ? input.roadmap : options.roadmap;
  const experimentAdapter = input?.command ? input.experimentAdapter : options.experimentAdapter;
  const schemaResult = validateContract("teacher-command", command);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!command || typeof command !== "object") return validationResult(errors, warnings);

  for (const finding of findForbiddenFields(command)) {
    errors.push(issue("forbidden_stage_field", `Teacher commands must not directly write ${finding.key}.`, finding.path));
  }

  if (sessionState) {
    if (command.sessionId !== sessionState.sessionId) errors.push(issue("session_mismatch", "Teacher command targets a different session.", "/sessionId"));
    if (command.experimentId !== sessionState.experimentId) errors.push(issue("experiment_mismatch", "Teacher command targets a different experiment.", "/experimentId"));
    if (sessionState.status === "completed" && !["pause_session"].includes(command.type)) errors.push(issue("completed_session", "Teaching commands cannot be applied after the session is completed.", "/type"));
    if (command.type === "pause_session" && sessionState.status === "paused") errors.push(issue("already_paused", "Session is already paused.", "/type"));
    if (command.type === "resume_session" && sessionState.status !== "paused") errors.push(issue("not_paused", "Only a paused session can be resumed.", "/type"));
  }

  const stageIds = new Set((roadmap?.stages || []).map((stage) => stage.stageId));
  if (command.targetStageId && roadmap && !stageIds.has(command.targetStageId)) errors.push(issue("unknown_target_stage", `Unknown target stage: ${command.targetStageId}.`, "/targetStageId"));
  if (roadmap) {
    const routeResult = validateRoadmap(roadmap, { experimentAdapter });
    if (!routeResult.valid) warnings.push(issue("roadmap_context_invalid", "The supplied roadmap context is invalid; command policy results may be incomplete.", "", { errorCount: routeResult.errors.length }));
  }

  const currentStageId = sessionState?.routeState?.currentStageId;
  const completedStageIds = new Set(sessionState?.routeState?.completedStageIds || []);
  if (["suggest_tutor_focus", "repeat_verification", "confirm_mastery", "open_material", "close_material"].includes(command.type) && command.targetStageId && currentStageId && command.targetStageId !== currentStageId) {
    errors.push(issue("target_not_current_stage", `${command.type} must target the current stage.`, "/targetStageId"));
  }
  if (command.targetStageId && completedStageIds.has(command.targetStageId) && command.type !== "confirm_mastery") {
    errors.push(issue("completed_stage_target", "The command cannot reopen or modify a completed stage.", "/targetStageId"));
  }

  const capabilities = resolveExperimentCapabilities(command.experimentId, experimentAdapter);
  const materialIds = [command.payload?.materialId, ...(command.payload?.requiredMaterialIds || [])].filter(Boolean);
  for (const materialId of materialIds) {
    if (capabilities.materialIds.size && !capabilities.materialIds.has(materialId)) errors.push(issue("unsupported_material", `Unsupported material: ${materialId}.`, "/payload"));
  }
  for (const operationId of command.payload?.requiredOperationIds || []) {
    if (capabilities.operationIds.size && !capabilities.operationIds.has(operationId)) errors.push(issue("unsupported_operation", `Unsupported operation: ${operationId}.`, "/payload/requiredOperationIds"));
  }

  if (command.type === "confirm_mastery" && sessionState) {
    const evidenceIds = new Set((sessionState.learnerState?.evidence || []).map((item) => item.evidenceId));
    for (const ref of command.payload?.evidenceRefs || []) {
      if (!evidenceIds.has(ref)) errors.push(issue("unknown_mastery_evidence", `Mastery confirmation references unknown evidence: ${ref}.`, "/payload/evidenceRefs"));
    }
  }

  if (command.type === "insert_micro_stage") {
    const microResult = validateMicroStage(command.payload?.microStage, { roadmap, experimentAdapter });
    errors.push(...microResult.errors);
    warnings.push(...microResult.warnings);
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema, authorized: errors.length === 0 });
}
