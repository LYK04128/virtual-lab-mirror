import { assessCompletionContract } from "./routeSlotAssessment.js";

function getBodyFromOutput(output = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) return output.body || {};
  return output || {};
}

function withBody(output = {}, body = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) return { ...output, body };
  return body;
}

function hasCompletionSignal(body = {}) {
  return Boolean(
    body.sessionStatus === "completed" ||
    body.stageProgress?.sessionStatus === "completed" ||
    body.stageProgress?.experimentCompleted === true ||
    body.finalReportReady === true ||
    body.exportReady === true ||
    body.experimentReport ||
    body.report ||
    body.reportState?.ready === true
  );
}

export async function completionGuardNode(state = {}) {
  const output = state.output || {};
  const body = getBodyFromOutput(output);
  const currentStageRuntime = state.route?.currentStageRuntime || state.controller?.currentStageRuntime || null;
  const contract = currentStageRuntime?.completionContract || null;
  const shouldCheck = hasCompletionSignal(body) || body.stageProgress?.shouldAdvance === true || body.stageProgress?.canAdvance === true;

  if (!shouldCheck || !contract || !Array.isArray(contract.requiredSlots) || contract.requiredSlots.length === 0 || contract.minimumPolicy === "legacy_allowed") {
    return {
      output,
      trace: {
        completionGuardNode: {
          status: "ok",
          checked: false,
          reason: !shouldCheck ? "no completion candidate" : "no route contract",
          timestamp: new Date().toISOString()
        }
      }
    };
  }

  const assessment = assessCompletionContract({ contract, state, body, includeTutorReply: false });
  if (assessment.complete) {
    return {
      output,
      trace: {
        completionGuardNode: {
          status: "ok",
          checked: true,
          passed: true,
          contractType: contract.contractType,
          satisfiedSlots: assessment.satisfiedSlots,
          timestamp: new Date().toISOString()
        }
      }
    };
  }

  const stageProgress = {
    ...(body.stageProgress || {}),
    currentStageCompleted: false,
    conclusionReached: false,
    shouldAdvance: false,
    canAdvance: false,
    experimentCompleted: false,
    reportGenerated: false,
    sessionStatus: "in_progress",
    missingRequirements: assessment.missingSlots,
    evidence: "当前阶段还需要继续完成本步操作、观察或解释。"
  };

  const guardedBody = {
    ...body,
    sessionStatus: "in_progress",
    finalReportReady: false,
    exportReady: false,
    experimentReport: null,
    report: null,
    reportState: {
      ...(body.reportState || {}),
      ready: false,
      report: null
    },
    stageProgress,
    reply: body.reply || ""
  };

  return {
    output: withBody(output, guardedBody),
    trace: {
      completionGuardNode: {
        status: "ok",
        checked: true,
        passed: false,
        contractType: contract.contractType,
        missingSlots: assessment.missingSlots,
        timestamp: new Date().toISOString()
      }
    }
  };
}
