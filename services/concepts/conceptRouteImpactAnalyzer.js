function unique(values) {
  return [...new Set(values || [])];
}

export function analyzeConceptRouteImpact({ beforePackage, afterPackage, diff, roadmap } = {}) {
  const changedConceptIds = new Set(diff?.changedConceptIds || []);
  const beforeById = new Map((beforePackage?.concepts || []).map((concept) => [concept.conceptId, concept]));
  const afterById = new Map((afterPackage?.concepts || []).map((concept) => [concept.conceptId, concept]));
  const affectedStages = [];
  const affectedMaterials = new Set();
  const affectedOperations = new Set();

  for (const conceptId of changedConceptIds) {
    const before = beforeById.get(conceptId);
    const after = afterById.get(conceptId);
    for (const materialId of [...(before?.relatedMaterialIds || []), ...(after?.relatedMaterialIds || [])]) affectedMaterials.add(materialId);
    for (const operationId of [...(before?.relatedOperationIds || []), ...(after?.relatedOperationIds || [])]) affectedOperations.add(operationId);
  }

  for (const stage of roadmap?.stages || []) {
    const conceptIds = (stage.targetConceptIds || []).filter((id) => changedConceptIds.has(id));
    if (!conceptIds.length) continue;
    const reasons = [`阶段引用了已修改概念：${conceptIds.join("、")}`];
    const stageMaterials = new Set(stage.requiredMaterialIds || []);
    const stageOperations = new Set([
      ...(stage.studentTask?.requiredOperationIds || []),
      ...(stage.studentTask?.optionalOperationIds || []),
      ...(stage.completionCondition?.requiredOperationIds || [])
    ]);
    const materialOverlap = [...affectedMaterials].filter((id) => stageMaterials.has(id));
    const operationOverlap = [...affectedOperations].filter((id) => stageOperations.has(id));
    if (materialOverlap.length) reasons.push(`相关器材发生关联变化：${materialOverlap.join("、")}`);
    if (operationOverlap.length) reasons.push(`相关操作发生关联变化：${operationOverlap.join("、")}`);
    affectedStages.push({
      stageId: stage.stageId,
      title: stage.title || stage.stageId,
      conceptIds,
      reasons,
      severity: "review_required"
    });
  }

  const removedRequired = (beforePackage?.requiredConceptIds || []).filter(
    (id) => !(afterPackage?.requiredConceptIds || []).includes(id)
  );
  const roadmapRequiredHits = (roadmap?.requiredConceptIds || []).filter((id) => changedConceptIds.has(id));
  const activeSessionPolicy = {
    autoApplyToRunningSessions: false,
    reason: "概念版本发布不会静默改变已经开始的实验会话；会话继续使用启动时锁定版本。"
  };

  return {
    affected: Boolean(affectedStages.length || changedConceptIds.size),
    affectedConceptIds: unique([...changedConceptIds]),
    affectedStageIds: affectedStages.map((item) => item.stageId),
    affectedStages,
    affectedMaterialIds: unique([...affectedMaterials]),
    affectedOperationIds: unique([...affectedOperations]),
    removedRequiredConceptIds: removedRequired,
    roadmapRequiredConceptIdsChanged: roadmapRequiredHits,
    requiresRoadmapReview: Boolean(affectedStages.length || removedRequired.length || roadmapRequiredHits.length),
    activeSessionPolicy,
    summary: affectedStages.length
      ? `共有 ${affectedStages.length} 个路线阶段引用了发生变化的核心概念，需要教师确认是否创建新路线版本。`
      : "当前路线没有直接引用发生变化的核心概念；正在运行的会话仍不会自动切换版本。"
  };
}
