import { runLegacyTutorLogic } from "../../services/legacyTutorLogic.js";

export async function legacyTutorNode(state) {
  const request = state.request || {};

  if (request.__graphTestOnly) {
    return {
      output: {
        ok: true,
        reply: "LangGraph 测试节点已成功运行。",
        receivedMessage: request.message || request.studentMessage || ""
      },
      trace: {
        legacyTutorNode: {
          status: "ok",
          mode: "graph-test-only",
          receivedMessage: request.message || request.studentMessage || "",
          timestamp: new Date().toISOString()
        }
      }
    };
  }

  const startedAt = Date.now();
  // Phase 1.6 shadow mode: pass compiled route/runtime state into the legacy tutor.
  // The legacy tutor still writes the student-facing reply, but it can now use
  // currentStageRuntime / dialoguePolicy / measurementToolContract as internal
  // model guidance instead of exposing those structures to the learner.
  const enrichedRequest = {
    ...request,
    executableRoadmap: state.route?.executableRoadmap || request.executableRoadmap || [],
    currentStageRuntime: state.route?.currentStageRuntime || request.currentStageRuntime || null,
    dialoguePolicy: state.dialogue?.policy || request.dialoguePolicy || null,
    measurementToolContract: state.measurementToolContract || request.measurementToolContract || null,
    routeConstrainedDialogue: Boolean(state.route?.currentStageRuntime || request.routeConstrainedDialogue),
    conceptPackage: state.concept?.conceptPackage || request.conceptPackage || request.conceptStrategy || request.confirmedConceptStrategy || null,
    experimentAdapter: state.experimentAdapter || request.experimentAdapter || null
  };
  const output = await runLegacyTutorLogic(enrichedRequest);

  return {
    output,
    trace: {
      legacyTutorNode: {
        status: "ok",
        mode: "legacy-tutor-logic-with-shadow-route-guidance",
        routeContextPassed: Boolean(enrichedRequest.currentStageRuntime),
        statusCode: output?.statusCode || 200,
        elapsedMs: Date.now() - startedAt,
        timestamp: new Date().toISOString()
      }
    }
  };
}
