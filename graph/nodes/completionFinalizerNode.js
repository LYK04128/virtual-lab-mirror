function getBodyFromOutput(output = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) {
    return output.body || {};
  }
  return output || {};
}

function withBody(output = {}, body = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) {
    return { ...output, body };
  }
  return body;
}

function sanitizeCompletedReport(report = null) {
  if (!report || typeof report !== "object") return report || null;
  const cleaned = { ...report };
  cleaned.remainingConfusions = [];
  if (!cleaned.teacherFeedback || /仍需|尚未|还缺|没有完成|继续/.test(String(cleaned.teacherFeedback))) {
    cleaned.teacherFeedback = "本次实验已完成。学生已经完成主要观察、测量、验证和解释，可以根据报告回顾证据链。";
  }
  return cleaned;
}

function buildReportState({ report = null, sessionStatus = "in_progress", formats = ["html", "json"] } = {}) {
  const ready = Boolean(report) || sessionStatus === "completed";
  return {
    ready,
    generatedAt: ready ? new Date().toISOString() : null,
    formats,
    report: report ? sanitizeCompletedReport(report) : null,
  };
}

function bodyHasCompletionSignal(body = {}) {
  return Boolean(
    body.sessionStatus === "completed" ||
    body.reportState?.ready === true ||
    body.finalReportReady === true ||
    body.exportReady === true ||
    body.experimentReport ||
    body.report
  );
}

function finalStageIndexFromState(state = {}) {
  const roadmap = state.route?.roadmap || state.request?.roadmap || [];
  if (Array.isArray(roadmap) && roadmap.length) return roadmap.length - 1;
  return Number(state.route?.currentStageIndex ?? state.request?.currentStageIndex ?? 0) || 0;
}

export async function completionFinalizerNode(state = {}) {
  const output = state.output || {};
  const body = getBodyFromOutput(output);
  const report = sanitizeCompletedReport(body.experimentReport || body.report || body.reportState?.report || null);
  const completed = bodyHasCompletionSignal({ ...body, experimentReport: report, report });
  const finalStageIndex = finalStageIndexFromState(state);

  if (!completed) {
    return {
      output,
      trace: {
        completionFinalizerNode: {
          status: "ok",
          completed: false,
          reason: "no completion signal",
          timestamp: new Date().toISOString(),
        },
      },
    };
  }

  const reportState = {
    ...buildReportState({ report, sessionStatus: "completed" }),
    ...(body.reportState && typeof body.reportState === "object" ? body.reportState : {}),
    ready: true,
    report,
    formats: body.reportState?.formats || ["html", "json"],
  };

  const stageProgress = {
    ...(body.stageProgress || {}),
    currentStageCompleted: true,
    conclusionReached: true,
    shouldAdvance: false,
    isFinalStage: true,
    experimentCompleted: true,
    reportGenerated: Boolean(reportState.ready),
    sessionStatus: "completed",
    nextStageIndex: finalStageIndex,
    evidence: body.stageProgress?.evidence || "实验已完成，报告已生成。",
  };

  const normalizedBody = {
    ...body,
    ok: body.ok !== false,
    sessionStatus: "completed",
    currentStageIndex: finalStageIndex,
    finalReportReady: true,
    exportReady: true,
    experimentReport: report,
    report,
    reportState,
    stageProgress,
  };

  return {
    output: withBody(output, normalizedBody),
    trace: {
      completionFinalizerNode: {
        status: "ok",
        completed: true,
        finalStageIndex,
        hasReport: Boolean(report),
        timestamp: new Date().toISOString(),
      },
    },
  };
}
