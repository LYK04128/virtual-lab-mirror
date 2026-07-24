import test from "node:test";
import assert from "node:assert/strict";
import { registerConceptRevisionApi } from "../../services/concepts/conceptApi.js";
import { fakeResponse, readFixture, tempStore } from "./helpers.mjs";

function fakeApp() {
  const routes = new Map();
  return {
    routes,
    get(path, handler) { routes.set(`GET ${path}`, handler); },
    post(path, handler) { routes.set(`POST ${path}`, handler); }
  };
}

test("registers additive concept APIs and completes an import/revision preview flow", async () => {
  const rootDir = await tempStore();
  const app = fakeApp();
  registerConceptRevisionApi(app, { rootDir });
  assert.ok(app.routes.has("GET /api/concepts/packages/:experimentId"));
  assert.ok(app.routes.has("POST /api/concepts/revisions/:proposalId/publish"));

  const conceptPackage = await readFixture("tests/fixtures/contracts/valid/concept-package.valid.json");
  const importRes = fakeResponse();
  await app.routes.get("POST /api/concepts/packages/:experimentId/import")({
    params: { experimentId: "plane_mirror" },
    body: { conceptPackage }
  }, importRes);
  assert.equal(importRes.statusCode, 201);
  assert.equal(importRes.payload.ok, true);

  const createRes = fakeResponse();
  await app.routes.get("POST /api/concepts/revisions")({
    params: {}, query: {},
    body: {
      experimentId: "plane_mirror",
      revisionType: "clarify_definition",
      teacherComment: "教师建议把反射光进入眼睛的过程写得更明确。",
      changes: [
        {
          operation: "update_field",
          targetConceptId: "concept_virtual_image",
          path: "/definition",
          value: "来自物体的光经平面镜反射后进入眼睛，人眼沿反射光方向反向判断像的位置。",
          reason: "从实验光路角度补充虚像形成机制"
        }
      ],
      createdBy: { actorType: "teacher", actorId: "teacher_001" }
    }
  }, createRes);
  assert.equal(createRes.statusCode, 201);
  const proposalId = createRes.payload.data.proposalId;

  const previewRes = fakeResponse();
  await app.routes.get("POST /api/concepts/revisions/:proposalId/preview")({
    params: { proposalId }, query: {}, body: {}
  }, previewRes);
  assert.equal(previewRes.payload.ok, true);
  assert.equal(previewRes.payload.data.valid, true);
  assert.equal(previewRes.payload.data.previewPackage.version, 2);
});
