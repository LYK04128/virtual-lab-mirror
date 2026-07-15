let legacyTutorLogicRunner = null;

export function setLegacyTutorLogic(runner) {
  if (typeof runner !== "function") {
    throw new TypeError("setLegacyTutorLogic expects a function.");
  }
  legacyTutorLogicRunner = runner;
}

export async function runLegacyTutorLogic(requestBody = {}) {
  if (!legacyTutorLogicRunner) {
    throw new Error("Legacy tutor logic has not been registered. Make sure server.js calls setLegacyTutorLogic before handling /api/tutor.");
  }
  return await legacyTutorLogicRunner(requestBody);
}
