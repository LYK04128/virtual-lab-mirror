function getBodyFromOutput(output = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) {
    return output.body || {};
  }
  return output || {};
}

function getStatusCode(output = {}) {
  const statusCode = Number(output?.statusCode || output?.status || 200);
  return Number.isFinite(statusCode) ? statusCode : 200;
}

function sanitizeCompletedReport(report = null) {
  if (!report || typeof report !== "object") return report || null;
  const cleaned = { ...report };
  if (cleaned.remainingConfusions && Array.isArray(cleaned.remainingConfusions) && (cleaned.sessionStatus === "completed" || cleaned.teacherFeedback?.includes("完成"))) {
    cleaned.remainingConfusions = [];
  }
  return cleaned;
}

function summarizeCurrentStageRuntime(runtime = null) {
  if (!runtime || typeof runtime !== "object") return null;
  return {
    stageId: runtime.stageId || null,
    stageIndex: runtime.stageIndex ?? null,
    title: runtime.title || null,
    inquiryStageKind: runtime.inquiryStageKind || null,
    studentVisibleStage: runtime.studentVisibleStage || null,
    tutorGuidanceStage: runtime.tutorGuidanceStage ? {
      targetConcepts: runtime.tutorGuidanceStage.targetConcepts || [],
      tutorMoves: runtime.tutorGuidanceStage.tutorMoves || runtime.tutorGuidanceStage.allowedTutorMoves || [],
      forbiddenTutorMoves: runtime.tutorGuidanceStage.forbiddenTutorMoves || []
    } : null,
    assessmentStage: runtime.assessmentStage ? {
      evidenceSlots: runtime.assessmentStage.evidenceSlots || [],
      conceptSlots: runtime.assessmentStage.conceptSlots || [],
      completionContract: runtime.assessmentStage.completionContract || null,
      hiddenFromStudent: true
    } : null,
    allowedSceneUpdates: runtime.allowedSceneUpdates || [],
    requiredMaterials: runtime.requiredMaterials || []
  };
}

function buildLangGraphDebug(state = {}) {
  const trace = state.trace || {};
  const currentStageRuntime = state.route?.currentStageRuntime || state.controller?.currentStageRuntime || null;
  return {
    graphMode: "phase1_6_compiled_context_legacy_reply",
    activeNodes: ["contextBuilder", "conceptTaskCompiler", "legacyTutor", "completionFinalizer", "responseNormalizer"],
    inactiveSafetyNodes: ["dialogueConstraintGuard", "completionGuard"],
    hardRouteGatingEnabled: false,
    routeVersion: state.route?.routeVersion || state.request?.routeVersion || 1,
    executableRoadmapCount: Array.isArray(state.route?.executableRoadmap) ? state.route.executableRoadmap.length : 0,
    currentStageRuntime: summarizeCurrentStageRuntime(currentStageRuntime),
    traceKeys: Object.keys(trace)
  };
}

function normalizeBody(body = {}, state = {}) {
  const report = sanitizeCompletedReport(body.experimentReport || body.report || body.reportState?.report || null);
  const ready = Boolean(
    report ||
    body.sessionStatus === "completed" ||
    body.reportState?.ready === true ||
    body.finalReportReady === true ||
    body.exportReady === true
  );
  const reportState = {
    ...(body.reportState && typeof body.reportState === "object" ? body.reportState : {}),
    ready,
    generatedAt: body.reportState?.generatedAt || (ready ? new Date().toISOString() : null),
    formats: body.reportState?.formats || ["html", "json"],
    report,
  };
  return {
    ok: body.ok !== false,
    reply: body.reply || "",
    sceneUpdate: body.sceneUpdate || {},
    stageProgress: body.stageProgress || null,
    currentStageIndex: body.currentStageIndex,
    roadmap: body.roadmap,
    sessionStatus: ready ? "completed" : (body.sessionStatus || "in_progress"),
    finalReportReady: ready,
    exportReady: ready,
    experimentReport: report,
    report,
    reportState,
    debug: {
      ...(body.debug || {}),
      langGraph: buildLangGraphDebug(state)
    },
    ...body,
    sessionStatus: ready ? "completed" : (body.sessionStatus || "in_progress"),
    finalReportReady: ready,
    exportReady: ready,
    experimentReport: report,
    report,
    reportState,
    debug: {
      ...(body.debug || {}),
      langGraph: buildLangGraphDebug(state)
    },
  };
}

export async function responseNormalizerNode(state = {}) {
  const output = state.output || {};
  const body = normalizeBody(getBodyFromOutput(output), state);
  const statusCode = getStatusCode(output);

  return {
    output: {
      statusCode,
      body,
    },
    trace: {
      responseNormalizerNode: {
        status: "ok",
        statusCode,
        sessionStatus: body.sessionStatus,
        reportReady: Boolean(body.reportState?.ready),
        timestamp: new Date().toISOString(),
      },
    },
  };
}
