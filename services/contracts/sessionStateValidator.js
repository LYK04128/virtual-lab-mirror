import { validateContract } from "./contractValidator.js";
import { issue, validationResult } from "./result.js";
import { resolveExperimentCapabilities } from "./vocabulary.js";

export function validateSessionState(input, options = {}) {
  const sessionState = input?.sessionState || input;
  const roadmap = input?.sessionState ? input.roadmap : options.roadmap;
  const experimentAdapter = input?.sessionState ? input.experimentAdapter : options.experimentAdapter;
  const knownTeacherCommandIds = input?.sessionState ? input.knownTeacherCommandIds : options.knownTeacherCommandIds;
  const schemaResult = validateContract("session-state", sessionState);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!sessionState || typeof sessionState !== "object") return validationResult(errors, warnings);

  const routeState = sessionState.routeState || {};
  const learnerState = sessionState.learnerState || {};
  const tutorProgress = sessionState.tutorState?.stageProgress || {};
  const reportState = sessionState.reportState || {};

  if (roadmap) {
    const stages = roadmap.stages || [];
    const stageIds = new Set(stages.map((stage) => stage.stageId));
    if (routeState.activeRouteId !== roadmap.routeId) errors.push(issue("route_id_mismatch", "Session activeRouteId does not match the supplied roadmap.", "/routeState/activeRouteId"));
    if (routeState.activeVersion !== roadmap.version) errors.push(issue("route_version_mismatch", "Session activeVersion does not match the supplied roadmap.", "/routeState/activeVersion"));
    if (!stageIds.has(routeState.currentStageId)) errors.push(issue("unknown_current_stage", `Unknown current stage: ${routeState.currentStageId}.`, "/routeState/currentStageId"));
    const indexedStage = stages[routeState.currentStageIndex];
    if (!indexedStage || indexedStage.stageId !== routeState.currentStageId) errors.push(issue("stage_index_mismatch", "currentStageIndex and currentStageId do not identify the same stage.", "/routeState/currentStageIndex"));
    for (const id of routeState.completedStageIds || []) {
      if (!stageIds.has(id)) errors.push(issue("unknown_completed_stage", `Unknown completed stage: ${id}.`, "/routeState/completedStageIds"));
      if (id === routeState.currentStageId) warnings.push(issue("current_stage_already_completed", "Current stage also appears in completedStageIds.", "/routeState/completedStageIds"));
    }
    if (routeState.activeMicroStageId && !stageIds.has(routeState.activeMicroStageId)) errors.push(issue("unknown_active_micro_stage", `Unknown active micro-stage: ${routeState.activeMicroStageId}.`, "/routeState/activeMicroStageId"));

    const validEvidenceStageIds = stageIds;
    for (const [index, evidence] of (learnerState.evidence || []).entries()) {
      if (!validEvidenceStageIds.has(evidence.stageId)) errors.push(issue("evidence_unknown_stage", `Evidence references an unknown stage: ${evidence.stageId}.`, `/learnerState/evidence/${index}/stageId`));
    }
    for (const [index, operation] of (learnerState.operations || []).entries()) {
      if (!stageIds.has(operation.stageId)) errors.push(issue("operation_unknown_stage", `Operation references an unknown stage: ${operation.stageId}.`, `/learnerState/operations/${index}/stageId`));
    }
  }

  const evidenceIds = new Set((learnerState.evidence || []).map((item) => item.evidenceId));
  const operationEventIds = new Set((learnerState.operations || []).map((item) => item.operationEventId));
  const claimIds = new Set((learnerState.claims || []).map((item) => item.claimId));
  for (const [index, claim] of (learnerState.claims || []).entries()) {
    for (const ref of claim.evidenceRefs || []) {
      if (!evidenceIds.has(ref)) errors.push(issue("claim_unknown_evidence", `Claim references unknown evidence: ${ref}.`, `/learnerState/claims/${index}/evidenceRefs`));
    }
    if (claim.correctedByClaimId && !claimIds.has(claim.correctedByClaimId)) errors.push(issue("claim_unknown_correction", `Claim references unknown correcting claim: ${claim.correctedByClaimId}.`, `/learnerState/claims/${index}/correctedByClaimId`));
  }
  for (const [index, evidence] of (learnerState.evidence || []).entries()) {
    if (evidence.operationRef && !operationEventIds.has(evidence.operationRef)) errors.push(issue("evidence_unknown_operation", `Evidence references unknown operation event: ${evidence.operationRef}.`, `/learnerState/evidence/${index}/operationRef`));
  }
  for (const [index, confusion] of (learnerState.confusions || []).entries()) {
    for (const ref of confusion.resolutionEvidenceRefs || []) {
      if (!evidenceIds.has(ref)) errors.push(issue("confusion_unknown_evidence", `Resolved confusion references unknown evidence: ${ref}.`, `/learnerState/confusions/${index}/resolutionEvidenceRefs`));
    }
  }

  const capabilities = resolveExperimentCapabilities(sessionState.experimentId, experimentAdapter);
  for (const [index, material] of (sessionState.sceneState?.materials || []).entries()) {
    if (capabilities.materialIds.size && !capabilities.materialIds.has(material.materialId)) errors.push(issue("unsupported_material", `Unsupported active material: ${material.materialId}.`, `/sceneState/materials/${index}/materialId`));
  }
  for (const [index, sceneUpdate] of (sessionState.sceneState?.activeSceneUpdates || []).entries()) {
    if (capabilities.sceneUpdates.size && !capabilities.sceneUpdates.has(sceneUpdate)) errors.push(issue("unsupported_scene_update", `Unsupported active scene update: ${sceneUpdate}.`, `/sceneState/activeSceneUpdates/${index}`));
  }
  for (const [index, operation] of (learnerState.operations || []).entries()) {
    if (capabilities.operationIds.size && !capabilities.operationIds.has(operation.operationId)) errors.push(issue("unsupported_operation", `Unsupported operation: ${operation.operationId}.`, `/learnerState/operations/${index}/operationId`));
  }

  if (sessionState.status === "completed") {
    if (reportState.status !== "ready" || !reportState.reportId) errors.push(issue("completed_without_report", "A completed session must have a ready report.", "/reportState"));
    if ((sessionState.teacherControlState?.pendingCommandIds || []).length) errors.push(issue("pending_commands_after_completion", "A completed session cannot retain pending teacher commands.", "/teacherControlState/pendingCommandIds"));
  }
  if (reportState.status === "ready" && (!reportState.reportId || !reportState.generatedAt)) errors.push(issue("ready_report_incomplete", "A ready report must include reportId and generatedAt.", "/reportState"));

  if (tutorProgress.shouldAdvance === true && tutorProgress.currentStageCompleted !== true) errors.push(issue("advance_without_completion", "shouldAdvance=true requires currentStageCompleted=true.", "/tutorState/stageProgress"));
  if (tutorProgress.nextStageIndex !== null && tutorProgress.nextStageIndex !== undefined) {
    if (tutorProgress.nextStageIndex <= routeState.currentStageIndex) errors.push(issue("non_forward_next_stage", "nextStageIndex must move forward.", "/tutorState/stageProgress/nextStageIndex"));
    if (roadmap && tutorProgress.nextStageIndex >= roadmap.stages.length) errors.push(issue("next_stage_out_of_range", "nextStageIndex is outside the active roadmap.", "/tutorState/stageProgress/nextStageIndex"));
  }
  if (tutorProgress.committed === true && tutorProgress.shouldAdvance !== true && sessionState.status !== "completed") warnings.push(issue("committed_without_advance", "Stage progress is committed although shouldAdvance is false.", "/tutorState/stageProgress"));

  const pendingIds = sessionState.teacherControlState?.pendingCommandIds || [];
  if (new Set(pendingIds).size !== pendingIds.length) errors.push(issue("duplicate_pending_command", "pendingCommandIds must be unique.", "/teacherControlState/pendingCommandIds"));
  if (knownTeacherCommandIds) {
    const known = new Set(knownTeacherCommandIds);
    for (const id of pendingIds) {
      if (!known.has(id)) errors.push(issue("unknown_pending_command", `Unknown pending teacher command: ${id}.`, "/teacherControlState/pendingCommandIds"));
    }
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema });
}
