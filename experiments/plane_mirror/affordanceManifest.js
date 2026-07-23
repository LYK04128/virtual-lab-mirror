import { measurementToolContract } from "./measurementToolContract.js";

export const affordanceManifest = {
  experimentType: "plane_mirror",
  supportedSceneUpdates: [
    "predictionMode",
    "promptOverlay",
    "showSymmetryLine",
    "showDistance",
    "measurementMode",
    "showRuler",
    "showProbeObject",
    "showRay"
  ],
  materialContracts: [
    {
      id: measurementToolContract.id,
      label: measurementToolContract.label,
      sceneUpdateKeys: measurementToolContract.sceneUpdateKeys,
      observableState: measurementToolContract.observableState,
      systemRecordsData: false,
      studentMustReportReadout: true
    }
  ],
  unsupportedActions: [
    "移动观察者位置",
    "旋转平面镜",
    "测量入射角和反射角",
    "用光屏承接平面镜虚像",
    "让系统自动记录物距像距数据"
  ]
};
