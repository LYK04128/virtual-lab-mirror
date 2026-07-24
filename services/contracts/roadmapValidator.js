import { validateContract } from "./contractValidator.js";
import { issue, validationResult } from "./result.js";
import { resolveExperimentCapabilities } from "./vocabulary.js";

function stageMap(roadmap) {
  return new Map((roadmap?.stages || []).map((stage) => [stage.stageId, stage]));
}

function evidenceIds(stage) {
  return new Set((stage?.expectedEvidence || []).map((item) => item.evidenceId));
}

function detectCycle(stageIds, edges) {
  const adjacency = new Map(stageIds.map((id) => [id, []]));
  for (const edge of edges) {
    if (adjacency.has(edge.fromStageId)) adjacency.get(edge.fromStageId).push(edge.toStageId);
  }
  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  function visit(id) {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      return [...stack.slice(start), id];
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const next of adjacency.get(id) || []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const id of stageIds) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

function reachableFrom(start, edges) {
  const adjacency = new Map();
  for (const edge of edges) {
    if (!adjacency.has(edge.fromStageId)) adjacency.set(edge.fromStageId, []);
    adjacency.get(edge.fromStageId).push(edge.toStageId);
  }
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(adjacency.get(id) || []));
  }
  return seen;
}

export function validateRoadmap(input, options = {}) {
  const roadmap = input?.roadmap || input;
  const conceptPackage = input?.roadmap ? input.conceptPackage : options.conceptPackage;
  const experimentAdapter = input?.roadmap ? input.experimentAdapter : options.experimentAdapter;
  const schemaResult = validateContract("roadmap", roadmap);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!roadmap || typeof roadmap !== "object") return validationResult(errors, warnings);

  const stages = Array.isArray(roadmap.stages) ? roadmap.stages : [];
  const edges = Array.isArray(roadmap.edges) ? roadmap.edges : [];
  const ids = stages.map((stage) => stage.stageId).filter(Boolean);
  const idSet = new Set(ids);
  const map = stageMap(roadmap);

  if (idSet.size !== ids.length) errors.push(issue("duplicate_stage_id", "Stage IDs must be unique.", "/stages"));

  const orders = stages.map((stage) => stage.order).filter(Number.isInteger);
  if (new Set(orders).size !== orders.length) errors.push(issue("duplicate_stage_order", "Stage order values must be unique.", "/stages"));
  const sortedOrders = [...orders].sort((a, b) => a - b);
  if (sortedOrders.some((order, index) => order !== index)) {
    warnings.push(issue("non_contiguous_stage_order", "Stage order should be contiguous and start at zero.", "/stages"));
  }

  if (roadmap.finalStageId && !idSet.has(roadmap.finalStageId)) {
    errors.push(issue("missing_final_stage", "finalStageId must refer to an existing stage.", "/finalStageId"));
  }

  const edgeIds = edges.map((edge) => edge.edgeId).filter(Boolean);
  if (new Set(edgeIds).size !== edgeIds.length) errors.push(issue("duplicate_edge_id", "Edge IDs must be unique.", "/edges"));

  edges.forEach((edge, index) => {
    const path = `/edges/${index}`;
    if (!idSet.has(edge.fromStageId)) errors.push(issue("unknown_edge_source", `Unknown edge source stage: ${edge.fromStageId}.`, `${path}/fromStageId`));
    if (!idSet.has(edge.toStageId)) errors.push(issue("unknown_edge_target", `Unknown edge target stage: ${edge.toStageId}.`, `${path}/toStageId`));
    if (edge.fromStageId === edge.toStageId) errors.push(issue("self_loop", "A stage cannot point to itself.", path));
    const sourceEvidence = evidenceIds(map.get(edge.fromStageId));
    for (const evidenceId of edge.requiredOutputIds || []) {
      if (!sourceEvidence.has(evidenceId)) {
        errors.push(issue("unknown_required_output", `Edge requires evidence not produced by source stage: ${evidenceId}.`, `${path}/requiredOutputIds`));
      }
    }
  });

  const cycle = detectCycle(ids, edges);
  if (cycle) errors.push(issue("route_cycle", `Roadmap contains a cycle: ${cycle.join(" -> ")}.`, "/edges"));

  if (stages.length) {
    const first = [...stages].sort((a, b) => a.order - b.order)[0]?.stageId;
    const reachable = reachableFrom(first, edges);
    for (const id of ids) {
      if (!reachable.has(id)) errors.push(issue("unreachable_stage", `Stage is not reachable from the first stage: ${id}.`, "/stages"));
    }
    if (roadmap.finalStageId && !reachable.has(roadmap.finalStageId)) {
      errors.push(issue("unreachable_final_stage", "Final stage is not reachable from the first stage.", "/finalStageId"));
    }
  }

  const capabilities = resolveExperimentCapabilities(roadmap.experimentId, experimentAdapter);
  stages.forEach((stage, stageIndex) => {
    const basePath = `/stages/${stageIndex}`;
    for (const materialId of stage.requiredMaterialIds || []) {
      if (capabilities.materialIds.size && !capabilities.materialIds.has(materialId)) errors.push(issue("unsupported_material", `Unsupported material: ${materialId}.`, `${basePath}/requiredMaterialIds`));
    }
    const operationIds = [
      ...(stage.studentTask?.requiredOperationIds || []),
      ...(stage.studentTask?.optionalOperationIds || []),
      ...(stage.completionCondition?.requiredOperationIds || []),
      ...(stage.expectedEvidence || []).flatMap((item) => item.sourceOperationIds || []),
    ];
    for (const operationId of operationIds) {
      if (capabilities.operationIds.size && !capabilities.operationIds.has(operationId)) errors.push(issue("unsupported_operation", `Unsupported operation: ${operationId}.`, basePath));
    }
    for (const sceneUpdate of stage.allowedSceneUpdates || []) {
      if (capabilities.sceneUpdates.size && !capabilities.sceneUpdates.has(sceneUpdate)) errors.push(issue("unsupported_scene_update", `Unsupported scene update: ${sceneUpdate}.`, `${basePath}/allowedSceneUpdates`));
    }

    const expectedIds = evidenceIds(stage);
    for (const requiredEvidenceId of stage.completionCondition?.requiredEvidenceIds || []) {
      if (!expectedIds.has(requiredEvidenceId)) errors.push(issue("missing_expected_evidence", `Completion condition references unknown evidence: ${requiredEvidenceId}.`, `${basePath}/completionCondition/requiredEvidenceIds`));
    }
    const taskOps = new Set([...(stage.studentTask?.requiredOperationIds || []), ...(stage.studentTask?.optionalOperationIds || [])]);
    for (const requiredOperationId of stage.completionCondition?.requiredOperationIds || []) {
      if (!taskOps.has(requiredOperationId)) warnings.push(issue("completion_operation_not_in_task", `Completion operation is not declared in the student task: ${requiredOperationId}.`, `${basePath}/completionCondition/requiredOperationIds`));
    }
  });

  if (conceptPackage) {
    const conceptIds = new Set((conceptPackage.concepts || []).map((concept) => concept.conceptId));
    for (const conceptId of roadmap.requiredConceptIds || []) {
      if (!conceptIds.has(conceptId)) errors.push(issue("unknown_required_concept", `Roadmap references an unknown required concept: ${conceptId}.`, "/requiredConceptIds"));
    }
    stages.forEach((stage, index) => {
      for (const conceptId of stage.targetConceptIds || []) {
        if (!conceptIds.has(conceptId)) errors.push(issue("unknown_stage_concept", `Stage references an unknown concept: ${conceptId}.`, `/stages/${index}/targetConceptIds`));
      }
    });
  }

  const coveredConcepts = new Set(stages.flatMap((stage) => stage.targetConceptIds || []));
  for (const conceptId of roadmap.requiredConceptIds || []) {
    if (!coveredConcepts.has(conceptId)) errors.push(issue("uncovered_required_concept", `Required concept is not covered by any stage: ${conceptId}.`, "/requiredConceptIds"));
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema });
}
