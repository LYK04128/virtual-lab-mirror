export const PLANE_MIRROR_MATERIAL_IDS = Object.freeze([
  "plane_mirror",
  "front_object",
  "manual_ab_distance_tool",
  "paper_or_probe_object",
  "material_paper",
  "material_ruler",
  "material_alt_object",
  "material_probe_candle",
  "material_symmetry",
  "material_ray",
]);

export const PLANE_MIRROR_OPERATION_IDS = Object.freeze([
  "observe_image_location",
  "state_prediction",
  "move_real_object",
  "compare_prediction_with_observation",
  "inspect_object_image_sides",
  "use_symmetry_support",
  "manual_measure_object_distance",
  "manual_measure_image_distance",
  "compare_distance_readings",
  "use_probe_or_paper",
  "report_paper_observation",
  "inspect_reflected_ray_path",
  "explain_backward_extension",
  "connect_evidence_to_conclusion",
  "reflect_on_prediction",
  "transfer_to_new_position",
]);

export const PLANE_MIRROR_SCENE_UPDATES = Object.freeze([
  "predictionMode",
  "promptOverlay",
  "showSymmetryLine",
  "showDistance",
  "measurementMode",
  "showRuler",
  "showProbeObject",
  "showRay",
]);

export const FORBIDDEN_TEACHER_STATE_FIELDS = Object.freeze([
  "shouldAdvance",
  "currentStageCompleted",
  "nextStageIndex",
  "currentStageIndex",
  "sessionStatus",
  "experimentCompleted",
  "reportGenerated",
  "experimentReport",
]);

export function resolveExperimentCapabilities(experimentId, adapter = null) {
  const manifest = adapter?.affordanceManifest || adapter?.manifest || adapter || {};
  const materialIds = manifest.materialIds || manifest.materials?.map((item) => item.id || item.materialId).filter(Boolean);
  const operationIds = manifest.operationIds || manifest.operations?.map((item) => item.id || item.operationId).filter(Boolean);
  const sceneUpdates = manifest.sceneUpdates || manifest.allowedSceneUpdates;

  if (experimentId === "plane_mirror") {
    return {
      materialIds: new Set(materialIds?.length ? materialIds : PLANE_MIRROR_MATERIAL_IDS),
      operationIds: new Set(operationIds?.length ? operationIds : PLANE_MIRROR_OPERATION_IDS),
      sceneUpdates: new Set(sceneUpdates?.length ? sceneUpdates : PLANE_MIRROR_SCENE_UPDATES),
    };
  }

  return {
    materialIds: new Set(materialIds || []),
    operationIds: new Set(operationIds || []),
    sceneUpdates: new Set(sceneUpdates || []),
  };
}
