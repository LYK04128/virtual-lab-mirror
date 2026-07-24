import test from "node:test";
import assert from "node:assert/strict";
import { applyRouteRevision, validateRouteRevision } from "../../services/contracts/routeRevisionPolicy.js";
import { validateRoadmap } from "../../services/contracts/roadmapValidator.js";
import { clone, readJson } from "./helpers.mjs";

const roadmap = readJson("tests/fixtures/contracts/valid/roadmap.valid.json");
const revision = readJson("tests/fixtures/contracts/valid/route-revision.valid.json");

test("valid future-route revision passes", () => {
  const result = validateRouteRevision(revision, { roadmap });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
});

test("valid revision applies as a new immutable route version", () => {
  const next = applyRouteRevision(roadmap, revision);
  assert.equal(next.version, 2);
  assert.equal(next.parentVersion, 1);
  assert.ok(next.stages.some((stage) => stage.stageId === "micro_repeat_measurement_001"));
  assert.equal(validateRoadmap(next).valid, true);
  assert.equal(roadmap.version, 1, "original route must not be mutated");
});

test("current stage cannot be modified", () => {
  const value = clone(revision);
  value.operations = [{
    operation: "update_stage",
    targetStageId: "stage_measure",
    changes: { tutorGoal: "changed" },
    reason: "test current-stage protection",
  }];
  const result = validateRouteRevision(value, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "current_stage_protected"));
});

test("completed stage cannot be removed", () => {
  const value = clone(revision);
  value.operations = [{
    operation: "remove_stage",
    targetStageId: "stage_predict",
    reason: "test completed-stage protection",
  }];
  const result = validateRouteRevision(value, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "completed_stage_protected"));
});

test("stale route revision is rejected", () => {
  const value = clone(revision);
  value.baseVersion = 7;
  value.proposedVersion = 8;
  value.publishedVersion = 8;
  const result = validateRouteRevision(value, { roadmap });
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.code === "stale_base_version"));
});
