function textOfStage(stage = {}) {
  return [
    stage.title,
    stage.stageName,
    stage.inquiryTask,
    stage.experimentTask,
    stage.studentAction,
    stage.tutorAction,
    stage.thinkingGoal,
    stage.advanceCondition,
    stage.successCriteria,
    ...(Array.isArray(stage.completionEvidence) ? stage.completionEvidence : []),
    ...(Array.isArray(stage.expectedEvidence) ? stage.expectedEvidence : []),
    ...(Array.isArray(stage.requiredEvidence) ? stage.requiredEvidence : [])
  ].filter(Boolean).join(" ");
}

function slot(id, label, description, matchHints = []) {
  return { id, label, description, matchHints };
}

export function buildCompletionContract(stage = {}, context = {}) {
  const text = textOfStage(stage);
  const isFinalStage = context?.isFinalStage === true;
  const isOpening = /观察|问题|自由|现象|看起来|哪里/.test(text) && !/预测|测量|光路|解释/.test(text);
  const isPrediction = /预测|会.*动|移动.*变化|先.*想/.test(text);
  const isDistance = /测量|距离|物距|像距|等距|A.?B|读数|比较.*距离/.test(text);
  const isSymmetry = /对称|镜面两侧|位置关系/.test(text);
  const isProbe = /白纸|光屏|验证物体|定位|承接|放在/.test(text);
  // 注意：很多早期阶段也会提到“镜后像/像的位置”，不能因此被误判成最终光路机制阶段。
  // 光路机制契约只在明确出现光路/反射/反向延长线/眼睛/为什么等机制词，或最终阶段时启用。
  const isRayOrMechanism = /光路|反射|反向延长线|眼睛|解释机制|入射光|光线/.test(text) || isFinalStage;

  if (isDistance && !isRayOrMechanism) {
    return {
      contractType: "manual_measurement_evidence",
      minimumPolicy: "all_slots_required",
      requiredSlots: [
        slot("student_reported_object_distance", "学生报告物距读数", "学生需要自己读取并说出物体到镜面的距离。", ["物距", "物体到镜面", "读数"]),
        slot("student_reported_image_distance", "学生报告像距读数", "学生需要自己读取并说出镜面到像的距离。", ["像距", "镜面到像", "读数"]),
        slot("distance_comparison_statement", "距离比较结论", "学生需要比较物距和像距是否相等或接近。", ["相等", "一样", "等距", "差不多"])
      ]
    };
  }

  if (isSymmetry && !isRayOrMechanism) {
    return {
      contractType: "spatial_symmetry_evidence",
      minimumPolicy: "all_slots_required",
      requiredSlots: [
        slot("two_sides_of_mirror", "镜面两侧位置", "学生能说明物体和像在镜面两侧。", ["两侧", "一侧", "另一侧"]),
        slot("symmetry_relation", "对称关系", "学生能说明物体和像关于镜面对称。", ["对称", "对应"])
      ]
    };
  }

  if (isProbe && !isRayOrMechanism) {
    return {
      contractType: "probe_position_evidence",
      minimumPolicy: "all_slots_required",
      requiredSlots: [
        slot("probe_or_paper_used", "白纸或验证物体定位", "学生使用白纸或验证物体检查像的位置。", ["白纸", "验证物体", "放在"]),
        slot("position_consistent_with_previous_evidence", "位置与前序证据一致", "学生能把定位结果与对称或等距证据联系起来。", ["一致", "对称", "等距", "物距", "像距"])
      ]
    };
  }

  if (isPrediction) {
    return {
      contractType: "prediction_and_observation",
      minimumPolicy: "any_two_slots",
      requiredSlots: [
        slot("student_prediction", "学生提出预测", "学生能预测物体移动时像如何变化。", ["预测", "会", "可能"]),
        slot("movement_observation", "移动观察", "学生能描述移动物体后像也随之变化。", ["移动", "一起", "跟着"])
      ]
    };
  }

  if (isRayOrMechanism) {
    return {
      contractType: "route_constrained_mechanism_explanation",
      minimumPolicy: "all_slots_required",
      requiredSlots: [
        slot("real_ray_path", "真实光路", "学生能说明光从物体出发，经镜面反射后进入眼睛。", ["光", "镜面", "反射", "眼睛"]),
        slot("visual_inference", "视觉判断机制", "学生能说明人眼会根据进入眼睛的反射光方向或反向延长线判断光源位置。", ["反向延长线", "方向", "看起来来自", "判断来源"]),
        slot("virtual_image_nature", "虚像性质", "学生能说明像看起来在镜后，但镜后没有真实物体。", ["虚像", "镜后", "没有真实", "不是真实物体"]),
        slot("prior_evidence_link", "前序证据联系", "学生能把虚像位置与前面的对称、等距、白纸定位等证据联系起来。", ["对称", "物距", "像距", "白纸", "等距"])
      ]
    };
  }

  if (isOpening) {
    return {
      contractType: "phenomenon_elicitation",
      minimumPolicy: "any_one_slot",
      requiredSlots: [
        slot("image_location_description", "描述像的位置", "学生能描述镜中像看起来在哪里。", ["镜中", "镜后", "位置"]),
        slot("image_not_touchable_question", "意识到看得见但碰不到", "学生意识到镜中像看得见但不能直接触碰。", ["看得见", "碰不到", "摸不到"])
      ]
    };
  }



  return {
    contractType: "generic_route_stage",
    minimumPolicy: "legacy_allowed",
    requiredSlots: []
  };
}
