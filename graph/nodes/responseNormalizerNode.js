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

function normalizeBody(body = {}) {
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
    debug: body.debug || {},
    ...body,
    sessionStatus: ready ? "completed" : (body.sessionStatus || "in_progress"),
    finalReportReady: ready,
    exportReady: ready,
    experimentReport: report,
    report,
    reportState,
  };
}

export async function responseNormalizerNode(state = {}) {
  const output = state.output || {};
  const body = normalizeBody(getBodyFromOutput(output));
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
