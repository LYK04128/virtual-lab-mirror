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
  const output = await runLegacyTutorLogic(request);

  return {
    output,
    trace: {
      legacyTutorNode: {
        status: "ok",
        mode: "legacy-tutor-logic",
        statusCode: output?.statusCode || 200,
        elapsedMs: Date.now() - startedAt,
        timestamp: new Date().toISOString()
      }
    }
  };
}
