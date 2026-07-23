export const measurementToolContract = {
  id: "manual_ab_distance_tool",
  label: "A/B 双端点手动测距工具",
  studentFacingName: "A/B 距离尺",
  mode: "manual_ab_distance_readout",
  systemRecordsData: false,
  recordingRequired: false,
  studentMustReportReadout: true,
  sceneUpdateKeys: ["showDistance", "measurementMode", "showRuler"],
  observableState: [
    "manualMeasurement.toolVisible",
    "manualMeasurement.mode",
    "manualMeasurement.measuredLength",
    "manualMeasurement.studentMustReportReadout"
  ],
  allowedTutorMoves: [
    "提示学生拖动 A、B 两端对齐要比较的位置",
    "追问学生自己读到的 A-B 距离",
    "要求学生比较两次或两侧读数",
    "引导学生把读数关系转化为证据表达"
  ],
  forbiddenTutorMoves: [
    "要求点击记录当前测量",
    "声称系统会自动保存 measurementRecords",
    "直接把物距和像距作为现成答案告诉学生",
    "把 A/B 距离尺当成可以承接虚像或遮挡虚像的物体"
  ],
  instruction:
    "请拖动 A、B 两端对齐要比较的两个位置，读取工具显示的距离，然后把读数告诉导师。系统不会自动记录数据。"
};
