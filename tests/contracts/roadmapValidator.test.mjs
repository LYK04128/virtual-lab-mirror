import test from "node:test";
import assert from "node:assert/strict";
import { validateRoadmap } from "../../services/contracts/roadmapValidator.js";
import { clone, readJson } from "./helpers.mjs";

const validRoadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");

test("valid plane-mirror roadmap passes semantic validation", () => {
  const result = validateRoadmap(validRoadmap);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test("duplicate stage IDs are rejected", () => {
  const roadmap = clone(validRoadmap);
  roadmap.stages[1].stageId = roadmap.stages[0].stageId;
  const result = validateRoadmap(roadmap);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "duplicate_stage_id"));
});

test("cyclic route is rejected", () => {
  const roadmap = clone(validRoadmap);
  roadmap.edges.push({
    edgeId: "edge_cycle_back",
    fromStageId: roadmap.finalStageId,
    toStageId: roadmap.stages[0].stageId,
    relation: "sequential",
    reason: "test cycle",
    requiredOutputIds: ["evidence_integrated_conclusion"],
  });
  const result = validateRoadmap(roadmap);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "route_cycle"));
});

test("edge output must be produced by its source stage", () => {
  const roadmap = clone(validRoadmap);
  roadmap.edges[0].requiredOutputIds = ["evidence_does_not_exist"];
  const result = validateRoadmap(roadmap);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "unknown_required_output"));
});

test("concept references are checked when a concept package is supplied", () => {
  const conceptPackage = readJson("tests/fixtures/contracts/valid/concept-package.valid.json");
  const result = validateRoadmap(validRoadmap, { conceptPackage });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "unknown_required_concept" && item.message.includes("concept_mirror_symmetry")));
});
