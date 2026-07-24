import test from "node:test";
import assert from "node:assert/strict";
import { createMicroStage, listMicroStageTemplates, validateMicroStage } from "../../services/contracts/microStageFactory.js";
import { readJson } from "./helpers.mjs";

const roadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");

test("all published micro-stage templates generate valid contracts", () => {
  for (const templateId of listMicroStageTemplates()) {
    const stage = createMicroStage(templateId, {
      insertedAfterStageId: "stage_measure",
      returnToStageId: "stage_probe",
      targetConceptIds: ["concept_equal_distance"],
      createdBy: { actorType: "teacher", actorId: "teacher_001" },
      idSuffix: `test_${templateId}`,
    });
    const result = validateMicroStage(stage, { roadmap });
    assert.equal(result.valid, true, `${templateId}: ${JSON.stringify(result.errors)}`);
    assert.equal(stage.temporary, true);
    assert.equal(stage.lifecycle.restoreOriginalRouteAfterCompletion, true);
  }
});

test("unknown template is rejected", () => {
  assert.throws(() => createMicroStage("unknown_template", {}), /Unknown micro-stage template/);
});

test("unknown return stage is rejected", () => {
  const stage = createMicroStage("repeat_measurement", {
    insertedAfterStageId: "stage_measure",
    returnToStageId: "missing_stage",
    targetConceptIds: ["concept_equal_distance"],
    createdBy: { actorType: "teacher", actorId: "teacher_001" },
    idSuffix: "invalid_return",
  });
  const result = validateMicroStage(stage, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "unknown_return_stage"));
});
