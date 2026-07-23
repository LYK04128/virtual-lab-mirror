import { physicsRules } from "./physicsRules.js";
import { affordanceManifest } from "./affordanceManifest.js";
import { measurementToolContract } from "./measurementToolContract.js";
import { buildCompletionContract } from "./completionContracts.js";

export const planeMirrorAdapter = {
  experimentType: "plane_mirror",
  physicsRules,
  affordanceManifest,
  measurementToolContract,
  buildCompletionContract
};

export function getExperimentAdapter(_experimentType = "plane_mirror") {
  return planeMirrorAdapter;
}
