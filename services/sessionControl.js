const teacherInterventions = new Map();
const routeStates = new Map();
const finalEvaluations = new Map();

const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const asArray = (value) => Array.isArray(value) ? value : [];
const clampIndex = (index, length) => Math.max(0, Math.min(Number(index) || 0, Math.max(length - 1, 0)));
const stageId = (stage = {}, index = 0) => String(stage.id || stage.stageId || stage.taskId || `stage_${index + 1}`);

function createRouteState(roadmap = [], currentStageIndex = 0) {
  const activeRoadmap = clone(asArray(roadmap));
  return {
    originalRoadmap: clone(activeRoadmap),
    activeRoadmap,
    currentStageIndex: clampIndex(currentStageIndex, activeRoadmap.length),
    routeVersion: 1,
    revisions: [],
    updatedAt: new Date().toISOString()
  };
}

export function resolveSessionRoute(sessionId = "default", clientRoadmap = [], currentStageIndex = 0, { reset = false } = {}) {
  let state = routeStates.get(sessionId);
  if (!state || reset) {
    state = createRouteState(clientRoadmap, currentStageIndex);
  } else {
    // The original front-end roadmap stays authoritative until a teacher explicitly revises it.
    if (!state.revisions.length && asArray(clientRoadmap).length) {
      state.originalRoadmap = clone(clientRoadmap);
      state.activeRoadmap = clone(clientRoadmap);
    }
    state.currentStageIndex = clampIndex(currentStageIndex, state.activeRoadmap.length);
    state.updatedAt = new Date().toISOString();
  }
  routeStates.set(sessionId, state);
  return clone(state);
}

export function getSessionRoute(sessionId = "default") {
  return clone(routeStates.get(sessionId) || null);
}

export function updateSessionRoutePosition(sessionId = "default", nextStageIndex = 0) {
  const state = routeStates.get(sessionId);
  if (!state) return null;
  state.currentStageIndex = clampIndex(nextStageIndex, state.activeRoadmap.length);
  state.updatedAt = new Date().toISOString();
  routeStates.set(sessionId, state);
  return clone(state);
}

export function applyRouteRevision(sessionId = "default", revision = {}) {
  const state = routeStates.get(sessionId);
  if (!state) throw new Error("Session route has not been initialized.");
  const currentIndex = clampIndex(revision.currentStageIndex ?? state.currentStageIndex, state.activeRoadmap.length);
  const roadmap = clone(state.activeRoadmap);
  let nextRoadmap = roadmap;

  if (revision.type === "insert_after_current") {
    if (!revision.stage || typeof revision.stage !== "object") throw new Error("insert_after_current requires stage.");
    const stage = { ...clone(revision.stage) };
    stage.id = stageId(stage, currentIndex + 1);
    nextRoadmap = [...roadmap.slice(0, currentIndex + 1), stage, ...roadmap.slice(currentIndex + 1)];
  } else if (revision.type === "replace_future") {
    const stages = asArray(revision.stages);
    if (!stages.length) throw new Error("replace_future requires stages.");
    nextRoadmap = [...roadmap.slice(0, currentIndex + 1), ...clone(stages)];
  } else {
    throw new Error("Only future-stage revisions are allowed.");
  }

  const record = {
    id: `revision_${Date.now().toString(36)}`,
    type: revision.type,
    source: revision.source || "teacher",
    reason: String(revision.reason || "教师调整后续路线"),
    baseVersion: state.routeVersion,
    nextVersion: state.routeVersion + 1,
    createdAt: new Date().toISOString()
  };
  state.activeRoadmap = nextRoadmap;
  state.routeVersion += 1;
  state.revisions.push(record);
  state.updatedAt = new Date().toISOString();
  routeStates.set(sessionId, state);
  return { routeState: clone(state), revision: clone(record) };
}

export function startTeacherIntervention(sessionId = "default", input = {}) {
  const intervention = {
    id: `intervention_${Date.now().toString(36)}`,
    sessionId,
    status: "active",
    instruction: String(input.instruction || "").trim(),
    scope: input.scope || "next_turn",
    remainingTurns: Math.max(1, Number(input.remainingTurns) || 1),
    holdStage: input.holdStage === true,
    createdAt: new Date().toISOString()
  };
  if (!intervention.instruction) throw new Error("Teacher intervention instruction is required.");
  teacherInterventions.set(sessionId, intervention);
  return clone(intervention);
}

export function getActiveTeacherIntervention(sessionId = "default") {
  const item = teacherInterventions.get(sessionId);
  return item?.status === "active" ? clone(item) : null;
}

export function consumeTeacherIntervention(sessionId = "default") {
  const item = teacherInterventions.get(sessionId);
  if (!item || item.status !== "active") return null;
  item.remainingTurns -= 1;
  if (item.scope === "next_turn" || item.remainingTurns <= 0) {
    item.status = "consumed";
    item.consumedAt = new Date().toISOString();
  }
  teacherInterventions.set(sessionId, item);
  return clone(item);
}

export function clearTeacherIntervention(sessionId = "default") {
  const item = teacherInterventions.get(sessionId);
  if (!item) return null;
  item.status = "cancelled";
  item.cancelledAt = new Date().toISOString();
  teacherInterventions.set(sessionId, item);
  return clone(item);
}

export function saveFinalEvaluation(sessionId = "default", evaluation = null) {
  if (evaluation) finalEvaluations.set(sessionId, clone(evaluation));
  return clone(evaluation);
}

export function getFinalEvaluation(sessionId = "default") {
  return clone(finalEvaluations.get(sessionId) || null);
}

export function getSessionControlSnapshot(sessionId = "default") {
  return {
    teacherIntervention: getActiveTeacherIntervention(sessionId),
    routeState: getSessionRoute(sessionId),
    finalEvaluation: getFinalEvaluation(sessionId)
  };
}

export function resetSessionControl(sessionId = "default") {
  teacherInterventions.delete(sessionId);
  routeStates.delete(sessionId);
  finalEvaluations.delete(sessionId);
  return { ok: true, sessionId };
}
