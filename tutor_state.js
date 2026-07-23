function asArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[、,，;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function unique(items) {
  return Array.from(new Set(asArray(items)));
}

function clampIndex(index, length) {
  const n = Number(index);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (!length) return 0;
  return Math.min(Math.floor(n), length - 1);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function compactText(...values) {
  return values.flat().filter(Boolean).join(" ");
}

function canonicalMaterialName(name = "") {
  const text = String(name || "").trim();
  if (!text) return text;
  if (/白纸\/光屏|光屏\/白纸|纸屏|光屏|screen/i.test(text)) return "白纸";
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|接触蜡烛|probe.?candle/i.test(text)) return "验证蜡烛";
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|alt.?object/i.test(text)) return "不同大小物体";
  if (/刻度|直尺|ruler|scale/i.test(text)) return "A/B 距离尺";
  return text;
}

function taskIdFromStage(stage, index) {
  return firstString(stage.id, stage.taskId, stage.sourceTaskId, stage.stageId, `任务${index + 1}`);
}

function taskLabelFromStage(stage, index) {
  const raw = firstString(stage.title, stage.taskTitle, stage.stageName, stage.experimentTask, `任务${index + 1}`);
  return raw
    .replace(/\btask[_-]?\d+\b/gi, `任务${index + 1}`)
    .replace(/^\s*任务\s*\d+\s*[：:、.-]?\s*/u, "")
    .trim() || `任务${index + 1}`;
}

function normalizeTask(stage = {}, index = 0, sourceTasks = []) {
  const sourceTaskIds = unique(stage.sourceTaskIds || stage.sourceTaskId || stage.relatedTaskIds);
  return {
    taskId: taskIdFromStage(stage, index),
    taskNumber: index + 1,
    title: taskLabelFromStage(stage, index),
    sourceTaskIds,
    sourceTaskTitles: sourceTasks.map((task) => task.taskTitle || task.title || task.id).filter(Boolean),
    studentAction: firstString(stage.studentAction, stage.experimentTask, stage.action, stage.taskDescription),
    tutorAction: firstString(stage.tutorAction, stage.starterPrompt, stage.prompt),
    successCriteria: firstString(stage.advanceCondition, stage.successCriteria, stage.expectedStudentThinkingBehavior),
    expectedEvidence: unique(stage.expectedEvidence || stage.evidence || stage.requiredEvidence),
    relatedTasks: unique(stage.relatedTasks || stage.relatedTaskIds || stage.sourceTaskIds),
    requiredMaterials: unique(stage.requiredMaterials),
    allowedSceneUpdates: unique(stage.allowedSceneUpdates),
    raw: stage
  };
}

function collectConceptNames(conceptStrategy = {}, conceptPackage = {}) {
  const candidates = [
    conceptStrategy.coreConcepts,
    conceptStrategy.concepts,
    conceptStrategy.scientificConcepts,
    conceptStrategy.coreScientificConcepts,
    conceptPackage.concepts,
    conceptPackage.coreConcepts
  ];

  const names = [];
  for (const list of candidates) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === "string") names.push(item);
      else if (item && typeof item === "object") {
        names.push(firstString(item.title, item.name, item.concept, item.coreConcept));
      }
    }
  }
  return unique(names);
}

function extractConceptTasks(conceptStrategy = {}, conceptPackage = {}) {
  const rawTasks =
    conceptStrategy.externalizationTasks ||
    conceptStrategy.tasks ||
    conceptPackage.tasks ||
    conceptPackage.externalizationTasks ||
    [];

  if (!Array.isArray(rawTasks)) return [];
  return rawTasks.map((task, index) => ({
    ...task,
    id: String(task.id || task.taskId || `task_${index + 1}`),
    taskTitle: firstString(task.taskTitle, task.title, task.name, `任务${index + 1}`),
    conceptIds: unique(task.conceptIds || task.targetConceptIds || task.concepts),
    requiredMaterials: unique(task.requiredMaterials),
    steps: Array.isArray(task.steps) ? task.steps : asArray(task.steps)
  }));
}

function sourceTasksForStage(stage = {}, index = 0, conceptTasks = []) {
  const sourceIds = unique(stage.sourceTaskIds || stage.sourceTaskId || stage.relatedTaskIds);
  const byId = new Map(conceptTasks.map((task) => [String(task.id), task]));
  const matched = sourceIds.map((id) => byId.get(String(id))).filter(Boolean);
  if (matched.length) return matched;
  return conceptTasks[index] ? [conceptTasks[index]] : [];
}

function extractTargetConcepts(stage = {}, conceptStrategy = {}, conceptPackage = {}, sourceTasks = []) {
  const direct = unique(
    stage.targetConcepts ||
    stage.concepts ||
    stage.conceptNames ||
    stage.conceptMapping ||
    stage.visibleConcepts ||
    stage.trainingConcepts
  );
  if (direct.length) return direct;

  const taskConcepts = unique(sourceTasks.flatMap((task) => task.concepts || task.conceptNames || task.targetConcepts || task.conceptIds));
  if (taskConcepts.length) return taskConcepts;

  const text = compactText(
    stage.title,
    stage.taskTitle,
    stage.stageName,
    stage.experimentTask,
    stage.thinkingGoal,
    stage.tutorAction,
    sourceTasks.map((task) => compactText(task.taskTitle, task.intention, task.purpose, task.steps))
  );

  const knownConcepts = collectConceptNames(conceptStrategy, conceptPackage);
  const matched = knownConcepts.filter((name) => text.includes(name));
  if (matched.length) return matched;

  if (/反射|光路|进入眼睛/.test(text)) matched.push("光的反射");
  if (/虚像|不能承接|不能触碰|接像/.test(text)) matched.push("虚像");
  if (/对称|对应|垂直/.test(text)) matched.push("平面镜成像的对称性");
  if (/物距|像距|距离|等距/.test(text)) matched.push("物距与像距相等");
  if (/大小|等大|轮廓|放大|缩小/.test(text)) matched.push("像与物等大");
  if (/移动|同步|变化/.test(text)) matched.push("像随物动");

  return unique(matched);
}

function extractThinkingSkills(stage = {}, conceptStrategy = {}) {
  return unique(
    stage.thinkingSkills ||
    stage.targetThinkingSkills ||
    stage.scientificThinkingSkills ||
    conceptStrategy.targetThinkingSkills
  );
}

function normalizeMaterial(material = {}, fallbackIndex = 0) {
  const id = String(material.id || material.materialId || material.name || `material_${fallbackIndex + 1}`);
  const name = canonicalMaterialName(firstString(material.name, material.title, id));
  const interactions = unique(material.interactions);
  const kindSeed = { ...material, id, name, interactions };
  const kind = materialKind(kindSeed);
  const physical = materialPhysical(kindSeed);
  return {
    ...material,
    id,
    name,
    role: firstString(material.role, material.purpose, material.cognitiveFunction),
    affordance: firstString(material.affordance, material.operation, material.usage, material.role),
    interactions,
    appearsInTaskIds: unique(material.appearsInTaskIds || material.taskIds || material.relatedTasks),
    capturesConceptIds: unique(material.capturesConceptIds || material.conceptIds),
    kind,
    physical,
    visibleByDefault: material.visibleByDefault === true,
    derived: material.derived === true
  };
}

function materialKind(material = {}) {
  // 器材身份必须优先由 id/name/type/kind 决定，不能用 role/affordance 里的教学说明来判定。
  // 否则“平面镜：表现对称关系”“蜡烛：显化位置对应”会被误判成 symmetry overlay。
  const identityText = compactText(material.id, material.name, material.title, material.label, material.type, material.kind);
  const usageText = compactText(material.role, material.affordance, material.interactions);

  if (/平面镜|镜子|镜面|plane.?mirror|mirror/i.test(identityText)) return "mirror";
  if (/蜡烛\/可移动物体|镜前物体|真实物体|real_object|front_object|candle|蜡烛/i.test(identityText)) return "realObject";
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|接触蜡烛|probe.?candle/i.test(identityText)) return "probeCandle";
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大|alt.?object/i.test(identityText)) return "altObject";
  if (/白纸|纸屏|光屏|paper|screen/i.test(identityText)) return "paper";
  if (/尺|刻度|ruler|scale|距离尺|A\/?B/i.test(identityText)) return "ruler";
  if (/对称|辅助线|symmetry/i.test(identityText)) return "symmetry";
  if (/光路|ray|视线/i.test(identityText)) return "ray";

  // 只有身份字段不足时，才允许用用途说明兜底判断特殊辅助器材。
  if (/白纸|纸屏|光屏|paper|screen|承接|接像/.test(usageText)) return "paper";
  if (/尺|刻度|ruler|scale|物距|像距|测量/.test(usageText)) return "ruler";
  if (/对称辅助线|symmetry/.test(usageText)) return "symmetry";
  if (/光路提示|ray/.test(usageText)) return "ray";
  return "generic";
}

function materialPhysical(material = {}) {
  const kind = materialKind(material);
  if (kind === "paper") return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "drag_to_test_image",
    blocksLineOfSight: true,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: false,
    phenomenonRules: ["可遮挡镜中像所在视觉区域", "不能承接平面镜虚像形成清晰真实像"]
  };
  if (kind === "ruler") return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "manual_ab_distance_measurement",
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: true,
    canGenerateImage: false,
    measurementOnly: true,
    phenomenonRules: ["只用于 A-B 两端距离读数和距离比较", "不参与遮挡虚像或承接虚像的反馈", "不产生 measurementRecords 自动记录"]
  };
  if (kind === "altObject") return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "drag_to_compare_size",
    blocksLineOfSight: true,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    canActAsObject: true,
    phenomenonRules: ["作为镜前物体时产生对应虚像", "拖动后虚像按镜面对称同步变化"]
  };
  if (kind === "probeCandle") return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "drag_to_match_image_position",
    blocksLineOfSight: true,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    canActAsObject: true,
    phenomenonRules: ["作为真实物体可产生自己的虚像", "不能用自身承接另一个虚像"]
  };
  if (kind === "mirror") return {
    mobility: "fixed",
    draggable: false,
    stable: true,
    interaction: "reference_plane",
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    phenomenonRules: ["形成镜后虚像", "虚像与物关于镜面对称"]
  };
  if (kind === "realObject") return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "drag_object",
    blocksLineOfSight: true,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    canActAsObject: true,
    phenomenonRules: ["作为镜前物体产生对应虚像", "拖动后虚像按镜面对称同步变化"]
  };
  if (kind === "symmetry" || kind === "ray") return {
    mobility: "overlay",
    draggable: false,
    stable: true,
    interaction: "show_overlay",
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: false,
    canDisplayOverlay: true,
    phenomenonRules: ["只显示关系，不改变实验物理现象"]
  };
  const text = compactText(material.id, material.name, material.type, material.role);
  if (/平面镜|镜子|mirror/.test(text)) return {
    mobility: "fixed",
    draggable: false,
    stable: true,
    interaction: "reference_plane",
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    phenomenonRules: ["形成镜后虚像", "虚像与物关于镜面对称"]
  };
  if (/蜡烛\/可移动物体|镜前物体|真实物体|candle/i.test(text)) return {
    mobility: "movable",
    draggable: true,
    stable: false,
    interaction: "drag_object",
    blocksLineOfSight: true,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: true,
    canActAsObject: true,
    phenomenonRules: ["作为镜前物体产生对应虚像", "拖动后虚像按镜面对称同步变化"]
  };
  return {
    mobility: "fixed",
    draggable: false,
    stable: true,
    interaction: "reference",
    blocksLineOfSight: false,
    canReceiveRealImage: false,
    canMeasureDistance: false,
    canGenerateImage: false,
    phenomenonRules: []
  };
}

function isBaseApparatus(material = {}) {
  const kind = materialKind(material);
  if (kind === "mirror" || kind === "realObject") return true;
  if (kind === "altObject" || kind === "probeCandle" || kind === "paper" || kind === "ruler") return false;
  const text = compactText(material.id, material.name, material.type, material.role);
  return /平面镜|镜子|mirror|蜡烛\/可移动物体|蜡烛|真实物体|镜前物体|candle/i.test(text);
}

function extractMaterialRegistry(body = {}, labState = {}, conceptStrategy = {}) {
  const config = body.labEnvironmentConfig || {};
  const routeMeta = body.routeMeta || {};
  const conceptPackage = body.conceptPackage || {};
  const registry =
    labState.materialRegistry ||
    config.materialRegistry ||
    conceptStrategy.materialRegistry ||
    conceptPackage.materialRegistry ||
    conceptPackage.materials ||
    routeMeta.materialRegistry ||
    routeMeta?.conceptStrategy?.materialRegistry ||
    routeMeta?.conceptPackage?.materials ||
    [];

  const seen = new Set();
  return (Array.isArray(registry) ? registry : [])
    .map(normalizeMaterial)
    .filter((material) => {
      if (!material.id || seen.has(material.id)) return false;
      seen.add(material.id);
      return true;
    });
}

function materialOfKindExists(materialRegistry = [], kind = "") {
  return materialRegistry.some((material) => materialKind(material) === kind);
}

function derivedMaterialsForText(text = "", materialRegistry = []) {
  const derived = [];
  if (/白纸|光屏|纸屏|承接|接像|接住|不能触碰/.test(text) && !materialOfKindExists(materialRegistry, "paper")) {
    derived.push(normalizeMaterial({
      id: "material_paper",
      name: "白纸",
      role: "表现的概念：虚像不能被真实承接。",
      affordance: "操作：拖动白纸到认为像所在的位置，观察白纸上是否能接到像。",
      interactions: ["拖动", "比较"],
      derived: true
    }));
  }
  if (/刻度尺|直尺|测量|距离|物距|像距|等距/.test(text) && !materialOfKindExists(materialRegistry, "ruler")) {
    derived.push(normalizeMaterial({
      id: "material_ruler",
      name: "A/B 距离尺",
      role: "表现的概念：物距与像距相等。",
      affordance: "操作：测量物体到镜面的距离，并比较像到镜面的距离。",
      interactions: ["测量", "比较"],
      derived: true
    }));
  }
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|放大|缩小|等大/.test(text) && !materialOfKindExists(materialRegistry, "altObject")) {
    derived.push(normalizeMaterial({
      id: "material_alt_object",
      name: "不同大小物体",
      role: "表现的概念：像与物等大。",
      affordance: "操作：拖到镜前，比较不同大小物体和镜中像的轮廓大小。",
      interactions: ["拖动", "比较"],
      derived: true
    }));
  }
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|重合|接触蜡烛|probe.?candle/i.test(text) && !materialOfKindExists(materialRegistry, "probeCandle")) {
    derived.push(normalizeMaterial({
      id: "material_probe_candle",
      name: "验证蜡烛",
      role: "表现的概念：像的位置与镜前物体关于镜面对称。",
      affordance: "操作：拖动验证蜡烛到预测的像位置，用重合关系检验像的位置判断。",
      interactions: ["拖动", "比较", "验证"],
      derived: true
    }));
  }
  if (/对称|对应|垂直/.test(text) && !materialOfKindExists(materialRegistry, "symmetry")) {
    derived.push(normalizeMaterial({
      id: "material_symmetry",
      name: "对称辅助线",
      role: "表现的概念：物与像关于镜面对称。",
      affordance: "操作：显示物与像的对应点和垂直关系。",
      interactions: ["显示辅助线"],
      derived: true
    }));
  }
  if (/光路|反射|进入眼睛|视线/.test(text) && !materialOfKindExists(materialRegistry, "ray")) {
    derived.push(normalizeMaterial({
      id: "material_ray",
      name: "光路提示",
      role: "表现的概念：光的反射与视觉成像路径。",
      affordance: "操作：显示光从物体经镜面反射进入眼睛的路径。",
      interactions: ["显示光路"],
      derived: true
    }));
  }
  return derived.slice(0, 2);
}

function stageText(stage = {}, sourceTasks = []) {
  return compactText(
    stage.title,
    stage.stageName,
    stage.experimentTask,
    stage.studentAction,
    stage.tutorAction,
    stage.pedagogicalMove,
    stage.advanceCondition,
    stage.expectedStudentThinkingBehavior,
    sourceTasks.map((task) => compactText(task.taskTitle, task.intention, task.purpose, task.steps))
  );
}

function materialRelevantToStage(material = {}, text = "") {
  const kind = materialKind(material);
  if (kind === "paper") return /白纸|光屏|纸屏|承接|接像|接住|不能触碰/.test(text);
  if (kind === "ruler") return /刻度尺|直尺|测量|距离|物距|像距|等距/.test(text);
  if (kind === "altObject") return /不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|放大|缩小|等大/.test(text);
  if (kind === "probeCandle") return /验证蜡烛|蜡烛乙|替代蜡烛|找像位|重合|接触蜡烛/.test(text);
  if (kind === "symmetry") return /对称|对应|垂直/.test(text);
  if (kind === "ray") return /光路|反射|进入眼睛|视线/.test(text);
  return false;
}

function materialIdsByTask(materialRegistry = [], sourceTasks = [], text = "") {
  const sourceTaskIds = new Set(sourceTasks.map((task) => String(task.id)));
  return materialRegistry
    .filter((material) => material.appearsInTaskIds.some((id) => sourceTaskIds.has(String(id))) && materialRelevantToStage(material, text))
    .map((material) => material.id);
}

function inferMaterialIdsFromText(text = "", materialRegistry = []) {
  const wantedKinds = [];
  if (/白纸|光屏|纸屏|承接|接像|接住|不能触碰/.test(text)) wantedKinds.push("paper");
  if (/刻度尺|直尺|测量|距离|物距|像距|等距/.test(text)) wantedKinds.push("ruler");
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|放大|缩小|等大/.test(text)) wantedKinds.push("altObject");
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|重合|接触蜡烛|probe.?candle/i.test(text)) wantedKinds.push("probeCandle");
  if (/对称|对应|垂直/.test(text)) wantedKinds.push("symmetry");
  if (/光路|反射|进入眼睛|视线/.test(text)) wantedKinds.push("ray");
  return materialRegistry
    .filter((material) => wantedKinds.includes(materialKind(material)))
    .map((material) => material.id);
}

function buildStageMaterialPlan(stage = {}, index = 0, conceptStrategy = {}, conceptPackage = {}, baseRegistry = []) {
  const conceptTasks = extractConceptTasks(conceptStrategy, conceptPackage);
  const sourceTasks = sourceTasksForStage(stage, index, conceptTasks);
  const text = stageText(stage, sourceTasks);
  const initialRegistryById = new Map(baseRegistry.map((material) => [String(material.id), material]));
  const stageExplicitIds = unique(stage.requiredMaterials).filter((id) => initialRegistryById.has(String(id)));
  const sourceTaskMaterialIds = sourceTasks
    .flatMap((task) => task.requiredMaterials || [])
    .filter((id) => initialRegistryById.has(String(id)));
  const taskBoundMaterialIds = materialIdsByTask(baseRegistry, sourceTasks, text);
  const shouldDerive = !stageExplicitIds.length && !sourceTaskMaterialIds.length && !taskBoundMaterialIds.length;
  const derivedMaterials = shouldDerive ? derivedMaterialsForText(text, baseRegistry) : [];
  const registry = [...baseRegistry, ...derivedMaterials];
  const registryById = new Map(registry.map((material) => [String(material.id), material]));
  const explicitRequiredMaterialIds = unique(stage.requiredMaterials).filter((id) => {
    const material = registryById.get(String(id));
    return material ? materialRelevantToStage(material, text) : false;
  });
  const sourceRequiredMaterialIds = sourceTasks
    .flatMap((task) => task.requiredMaterials || [])
    .filter((id) => {
      const material = registryById.get(String(id));
      return material ? materialRelevantToStage(material, text) : false;
    });
  const requiredIds = unique([
    ...explicitRequiredMaterialIds,
    ...sourceRequiredMaterialIds,
    ...materialIdsByTask(registry, sourceTasks, text),
    ...(explicitRequiredMaterialIds.length || sourceRequiredMaterialIds.length ? [] : inferMaterialIdsFromText(text, registry).slice(0, 2))
  ]);
  const registryIds = new Set(registry.map((material) => material.id));
  const missingRequiredMaterialIds = requiredIds.filter((id) => !registryIds.has(id));
  const requiredMaterials = registry.filter((material) => requiredIds.includes(material.id));

  return {
    conceptTasks,
    sourceTasks,
    materialRegistry: registry,
    derivedMaterials,
    requiredMaterialIds: requiredIds,
    requiredMaterials,
    missingRequiredMaterialIds,
    stageText: text
  };
}

function extractActiveMaterials(labState = {}, materialRegistry = [], requiredMaterialIds = []) {
  const activeIds = new Set(asArray(labState.activeMaterialIds));
  const requiredIds = new Set(asArray(requiredMaterialIds));
  const labMaterials = Array.isArray(labState.activeMaterials) ? labState.activeMaterials.map(normalizeMaterial) : [];
  const merged = [];

  for (const material of labMaterials) merged.push(material);

  for (const material of materialRegistry) {
    if (!material.id) continue;
    if (activeIds.has(material.id) || requiredIds.has(material.id)) {
      merged.push(material);
    }
  }

  const seen = new Set();
  return merged.filter((material) => {
    if (!material.id || seen.has(material.id)) return false;
    seen.add(material.id);
    return true;
  });
}

function extractAllowedActions(stage = {}, labState = {}, activeMaterials = [], materialPlan = {}) {
  const actions = new Set();
  const text = compactText(
    stage.title,
    stage.stageName,
    stage.experimentTask,
    stage.tutorAction,
    materialPlan.stageText,
    activeMaterials.map((material) => compactText(material.name, material.affordance, material.interactions))
  );

  actions.add("观察镜中像");
  actions.add("拖动镜前物体");
  actions.add("记录观察结果");

  if (/白纸|光屏|纸屏|承接|接像|探测/.test(text)) actions.add("拖动白纸尝试接像");
  if (/刻度尺|直尺|距离|测量|物距|像距|等距/.test(text)) actions.add("使用 A/B 距离尺比较物距与像距");
  if (/不同大小|大小不同|换物|替换|新物体|另一个物体|第二个物体|轮廓|等大/.test(text)) actions.add("拖动不同大小物体比较像与物的大小");
  if (/验证蜡烛|蜡烛乙|替代蜡烛|找像位|重合/.test(text)) actions.add("拖动验证蜡烛检验像的位置");
  if (/对称|辅助线|垂直|对应/.test(text) || labState.showSymmetryLine) actions.add("查看对称辅助线");
  if (/光路|反射|视线|进入眼睛/.test(text) || labState.showRay) actions.add("查看光路提示");
  if (/预测|新位置|如果|迁移/.test(text) || labState.predictionMode) actions.add("先预测再移动物体验证");
  if (labState.phenomenonFeedback?.paperTest?.paperCoversImage) actions.add("记录白纸上没有形成清晰像");

  return Array.from(actions);
}

function rectanglesOverlap(a = {}, b = {}) {
  const ax = Number(a.x), ay = Number(a.y), aw = Number(a.width ?? a.w ?? 0), ah = Number(a.height ?? a.h ?? 0);
  const bx = Number(b.x), by = Number(b.y), bw = Number(b.width ?? b.w ?? 0), bh = Number(b.height ?? b.h ?? 0);
  if (![ax, ay, aw, ah, bx, by, bw, bh].every(Number.isFinite)) return false;
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function materialRect(kind = "", positions = {}) {
  const pos = positions[kind] || {};
  const x = Number(pos.x);
  const y = Number(pos.y);
  const width = Number(pos.width || pos.w || (kind === "ruler" ? 320 : kind === "paper" ? 72 : 52));
  const height = Number(pos.height || pos.h || (kind === "ruler" ? 30 : kind === "paper" ? 92 : 112));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (kind === "paper" || kind === "ruler") return { x, y, width, height };
  return { x: x - width / 2, y: y - height / 2, width, height };
}

function computeExperimentPhenomena(labState = {}) {
  const existing = labState.phenomenonFeedback && typeof labState.phenomenonFeedback === "object"
    ? labState.phenomenonFeedback
    : {};
  const positions = labState.materialPositions || {};
  const activeMaterials = Array.isArray(labState.activeMaterials) ? labState.activeMaterials.map(normalizeMaterial) : [];
  const paper = labState.materialPositions?.paper || {};
  const imageX = Number(labState.imageX);
  const imageY = Number(labState.imageY);
  const mirrorX = Number(labState.mirrorX);
  const objectX = Number(labState.objectX);
  const hasPaper = Array.isArray(labState.activeMaterials)
    ? labState.activeMaterials.some((material) => materialKind(material) === "paper")
    : Array.isArray(labState.activeMaterialIds) && labState.activeMaterialIds.some((id) => /paper|白纸|光屏|纸屏/i.test(String(id)));
  const imageRect = Number.isFinite(imageX) && Number.isFinite(imageY)
    ? { x: imageX - 20, y: imageY - 62, width: 40, height: 112 }
    : {};
  const paperRect = {
    x: Number(paper.x),
    y: Number(paper.y),
    width: Number(paper.width || 72),
    height: Number(paper.height || 92)
  };
  const paperCoversImage = Boolean(existing.paperTest?.paperCoversImage) || Boolean(hasPaper && rectanglesOverlap(paperRect, imageRect));
  const materialEffects = activeMaterials.flatMap((material) => {
    const kind = materialKind(material);
    // 只有白纸/光屏类接收面参与“是否接到真实像”的反馈。
    // 刻度尺/测距工具只用于 A-B 距离读数，不再被当作遮挡物或接像工具。
    if (kind !== "paper") return [];
    const physical = material.physical || materialPhysical(material);
    const rect = materialRect(kind, positions);
    if (!rect) return [];
    const effects = [];
    const overlapsImage = Number.isFinite(imageRect.x) && rectanglesOverlap(rect, imageRect);
    if (physical.blocksLineOfSight && overlapsImage) {
      effects.push({
        materialId: material.id,
        materialName: material.name,
        kind,
        effect: "blocks_virtual_image_view",
        observedResult: `${material.name}遮住了镜中像所在区域，观察者看不到被遮住的那部分像。`,
        conceptImplication: "遮挡视觉区域不等于承接到真实像。"
      });
    }
    if (physical.canReceiveRealImage === false && overlapsImage) {
      effects.push({
        materialId: material.id,
        materialName: material.name,
        kind,
        effect: "cannot_receive_virtual_image",
        observedResult: `${material.name}表面不会形成平面镜虚像的清晰真实像。`,
        conceptImplication: "平面镜成的是虚像。"
      });
    }
    return effects;
  });
  const objectDistance = Number.isFinite(mirrorX) && Number.isFinite(objectX) ? Math.abs(mirrorX - objectX) : Number(labState.objectDistance);
  const imageDistance = Number.isFinite(mirrorX) && Number.isFinite(imageX) ? Math.abs(imageX - mirrorX) : Number(labState.imageDistance);
  const distancesEqual = Number.isFinite(objectDistance) && Number.isFinite(imageDistance)
    ? Math.abs(objectDistance - imageDistance) <= 2
    : false;
  return {
    ...existing,
    imageModel: {
      type: "virtual_image",
      realReceivable: false,
      visibleWhenLineOfSightClear: true,
      relation: "image_and_object_are_symmetric_about_mirror",
      distanceRelation: distancesEqual ? "object_distance_equals_image_distance" : "distance_relation_not_verified",
      objectDistance,
      imageDistance
    },
    imageVisibility: {
      virtualImageVisible: !materialEffects.some((effect) => effect.effect === "blocks_virtual_image_view"),
      hiddenByMaterialIds: materialEffects
        .filter((effect) => effect.effect === "blocks_virtual_image_view")
        .map((effect) => effect.materialId)
    },
    materialEffects,
    measurements: {
      objectDistance,
      imageDistance,
      distancesEqual
    },
    paperTest: {
      ...(existing.paperTest || {}),
      active: hasPaper || Boolean(existing.paperTest?.active),
      paperRect,
      imageRect,
      paperCoversImage,
      paperReceivesImage: false,
      observedResult: paperCoversImage
        ? "白纸遮住了镜中像所在区域，但纸面上没有形成清晰的像。"
        : (existing.paperTest?.observedResult || "白纸尚未覆盖镜中像所在区域。"),
      conceptImplication: paperCoversImage
        ? "平面镜成的是虚像，不能被白纸承接。"
        : (existing.paperTest?.conceptImplication || "需要把白纸移动到像所在区域，才能检验能否承接像。")
    }
  };
}

function sceneFlagSummary(labState = {}) {
  return {
    showDistance: labState.showDistance === true,
    showRay: labState.showRay === true,
    showSymmetryLine: labState.showSymmetryLine === true,
    showProbeObject: labState.showProbeObject === true,
    predictionMode: labState.predictionMode === true
  };
}

function buildControllerState({ currentStageIndex, task, labState, activeMaterials, materialPlan, currentStage }) {
  const activeMaterialIds = activeMaterials.map((material) => String(material.id || material.name));
  const activeMaterialNames = activeMaterials.map((material) => canonicalMaterialName(material.name || material.id));
  const requiredButNotActive = materialPlan.requiredMaterialIds.filter((id) => !activeMaterialIds.includes(id));
  const sceneFlags = sceneFlagSummary(labState);
  const allowedActions = extractAllowedActions(currentStage, labState, activeMaterials, materialPlan);
  const allowedMaterialOperations = activeMaterials.map((material) => ({
    id: material.id,
    name: material.name,
    kind: materialKind(material),
    physical: material.physical || materialPhysical(material),
    allowedInteractions: unique(material.interactions)
  }));
  const blockers = [
    ...materialPlan.missingRequiredMaterialIds.map((id) => ({
      type: "missing_material_definition",
      materialId: id,
      message: `路线需要器材 ${id}，但器材注册表没有定义。`
    })),
    ...requiredButNotActive.map((id) => ({
      type: "material_not_active",
      materialId: id,
      message: `当前任务需要器材 ${id}，但前端尚未报告为 active。`
    }))
  ];

  return {
    schemaVersion: "tutor_controller_v1",
    graphNode: "tutor_dialogue",
    currentStageIndex,
    currentTask: {
      taskId: task.taskId,
      taskNumber: task.taskNumber,
      title: task.title
    },
    activeMaterials: allowedMaterialOperations,
    activeMaterialIds,
    activeMaterialNames,
    sceneFlags,
    allowedActions,
    blockers,
    nextPolicy: blockers.length ? "repair_material_state" : "guide_with_allowed_action",
    platformRules: [
      "只能使用 activeMaterials 中已经激活的器材。",
      "只能要求学生执行 allowedActions 中的平台动作。",
      "不要要求学生真实移动身体、离开屏幕或更换现实观察位置。",
      "必须服从 phenomena、materialEffects 和器材 physical 描述的真实实验现象。",
      "不要在后端假设某个具体实验行为；具体教学动作应由 AI 导师结合当前实验上下文判断。"
    ]
  };
}

function buildTaskMaterialBindings(conceptTasks = [], materialRegistry = []) {
  return conceptTasks.map((task, index) => {
    const taskId = String(task.id || `task_${index + 1}`);
    const materials = materialRegistry.filter((material) => material.appearsInTaskIds.includes(taskId));
    return {
      taskId,
      taskTitle: task.taskTitle || `任务${index + 1}`,
      conceptIds: task.conceptIds || [],
      materialIds: unique([...(task.requiredMaterials || []), ...materials.map((material) => material.id)]),
      materialNames: materials.map((material) => material.name)
    };
  });
}

function extractStudentMessages(history = []) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item?.role === "student" && typeof item.content === "string")
    .map((item) => item.content.trim())
    .filter(Boolean);
}

function latestFromLogs(logs = [], predicate) {
  if (!Array.isArray(logs)) return null;
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const item = logs[i];
    if (predicate(item)) return item;
  }
  return null;
}

function estimateFailedAttempts(logs = [], currentStageIndex = 0) {
  if (!Array.isArray(logs)) return 0;
  let count = 0;
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const item = logs[i];
    if (item?.role !== "student") continue;
    if (Number(item.currentStageIndex) !== Number(currentStageIndex)) break;
    if (/不知道|不清楚|不会|没看出来|不知道怎么说|不知道为什么/.test(String(item.content || ""))) count += 1;
    else break;
  }
  return count;
}

export function buildTutorState(body = {}, logs = []) {
  const roadmap = Array.isArray(body.roadmap) ? body.roadmap : [];
  const currentStageIndex = clampIndex(body.currentStageIndex, roadmap.length);
  const currentStage = roadmap[currentStageIndex] || {};
  const conceptPackage = body.conceptPackage || {};
  const conceptStrategy = body.conceptStrategy || body.confirmedConceptStrategy || conceptPackage.rawStrategy || {};
  const labState = body.labState || {};
  const phenomenonFeedback = computeExperimentPhenomena(labState);
  labState.phenomenonFeedback = phenomenonFeedback;
  const baseMaterialRegistry = extractMaterialRegistry(body, labState, conceptStrategy);
  const materialPlan = buildStageMaterialPlan(currentStage, currentStageIndex, conceptStrategy, conceptPackage, baseMaterialRegistry);
  const task = normalizeTask(currentStage, currentStageIndex, materialPlan.sourceTasks);
  const activeMaterials = extractActiveMaterials(labState, materialPlan.materialRegistry, materialPlan.requiredMaterialIds);
  const targetConcepts = extractTargetConcepts(currentStage, conceptStrategy, conceptPackage, materialPlan.sourceTasks);
  const previousStudentMessages = extractStudentMessages(body.dialogueHistory);
  const lastDiagnosisLog = latestFromLogs(logs, (item) => item?.diagnosis);
  const taskMaterialBindings = buildTaskMaterialBindings(materialPlan.conceptTasks, materialPlan.materialRegistry);
  const activeMaterialIds = activeMaterials.map((material) => String(material.id || material.name));
  const requiredButNotActive = materialPlan.requiredMaterialIds.filter((id) => !activeMaterialIds.includes(id));
  const allowedActions = extractAllowedActions(currentStage, labState, activeMaterials, materialPlan);
  const controller = buildControllerState({
    currentStageIndex,
    task,
    labState,
    activeMaterials,
    materialPlan,
    currentStage
  });

  return {
    schemaVersion: "tutor_state_v3_langgraph_ready",
    session: {
      sessionId: body.sessionId || "default",
      turnIndex: Array.isArray(logs) ? logs.length : 0,
      status: body.sessionStatus || "in_progress"
    },
    route: {
      roadmapLength: roadmap.length,
      currentStageIndex,
      isFinalStage: roadmap.length > 0 && currentStageIndex >= roadmap.length - 1,
      sessionStatus: body.sessionStatus || "in_progress",
      currentStageName: firstString(currentStage.stageName, currentStage.title, `任务${currentStageIndex + 1}`),
      sourceTaskIds: task.sourceTaskIds
    },
    task: {
      ...task,
      requiredMaterials: materialPlan.requiredMaterialIds,
      sourceTaskTitles: materialPlan.sourceTasks.map((sourceTask) => sourceTask.taskTitle).filter(Boolean)
    },
    concept: {
      targetConcepts,
      targetThinkingSkills: extractThinkingSkills(currentStage, conceptStrategy),
      conceptSummary: firstString(conceptStrategy.coreConcept, conceptStrategy.summary, conceptStrategy.title, conceptPackage.coreConcept, conceptPackage.summary)
    },
    materials: {
      registry: materialPlan.materialRegistry,
      taskMaterialBindings,
      currentRequired: materialPlan.requiredMaterials,
      currentRequiredIds: materialPlan.requiredMaterialIds,
      currentActive: activeMaterials,
      currentActiveIds: activeMaterialIds,
      derivedMaterials: materialPlan.derivedMaterials
    },
    controller,
    phenomena: phenomenonFeedback,
    lab: {
      labState,
      phenomenonFeedback,
      materialRegistry: materialPlan.materialRegistry,
      activeMaterials,
      activeMaterialIds,
      requiredMaterials: materialPlan.requiredMaterialIds,
      allowedSceneUpdates: task.allowedSceneUpdates,
      allowedActions,
      platformRestriction: "只能引导学生执行当前虚拟平台 activeMaterials 与 allowedActions 支持的动作；不要要求学生真实移动身体、离开屏幕或使用未激活器材。"
    },
    integrity: {
      ok: materialPlan.missingRequiredMaterialIds.length === 0 && requiredButNotActive.length === 0,
      missingRequiredMaterialIds: materialPlan.missingRequiredMaterialIds,
      requiredButNotActive,
      derivedMaterialIds: materialPlan.derivedMaterials.map((material) => material.id),
      controllerBlockers: controller.blockers,
      warnings: [
        ...materialPlan.missingRequiredMaterialIds.map((id) => `路线需要器材 ${id}，但器材注册表没有定义。`),
        ...requiredButNotActive.map((id) => `当前任务需要器材 ${id}，但前端尚未报告为 active。`),
        ...materialPlan.derivedMaterials.map((material) => `器材 ${material.name} 是根据任务文本临时推断的，建议回到核心概念阶段正式绑定。`)
      ]
    },
    learner: {
      studentMessage: body.studentMessage || "",
      dialogueHistory: Array.isArray(body.dialogueHistory) ? body.dialogueHistory.slice(-12) : [],
      previousStudentMessages: previousStudentMessages.slice(-6),
      failedAttempts: estimateFailedAttempts(logs, currentStageIndex),
      lastDiagnosis: lastDiagnosisLog?.diagnosis || null,
      memory: body.learnerMemory && typeof body.learnerMemory === "object" ? body.learnerMemory : {},
      memoryPurpose: "供 AI 导师判断学生已完成行为、已观察证据、已表达概念和已回答问题，避免重复追问。"
    },
    control: {
      scaffoldLevel: estimateFailedAttempts(logs, currentStageIndex) >= 2 ? 2 : 1,
      tutorMove: "",
      canAdvance: false,
      sessionStatus: body.sessionStatus || "in_progress"
    },
    output: {
      reply: "",
      sceneUpdate: {},
      stageProgress: null,
      experimentReport: null,
      finalReportReady: false
    }
  };
}

export default buildTutorState;
