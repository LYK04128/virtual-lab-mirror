/* v1.6.3.2: deterministic lifecycle for stage-scoped materials and visual supports. */
(function () {
  const RESOURCE_KEYS = {
    prediction: ["predictionMode", "promptOverlay"],
    measurement: ["showDistance", "measurementMode", "showRuler"],
    symmetry: ["showSymmetryLine"],
    probe: ["showProbeObject"],
    ray: ["showRay"]
  };

  function routeList() {
    try {
      if (typeof labGetSavedRoute === "function") return labGetSavedRoute() || [];
      if (Array.isArray(window.inquiryRoadmap)) return window.inquiryRoadmap;
      if (typeof inquiryRoadmap !== "undefined" && Array.isArray(inquiryRoadmap)) return inquiryRoadmap;
    } catch {}
    return [];
  }

  function stageIndex() {
    try {
      // The original tutor updates the lexical currentStageIndex first. Prefer it over
      // window.currentStageIndex so lifecycle detection still works when a response
      // advances the stage without returning a full roadmap snapshot.
      const value = typeof currentStageIndex !== "undefined"
        ? currentStageIndex
        : (window.currentStageIndex ?? localStorage.getItem("currentStageIndex"));
      return Math.max(0, Number(value) || 0);
    } catch {
      return Math.max(0, Number(window.currentStageIndex ?? localStorage.getItem("currentStageIndex")) || 0);
    }
  }

  function currentStageSnapshot() {
    const route = routeList();
    const index = Math.max(0, Math.min(stageIndex(), Math.max(route.length - 1, 0)));
    const stage = route[index] || {};
    return {
      index,
      id: String(stage.stageId || stage.id || stage.taskId || `stage_${index + 1}`),
      stage,
      signature: `${index}:${String(stage.stageId || stage.id || stage.taskId || stage.stageName || stage.title || "")}`
    };
  }

  function arrayOf(value) {
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
    if (typeof value === "string") return value.split(/[、,，;；\n]/).map((item) => item.trim()).filter(Boolean);
    return [];
  }

  function operationText(stage = {}) {
    return [
      stage.title,
      stage.stageName,
      stage.experimentTask,
      stage.inquiryTask,
      stage.studentAction,
      ...arrayOf(stage.expectedStudentActions),
      ...arrayOf(stage.keyOperations),
      ...arrayOf(stage.studentOperations)
    ].filter(Boolean).join(" ");
  }

  function allowedResources(stage = {}) {
    const updates = new Set(arrayOf(stage.allowedSceneUpdates));
    const required = arrayOf(stage.requiredMaterials).join(" ");
    const text = `${operationText(stage)} ${required}`;
    return {
      prediction: updates.has("predictionMode") || updates.has("promptOverlay") || /预测|先判断|先猜想|会怎样/.test(text),
      measurement: ["showDistance", "measurementMode", "showRuler"].some((key) => updates.has(key)) || /A.?B|距离尺|刻度尺|测量|物距|像距|读数|比较.*距离/.test(text),
      symmetry: updates.has("showSymmetryLine") || /对称辅助线|位置辅助线|显示.*对称/.test(text),
      probe: updates.has("showProbeObject") || /白纸|光屏|验证物体|验证蜡烛|承接|接像|定位/.test(text),
      ray: updates.has("showRay") || /打开.*光路|查看.*光路|光路提示|反射光路|反向延长线/.test(text)
    };
  }

  function labState() {
    try {
      if (typeof lab !== "undefined" && lab) return lab;
    } catch {}
    return window.lab || null;
  }

  function closeMeasurement(state) {
    state.showDistance = false;
    state.measurementMode = false;
    state.showRuler = false;
    state.measurementStep = "idle";
    state.manualMeasurement = {
      ...(state.manualMeasurement || {}),
      toolVisible: false,
      mode: "manual_ab_distance_readout"
    };
    if (state.manualRuler) {
      state.manualRuler.dragging = false;
      state.manualRuler.dragPart = null;
    }
    const toolbar = document.getElementById("measurement-toolbar");
    if (toolbar) {
      toolbar.style.display = "none";
      toolbar.innerHTML = "";
    }
    try { if (typeof renderManualMeasurementToolbar === "function") renderManualMeasurementToolbar(); } catch {}
    try { if (typeof renderMeasurementToolbar === "function") renderMeasurementToolbar(); } catch {}
  }

  function reconcileStageResources({ stage = {}, completed = false } = {}) {
    const state = labState();
    if (!state) return [];
    const allowed = completed
      ? { prediction: false, measurement: false, symmetry: false, probe: false, ray: false }
      : allowedResources(stage);
    const closed = [];

    if (!allowed.prediction) {
      if (state.predictionMode || state.promptOverlay) closed.push("预测提示");
      state.predictionMode = false;
      state.promptOverlay = "";
    }
    if (!allowed.measurement) {
      if (state.measurementMode || state.showRuler || state.showDistance || state.manualMeasurement?.toolVisible) closed.push("A/B 距离尺");
      closeMeasurement(state);
    }
    if (!allowed.symmetry) {
      if (state.showSymmetryLine) closed.push("对称辅助线");
      state.showSymmetryLine = false;
    }
    if (!allowed.probe) {
      if (state.showProbeObject) closed.push("白纸/验证物体提示");
      state.showProbeObject = false;
    }
    if (!allowed.ray) {
      if (state.showRay) closed.push("光路提示");
      state.showRay = false;
    }

    // Physical stage materials are rendered from the new route stage every frame.
    // Clear transient interaction ownership so an old material cannot remain draggable.
    state.materialDragging = null;
    state.materialDragOffsetX = 0;
    state.materialDragOffsetY = 0;
    state.activeMaterialIds = [];

    return Array.from(new Set(closed));
  }

  const previousApplyBackendUpdate = typeof window.applyBackendUpdate === "function"
    ? window.applyBackendUpdate
    : (typeof applyBackendUpdate === "function" ? applyBackendUpdate : null);

  function wrappedApplyBackendUpdate(data) {
    const before = currentStageSnapshot();
    if (previousApplyBackendUpdate) previousApplyBackendUpdate(data);
    const after = currentStageSnapshot();
    const completed = data?.sessionStatus === "completed" || data?.stageProgress?.experimentCompleted === true;
    const stageChanged = before.signature !== after.signature;

    if (stageChanged || completed) {
      const closed = reconcileStageResources({ stage: after.stage, completed });
      if (closed.length && typeof addSystemLog === "function") {
        const reason = completed ? "实验完成" : `进入${after.stage.stageName || after.stage.title || `阶段 ${after.index + 1}`}`;
        addSystemLog(`${reason}，已关闭上一阶段器材或辅助：${closed.join("、")}。`, { showInChat: false });
      }
    }
  }

  try {
    window.applyBackendUpdate = wrappedApplyBackendUpdate;
    applyBackendUpdate = wrappedApplyBackendUpdate;
  } catch {
    window.applyBackendUpdate = wrappedApplyBackendUpdate;
  }

  // Expose pure helpers for integration tests and diagnostics without changing tutor authority.
  window.__stageResourceLifecycle = {
    allowedResources,
    reconcileStageResources,
    currentStageSnapshot,
    RESOURCE_KEYS
  };
})();
