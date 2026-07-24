import test from "node:test";
import assert from "node:assert/strict";
import { validateConceptRevision } from "../../services/contracts/conceptRevisionValidator.js";
import { clone, readJson } from "./helpers.mjs";

const conceptPackage = readJson("tests/fixtures/contracts/valid/concept-package.valid.json");
const roadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");
const validRevision = readJson("tests/fixtures/contracts/valid/concept-revision.valid.json");

test("valid concept revision passes and reports affected stages", () => {
  const result = validateConceptRevision(validRevision, { conceptPackage, roadmap });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.ok(result.affectedStages.some((item) => item.stageId === "stage_explain_mechanism"));
});

test("no-effect field update is rejected", () => {
  const revision = clone(validRevision);
  revision.changes[0].value = conceptPackage.concepts.find((item) => item.conceptId === "concept_virtual_image").definition;
  const result = validateConceptRevision(revision, { conceptPackage, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "no_effect_change"));
});

test("required concept cannot be removed", () => {
  const revision = clone(validRevision);
  revision.revisionType = "remove_concept";
  revision.targetConceptIds = ["concept_virtual_image"];
  revision.changes = [{
    operation: "remove_concept",
    targetConceptId: "concept_virtual_image",
    reason: "test removal",
  }];
  const result = validateConceptRevision(revision, { conceptPackage, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "remove_required_concept"));
  assert.ok(result.errors.some((item) => item.code === "roadmap_reference_would_break"));
});

test("stale base version is rejected", () => {
  const revision = clone(validRevision);
  revision.baseVersion = 9;
  revision.newVersion = 10;
  const result = validateConceptRevision(revision, { conceptPackage, roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "stale_base_version"));
});
