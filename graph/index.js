import { StateGraph, START, END } from "@langchain/langgraph";
import { TutorGraphState } from "./state.js";
import { legacyTutorNode } from "./nodes/legacyTutorNode.js";

const workflow = new StateGraph(TutorGraphState)
  .addNode("legacyTutor", legacyTutorNode)
  .addEdge(START, "legacyTutor")
  .addEdge("legacyTutor", END);

const tutorGraph = workflow.compile();

export async function invokeTutorGraph(inputState = {}) {
  return await tutorGraph.invoke(inputState);
}