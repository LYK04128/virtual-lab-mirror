import { StateGraph, START, END } from "@langchain/langgraph";
import { TutorGraphState } from "./state.js";
import { contextBuilderNode } from "./nodes/contextBuilderNode.js";
import { legacyTutorNode } from "./nodes/legacyTutorNode.js";
import { conceptTaskCompilerNode } from "./nodes/conceptTaskCompilerNode.js";
import { completionFinalizerNode } from "./nodes/completionFinalizerNode.js";
import { responseNormalizerNode } from "./nodes/responseNormalizerNode.js";

// LangGraph Phase 1.6：稳定对话链路 + 非侵入式路线编译。
// conceptTaskCompiler 只把路线、器材、实验 adapter 编译成结构化运行状态，供后续节点和 debug 使用；
// 不启用 dialogueConstraintGuard / completionGuard，避免再次用硬门控覆盖 AI 导师回复。
const workflow = new StateGraph(TutorGraphState)
  .addNode("contextBuilder", contextBuilderNode)
  .addNode("conceptTaskCompiler", conceptTaskCompilerNode)
  .addNode("legacyTutor", legacyTutorNode)
  .addNode("completionFinalizer", completionFinalizerNode)
  .addNode("responseNormalizer", responseNormalizerNode)
  .addEdge(START, "contextBuilder")
  .addEdge("contextBuilder", "conceptTaskCompiler")
  .addEdge("conceptTaskCompiler", "legacyTutor")
  .addEdge("legacyTutor", "completionFinalizer")
  .addEdge("completionFinalizer", "responseNormalizer")
  .addEdge("responseNormalizer", END);

const tutorGraph = workflow.compile();

export async function invokeTutorGraph(inputState = {}) {
  return await tutorGraph.invoke(inputState);
}
