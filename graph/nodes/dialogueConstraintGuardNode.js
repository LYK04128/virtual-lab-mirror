import { assessCompletionContract } from "./routeSlotAssessment.js";

function getBodyFromOutput(output = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) return output.body || {};
  return output || {};
}

function withBody(output = {}, body = {}) {
  if (output && typeof output === "object" && Object.prototype.hasOwnProperty.call(output, "body")) return { ...output, body };
  return body;
}

function stringIncludesAny(source = "", patterns = []) {
  return patterns.some((pattern) => {
    if (!pattern) return false;
    if (pattern instanceof RegExp) return pattern.test(source);
    return source.includes(String(pattern));
  });
}

function sanitizeMeasurementReply(reply = "") {
  let cleaned = String(reply || "");
  cleaned = cleaned.replace(/点击\s*记录(?:当前)?测量/g, "读取 A/B 距离尺的读数并告诉我");
  cleaned = cleaned.replace(/记录当前测量/g, "读取当前工具读数");
  cleaned = cleaned.replace(/系统(?:会|已|将)?自动记录(?:测量)?数据/g, "系统不会自动记录数据");
  cleaned = cleaned.replace(/measurementRecords/g, "你口头报告的测量读数");
  cleaned = cleaned.replace(/可拖动刻度尺/g, "A/B 距离尺");
  cleaned = cleaned.replace(/刻度尺/g, "A/B 距离尺");
  cleaned = cleaned.replace(/通过对齐和记录获得证据/g, "通过拖动 A、B 两端读取距离，并把读数说出来");
  return cleaned;
}

function filterSceneUpdate(sceneUpdate = {}, allowedSceneUpdates = []) {
  if (!sceneUpdate || typeof sceneUpdate !== "object") return {};
  const allowed = new Set(allowedSceneUpdates || []);
  if (!allowed.size) return sceneUpdate;
  const filtered = {};
  for (const [key, value] of Object.entries(sceneUpdate)) {
    if (allowed.has(key)) filtered[key] = value;
  }
  return filtered;
}

function shouldBlockAdvance(body = {}, currentStageRuntime = null, state = {}) {
  const contract = currentStageRuntime?.completionContract;
  const wantsAdvance = Boolean(
    body.stageProgress?.shouldAdvance === true ||
    body.stageProgress?.canAdvance === true ||
    body.stageProgress?.currentStageCompleted === true ||
    body.sessionStatus === "completed" ||
    body.finalReportReady === true ||
    body.exportReady === true
  );
  if (!wantsAdvance || !contract || !Array.isArray(contract.requiredSlots) || contract.requiredSlots.length === 0 || contract.minimumPolicy === "legacy_allowed") {
    return { block: false, assessment: null };
  }
  const assessment = assessCompletionContract({ contract, state, body, includeTutorReply: false });
  return { block: !assessment.complete, assessment };
}

export async function dialogueConstraintGuardNode(state = {}) {
  const output = state.output || {};
  const body = getBodyFromOutput(output);
  const currentStageRuntime = state.route?.currentStageRuntime || state.controller?.currentStageRuntime || null;
  const allowedSceneUpdates = currentStageRuntime?.allowedSceneUpdates || [];
  const originalSceneUpdate = body.sceneUpdate || {};
  const filteredSceneUpdate = filterSceneUpdate(originalSceneUpdate, allowedSceneUpdates);
  const removedSceneUpdates = Object.keys(originalSceneUpdate).filter((key) => !(key in filteredSceneUpdate));
  const originalReply = body.reply || "";
  const cleanedReply = sanitizeMeasurementReply(originalReply);

  const illegalMeasurementLanguage = stringIncludesAny(originalReply, [
    "measurementRecords",
    "记录当前测量",
    "点击记录",
    "可拖动刻度尺",
    "系统自动记录",
    "通过对齐和记录获得证据"
  ]);

  const { block, assessment } = shouldBlockAdvance(body, currentStageRuntime, state);
  let nextBody = {
    ...body,
    reply: cleanedReply,
    sceneUpdate: filteredSceneUpdate,
    routeConstrainedDialogue: {
      currentStageId: currentStageRuntime?.stageId || null,
      currentStageTitle: currentStageRuntime?.title || null,
      allowedTutorMoves: currentStageRuntime?.allowedTutorMoves || [],
      forbiddenTutorMoves: currentStageRuntime?.forbiddenTutorMoves || [],
      evidenceSlots: currentStageRuntime?.evidenceSlots || [],
      conceptSlots: currentStageRuntime?.conceptSlots || [],
      completionContract: currentStageRuntime?.completionContract || null
    }
  };

  if (block) {
    nextBody = {
      ...nextBody,
      reply: body.reply || "",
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
      stageProgress: {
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
      }
    };
  }

  return {
    output: withBody(output, nextBody),
    trace: {
      dialogueConstraintGuardNode: {
        status: "ok",
        hasCurrentStageRuntime: Boolean(currentStageRuntime),
        currentStageId: currentStageRuntime?.stageId || null,
        removedSceneUpdates,
        measurementLanguageSanitized: illegalMeasurementLanguage,
        advanceBlockedByContract: block,
        missingSlots: assessment?.missingSlots || [],
        timestamp: new Date().toISOString()
      }
    }
  };
}
