function text(value) {
  if (Array.isArray(value)) return value.map(text).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(text).join(" ");
  return String(value || "");
}

function gatherSourceText({ state = {}, body = {}, includeTutorReply = false } = {}) {
  const learner = state.learner || {};
  const lab = state.lab || {};
  const recentHistory = learner.dialogueHistory || state.request?.dialogueHistory || [];
  const memory = body.learnerMemory || body.debug?.learnerMemory || body.debug?.tutorState?.learner?.memory || state.learner?.memory || {};
  const report = body.experimentReport || body.report || body.reportState?.report || {};
  const pieces = [
    state.request?.studentMessage,
    state.request?.message,
    learner.studentMessage,
    text(memory.completedExperimentBehaviours),
    text(memory.observedEvidence),
    text(memory.conceptRelevantStatements),
    text(memory.studentIdeas),
    text(report.observedEvidence),
    text(report.studentConclusions),
    text(lab.labState?.manualMeasurement),
    text(lab.labState?.manualMeasurementTool),
    text(lab.labState?.ruler),
    text(lab.labState?.distanceReadout),
    includeTutorReply ? body.reply : ""
  ];
  for (const item of recentHistory.slice(-8)) {
    if (item?.role === "student") pieces.push(item.content || item.message || "");
  }
  return pieces.filter(Boolean).join(" ");
}

function hasNumberNearDistance(source) {
  return /\d+(?:\.\d+)?\s*(?:px|厘米|cm|毫米|mm|米|m)?/.test(source);
}

function slotSatisfied(slotId = "", source = "") {
  const s = String(source || "");
  switch (slotId) {
    case "student_reported_object_distance":
      return /物距|物体到镜面|物体.*镜面|object/i.test(s) && hasNumberNearDistance(s);
    case "student_reported_image_distance":
      return /像距|镜面到像|像.*镜面|image/i.test(s) && hasNumberNearDistance(s);
    case "distance_comparison_statement":
      return /相等|一样|相同|等距|相近|差不多|相差不大|都是\s*\d+|同样/.test(s);
    case "real_ray_path":
      return /光|光线|蜡烛|物体/.test(s) && /镜面|平面镜|镜子/.test(s) && /反射|射到|进入眼睛|眼中|看到/.test(s);
    case "visual_inference":
      return /反向延长线|延长线|沿.*方向|看起来.*来自|觉得.*来自|好像.*来自|判断.*来源|视觉.*判断|眼睛.*方向/.test(s);
    case "virtual_image_nature":
      return /虚像|镜后.*没有|镜后.*不存在|不是真实|没有真实物体|不是.*真实.*蜡烛|看得见.*碰不到/.test(s);
    case "prior_evidence_link":
      return /对称|物距|像距|等距|白纸|验证物体|位置一致|前面.*证据|读数/.test(s);
    case "two_sides_of_mirror":
      return /两侧|一侧.*另一侧|镜面.*左右|镜前.*镜后|物.*像/.test(s);
    case "symmetry_relation":
      return /对称|对应|镜面对称/.test(s);
    case "probe_or_paper_used":
      return /白纸|光屏|验证物体|放在|定位/.test(s);
    case "position_consistent_with_previous_evidence":
      return /一致|对应|对称|等距|物距|像距/.test(s);
    case "student_prediction":
      return /预测|我觉得|我认为|应该|可能|会/.test(s);
    case "movement_observation":
      return /移动|拖动|靠近|远离|一起|跟着|同步/.test(s);
    case "image_location_description":
      return /镜中|镜后|像.*位置|看起来.*在|里面/.test(s);
    case "image_not_touchable_question":
      return /看得见|碰不到|摸不到|不真实|虚/.test(s);
    default:
      return false;
  }
}

function policySatisfied(policy = "", satisfiedCount = 0, total = 0) {
  if (!total) return true;
  if (policy === "legacy_allowed") return true;
  if (policy === "any_one_slot") return satisfiedCount >= 1;
  if (policy === "any_two_slots") return satisfiedCount >= Math.min(2, total);
  return satisfiedCount >= total;
}

export function assessCompletionContract({ contract = {}, state = {}, body = {}, includeTutorReply = false } = {}) {
  const slots = Array.isArray(contract.requiredSlots) ? contract.requiredSlots : [];
  const source = gatherSourceText({ state, body, includeTutorReply });
  const slotResults = slots.map((slot) => {
    const id = typeof slot === "string" ? slot : slot.id;
    return {
      id,
      label: typeof slot === "string" ? slot : slot.label,
      satisfied: slotSatisfied(id, source)
    };
  });
  const satisfiedCount = slotResults.filter((slot) => slot.satisfied).length;
  const complete = policySatisfied(contract.minimumPolicy || "all_slots_required", satisfiedCount, slotResults.length);
  return {
    complete,
    sourceTextLength: source.length,
    satisfiedSlots: slotResults.filter((slot) => slot.satisfied).map((slot) => slot.id),
    missingSlots: slotResults.filter((slot) => !slot.satisfied).map((slot) => slot.id),
    slotResults
  };
}

// Deprecated: completion contracts are internal diagnostics/model guidance only.
// This function is kept for backward compatibility, but it must never expose
// missing slot names or route-contract language to students.
export function replyForMissingSlot(_missingSlots = [], currentStageRuntime = null) {
  const stageText = [
    currentStageRuntime?.title,
    currentStageRuntime?.taskGoal,
    currentStageRuntime?.transitionCondition
  ].filter(Boolean).join(" ");
  if (/预测|移动|拖动|像.*动/.test(stageText)) {
    return "你已经说出了自己的想法。接下来请实际拖动蜡烛观察镜中的像，再把看到的变化告诉我。";
  }
  if (/测量|距离|读数|A.?B/.test(stageText)) {
    return "接下来请用 A/B 距离尺读取需要比较的距离，并把读数告诉我。";
  }
  if (/白纸|验证物体|参照/.test(stageText)) {
    return "接下来请移动白纸或验证物体做一次观察，再把实际看到的结果告诉我。";
  }
  if (/光路|反射|眼睛|延长线/.test(stageText)) {
    return "接下来请根据光路提示描述光从哪里来、经过哪里、最后到哪里。";
  }
  return "请继续完成当前画面中的操作或观察，并把你实际看到的结果告诉我。";
}
