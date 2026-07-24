import test from "node:test";
import assert from "node:assert/strict";
import { diffConceptPackages } from "../../services/concepts/conceptDiffService.js";
import { analyzeConceptRouteImpact } from "../../services/concepts/conceptRouteImpactAnalyzer.js";
import { clone, readFixture } from "./helpers.mjs";

test("diff and route impact identify affected stages", async () => {
  const before = await readFixture("tests/fixtures/contracts/valid/concept-package.valid.json");
  const roadmap = await readFixture("tests/fixtures/contracts/valid/roadmap.valid.json");
  const after = clone(before);
  after.version = 2;
  after.parentVersion = 1;
  after.concepts.find((item) => item.conceptId === "concept_virtual_image").definition =
    "平面镜后的像由进入眼睛的反射光线的反向延长线确定，镜后没有真实光线会聚。";
  const diff = diffConceptPackages(before, after);
  const impact = analyzeConceptRouteImpact({ beforePackage: before, afterPackage: after, diff, roadmap });
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.changedConceptIds, ["concept_virtual_image"]);
  assert.equal(impact.requiresRoadmapReview, true);
  assert.ok(impact.affectedStageIds.includes("stage_probe"));
  assert.ok(impact.affectedStageIds.includes("stage_explain_mechanism"));
  assert.equal(impact.activeSessionPolicy.autoApplyToRunningSessions, false);
});
