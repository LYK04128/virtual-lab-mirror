import { StateGraph, START, END } from "@langchain/langgraph";
import { TutorGraphState } from "./state.js";
import { contextBuilderNode } from "./nodes/contextBuilderNode.js";
import { legacyTutorNode } from "./nodes/legacyTutorNode.js";
import { completionFinalizerNode } from "./nodes/completionFinalizerNode.js";
import { responseNormalizerNode } from "./nodes/responseNormalizerNode.js";

const workflow = new StateGraph(TutorGraphState)
  .addNode("contextBuilder", contextBuilderNode)
  .addNode("legacyTutor", legacyTutorNode)
  .addNode("completionFinalizer", completionFinalizerNode)
  .addNode("responseNormalizer", responseNormalizerNode)
  .addEdge(START, "contextBuilder")
  .addEdge("contextBuilder", "legacyTutor")
  .addEdge("legacyTutor", "completionFinalizer")
  .addEdge("completionFinalizer", "responseNormalizer")
  .addEdge("responseNormalizer", END);

const tutorGraph = workflow.compile();

export async function invokeTutorGraph(inputState = {}) {
  return await tutorGraph.invoke(inputState);
}
