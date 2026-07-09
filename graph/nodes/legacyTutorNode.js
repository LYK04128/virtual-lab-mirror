export async function legacyTutorNode(state) {
  return {
    output: {
      ok: true,
      reply: "LangGraph 测试节点已成功运行。",
      receivedMessage: state.request?.message || "",
    },

    trace: {
      legacyTutorNode: {
        status: "ok",
        receivedMessage: state.request?.message || "",
        timestamp: new Date().toISOString(),
      },
    },
  };
}