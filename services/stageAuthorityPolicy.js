export function shouldRouteContractVeto({
  isFinalStage = false,
  routeContractComplete = true,
  tutorCanAdvance = false,
  finalCompletionForce = false
} = {}) {
  if (isFinalStage) return false;
  return routeContractComplete !== true && (tutorCanAdvance === true || finalCompletionForce === true);
}
