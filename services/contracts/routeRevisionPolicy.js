import { validateContract } from "./contractValidator.js";
import { validateRoadmap } from "./roadmapValidator.js";
import { cloneJson, issue, validationResult } from "./result.js";

function stageIndexById(roadmap, id) {
  return (roadmap.stages || []).findIndex((stage) => stage.stageId === id);
}

function futureStageIds(roadmap, currentStageId) {
  const index = stageIndexById(roadmap, currentStageId);
  return new Set((roadmap.stages || []).slice(index + 1).map((stage) => stage.stageId));
}

function edgeId(from, to) {
  return `edge_${from}_${to}`.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 127);
}

function normalizeOrder(roadmap) {
  roadmap.stages.forEach((stage, index) => { stage.order = index; });
}

function spliceStageIntoRoute(roadmap, operation) {
  const afterIndex = stageIndexById(roadmap, operation.afterStageId);
  const inserted = cloneJson(operation.stage);
  roadmap.stages.splice(afterIndex + 1, 0, inserted);
  normalizeOrder(roadmap);

  const nextStage = roadmap.stages[afterIndex + 2];
  const existing = nextStage
    ? roadmap.edges.find((edge) => edge.fromStageId === operation.afterStageId && edge.toStageId === nextStage.stageId)
    : null;
  if (existing) {
    existing.toStageId = inserted.stageId;
    existing.reason = `${existing.reason || ""}（先进入教师插入的临时阶段）`.trim();
    const requiredOutputIds = (inserted.expectedEvidence || []).filter((item) => item.required !== false).map((item) => item.evidenceId);
    roadmap.edges.push({
      edgeId: edgeId(inserted.stageId, nextStage.stageId),
      fromStageId: inserted.stageId,
      toStageId: nextStage.stageId,
      relation: "sequential",
      reason: "临时阶段完成后返回原教学路线",
      requiredOutputIds,
    });
  } else {
    roadmap.edges.push({
      edgeId: edgeId(operation.afterStageId, inserted.stageId),
      fromStageId: operation.afterStageId,
      toStageId: inserted.stageId,
      relation: "sequential",
      reason: operation.reason,
      requiredOutputIds: [],
    });
    if (nextStage) {
      roadmap.edges.push({
        edgeId: edgeId(inserted.stageId, nextStage.stageId),
        fromStageId: inserted.stageId,
        toStageId: nextStage.stageId,
        relation: "sequential",
        reason: "临时阶段完成后返回原教学路线",
        requiredOutputIds: (inserted.expectedEvidence || []).filter((item) => item.required !== false).map((item) => item.evidenceId),
      });
    }
  }
}

export function validateRouteRevision(input, options = {}) {
  const revision = input?.revision || input;
  const roadmap = input?.revision ? input.roadmap : options.roadmap;
  const experimentAdapter = input?.revision ? input.experimentAdapter : options.experimentAdapter;
  const schemaResult = validateContract("route-revision", revision);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!revision || typeof revision !== "object") return validationResult(errors, warnings);
  if (!roadmap) {
    warnings.push(issue("missing_base_roadmap", "Semantic validation is limited because no base roadmap was supplied.", ""));
    return validationResult(errors, warnings, { schema: schemaResult.schema });
  }

  if (revision.routeId !== roadmap.routeId) errors.push(issue("route_mismatch", "Revision targets a different roadmap.", "/routeId"));
  if (revision.baseVersion !== roadmap.version) errors.push(issue("stale_base_version", `baseVersion ${revision.baseVersion} does not match active route version ${roadmap.version}.`, "/baseVersion"));
  if (!(revision.proposedVersion > revision.baseVersion)) errors.push(issue("invalid_proposed_version", "proposedVersion must be greater than baseVersion.", "/proposedVersion"));
  if (revision.status === "published" && revision.publishedVersion !== revision.proposedVersion) errors.push(issue("published_version_mismatch", "publishedVersion must equal proposedVersion.", "/publishedVersion"));
  if (revision.protectionSnapshot?.activeRouteVersion !== roadmap.version) errors.push(issue("protection_snapshot_version_mismatch", "Protection snapshot does not match the active route version.", "/protectionSnapshot/activeRouteVersion"));

  const currentStageId = revision.protectionSnapshot?.currentStageId;
  const currentIndex = stageIndexById(roadmap, currentStageId);
  if (currentIndex < 0) errors.push(issue("unknown_current_stage", `Unknown current stage: ${currentStageId}.`, "/protectionSnapshot/currentStageId"));
  const completed = new Set(revision.protectionSnapshot?.completedStageIds || []);
  const future = futureStageIds(roadmap, currentStageId);
  const stageIds = new Set((roadmap.stages || []).map((stage) => stage.stageId));
  const edgeIds = new Set((roadmap.edges || []).map((edge) => edge.edgeId));

  revision.operations?.forEach((operation, index) => {
    const path = `/operations/${index}`;
    if (operation.operation === "add_stage") {
      if (!stageIds.has(operation.afterStageId)) errors.push(issue("unknown_after_stage", `Unknown insertion stage: ${operation.afterStageId}.`, `${path}/afterStageId`));
      const afterIndex = stageIndexById(roadmap, operation.afterStageId);
      if (afterIndex < currentIndex) errors.push(issue("insert_before_current", "A new stage cannot be inserted before the current stage.", `${path}/afterStageId`));
      if (stageIds.has(operation.stage?.stageId)) errors.push(issue("duplicate_stage_id", `Stage ID already exists: ${operation.stage?.stageId}.`, `${path}/stage/stageId`));
    }
    if (["update_stage", "remove_stage", "set_final_stage"].includes(operation.operation)) {
      if (!stageIds.has(operation.targetStageId)) errors.push(issue("unknown_target_stage", `Unknown target stage: ${operation.targetStageId}.`, `${path}/targetStageId`));
      if (completed.has(operation.targetStageId)) errors.push(issue("completed_stage_protected", `Completed stage is protected: ${operation.targetStageId}.`, `${path}/targetStageId`));
      if (operation.targetStageId === currentStageId) errors.push(issue("current_stage_protected", "The current stage cannot be updated, removed, or replaced by a route revision.", `${path}/targetStageId`));
      if (operation.targetStageId && !future.has(operation.targetStageId)) errors.push(issue("not_future_stage", "Route revisions may only modify future stages.", `${path}/targetStageId`));
    }
    if (operation.operation === "reorder_future_stages") {
      const supplied = new Set(operation.orderedStageIds || []);
      if (supplied.size !== future.size || [...future].some((id) => !supplied.has(id))) errors.push(issue("future_stage_set_mismatch", "Reordering must contain every future stage exactly once.", `${path}/orderedStageIds`));
    }
    if (operation.operation === "add_edge" && operation.edge) {
      if (edgeIds.has(operation.edge.edgeId)) errors.push(issue("duplicate_edge_id", `Edge ID already exists: ${operation.edge.edgeId}.`, `${path}/edge/edgeId`));
      if (!stageIds.has(operation.edge.fromStageId) || !stageIds.has(operation.edge.toStageId)) errors.push(issue("edge_unknown_stage", "Added edge must reference existing or newly added stages.", `${path}/edge`));
    }
    if (operation.operation === "remove_edge" && !edgeIds.has(operation.edgeId)) errors.push(issue("unknown_edge_id", `Unknown edge: ${operation.edgeId}.`, `${path}/edgeId`));
  });

  if (errors.length === 0) {
    try {
      const candidate = applyRouteRevision(roadmap, revision, { skipValidation: true });
      const candidateResult = validateRoadmap(candidate, { experimentAdapter });
      errors.push(...candidateResult.errors);
      warnings.push(...candidateResult.warnings);
    } catch (error) {
      errors.push(issue("revision_application_failed", error.message, "/operations"));
    }
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema });
}

export function applyRouteRevision(roadmap, revision, { skipValidation = false, experimentAdapter = null } = {}) {
  if (!skipValidation) {
    const result = validateRouteRevision({ revision, roadmap, experimentAdapter });
    if (!result.valid) {
      const error = new Error(`Route revision rejected: ${result.errors.map((item) => item.message).join("; ")}`);
      error.validation = result;
      throw error;
    }
  }

  const next = cloneJson(roadmap);
  for (const operation of revision.operations || []) {
    switch (operation.operation) {
      case "add_stage":
        spliceStageIntoRoute(next, operation);
        break;
      case "update_stage": {
        const index = stageIndexById(next, operation.targetStageId);
        next.stages[index] = { ...next.stages[index], ...cloneJson(operation.changes), stageId: next.stages[index].stageId };
        break;
      }
      case "remove_stage":
        next.stages = next.stages.filter((stage) => stage.stageId !== operation.targetStageId);
        next.edges = next.edges.filter((edge) => edge.fromStageId !== operation.targetStageId && edge.toStageId !== operation.targetStageId);
        normalizeOrder(next);
        break;
      case "reorder_future_stages": {
        const currentIndex = stageIndexById(next, revision.protectionSnapshot.currentStageId);
        const prefix = next.stages.slice(0, currentIndex + 1);
        const map = new Map(next.stages.map((stage) => [stage.stageId, stage]));
        next.stages = [...prefix, ...operation.orderedStageIds.map((id) => map.get(id))];
        normalizeOrder(next);
        break;
      }
      case "add_edge":
        next.edges.push(cloneJson(operation.edge));
        break;
      case "remove_edge":
        next.edges = next.edges.filter((edge) => edge.edgeId !== operation.edgeId);
        break;
      case "set_final_stage":
        next.finalStageId = operation.targetStageId;
        break;
      default:
        throw new Error(`Unsupported route revision operation: ${operation.operation}`);
    }
  }

  next.parentVersion = roadmap.version;
  next.version = revision.proposedVersion;
  next.status = revision.status === "published" ? "published" : "draft";
  next.createdBy = cloneJson(revision.createdBy);
  next.createdAt = revision.createdAt;
  if (revision.validatedAt) next.validatedAt = revision.validatedAt;
  if (revision.publishedAt) next.publishedAt = revision.publishedAt;
  next.metadata = { ...(next.metadata || {}), sourceRevisionId: revision.revisionId };
  return next;
}
