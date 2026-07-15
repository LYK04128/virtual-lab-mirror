function asArray(value) {
  if (Array.isArray(value)) return value;
  return value == null ? [] : [value];
}

function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeRoadmap(roadmap = []) {
  return Array.isArray(roadmap) ? roadmap : [];
}

function getCurrentStage(roadmap = [], currentStageIndex = 0) {
  if (!roadmap.length) return null;
  const index = Math.max(0, Math.min(safeNumber(currentStageIndex, 0), roadmap.length - 1));
  return roadmap[index] || null;
}

function extractMaterialRegistry(request = {}) {
  const labState = request.labState || {};
  const conceptPackage = request.conceptPackage || {};
  const conceptStrategy = request.conceptStrategy || request.confirmedConceptStrategy || {};
  const routeMeta = request.routeMeta || {};
  const labEnvironmentConfig = request.labEnvironmentConfig || {};

  return asArray(
    labState.materialRegistry ||
    labEnvironmentConfig.materialRegistry ||
    conceptStrategy.materialRegistry ||
    conceptPackage.materialRegistry ||
    conceptPackage.materials ||
    routeMeta.materialRegistry ||
    routeMeta?.conceptStrategy?.materialRegistry ||
    []
  );
}

function extractMeasurementRecords(labState = {}) {
  const records = labState.measurementRecords || {};
  const trials = Array.isArray(records.trials) ? records.trials : [];
  return {
    ...records,
    trials,
    completedTrialCount: trials.filter((trial) => trial && trial.objectDistance != null && trial.imageDistance != null).length,
  };
}

export async function contextBuilderNode(state = {}) {
  const request = state.request || {};
  const roadmap = normalizeRoadmap(request.roadmap || request.inquiryRoadmap || []);
  const currentStageIndex = Math.max(0, Math.min(safeNumber(request.currentStageIndex, 0), Math.max(roadmap.length - 1, 0)));
  const currentStage = getCurrentStage(roadmap, currentStageIndex);
  const labState = request.labState || {};
  const conceptPackage = request.conceptPackage || {};
  const materialRegistry = extractMaterialRegistry(request);
  const measurementRecords = extractMeasurementRecords(labState);
  const sessionId = request.sessionId || request.session?.sessionId || "default";

  return {
    session: {
      sessionId,
      status: request.sessionStatus || "in_progress",
      turn: asArray(request.dialogueHistory).length,
    },
    route: {
      roadmap,
      currentStageIndex,
      currentStage,
      currentStageName: currentStage?.stageName || currentStage?.title || "",
      isFinalStage: roadmap.length > 0 ? currentStageIndex >= roadmap.length - 1 : false,
      stageCount: roadmap.length,
    },
    lab: {
      labState,
      activeMaterials: asArray(labState.activeMaterials || request.activeMaterials),
      activeMaterialIds: asArray(labState.activeMaterialIds || request.activeMaterialIds),
      measurementRecords,
      sceneFlags: {
        showDistance: Boolean(labState.showDistance),
        measurementMode: Boolean(labState.measurementMode),
        showRuler: Boolean(labState.showRuler),
        showSymmetryLine: Boolean(labState.showSymmetryLine),
        showProbeObject: Boolean(labState.showProbeObject),
        showRay: Boolean(labState.showRay),
      },
    },
    concept: {
      conceptPackage,
      conceptStrategy: request.conceptStrategy || request.confirmedConceptStrategy || null,
      materialRegistry,
    },
    learner: {
      studentMessage: request.studentMessage || request.message || "",
      dialogueHistory: asArray(request.dialogueHistory),
    },
    controller: {
      source: "contextBuilderNode",
      currentStageIndex,
      canUseLegacyTutor: true,
    },
    trace: {
      contextBuilderNode: {
        status: "ok",
        sessionId,
        currentStageIndex,
        currentStageName: currentStage?.stageName || currentStage?.title || "",
        stageCount: roadmap.length,
        hasConceptPackage: Boolean(conceptPackage && Object.keys(conceptPackage).length),
        materialRegistryCount: materialRegistry.length,
        completedMeasurementTrials: measurementRecords.completedTrialCount,
        timestamp: new Date().toISOString(),
      },
    },
  };
}
