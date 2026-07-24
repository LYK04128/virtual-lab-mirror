import test from "node:test";
import assert from "node:assert/strict";
import { ConceptPackageRepository } from "../../services/concepts/conceptPackageRepository.js";
import { ConceptRevisionRepository } from "../../services/concepts/conceptRevisionRepository.js";
import { ConceptVersionService } from "../../services/concepts/conceptVersionService.js";
import { ConceptRevisionService } from "../../services/concepts/conceptRevisionService.js";
import { readFixture, tempStore } from "./helpers.mjs";

async function setup() {
  const rootDir = await tempStore();
  const packageRepository = new ConceptPackageRepository({ rootDir });
  const revisionRepository = new ConceptRevisionRepository({ rootDir });
  const versionService = new ConceptVersionService({ packageRepository });
  const revisionService = new ConceptRevisionService({ packageRepository, revisionRepository });
  const conceptPackage = await readFixture("tests/fixtures/contracts/valid/concept-package.valid.json");
  const roadmap = await readFixture("tests/fixtures/contracts/valid/roadmap.valid.json");
  await versionService.importInitial({ experimentId: "plane_mirror", conceptPackage });
  return { rootDir, packageRepository, revisionRepository, versionService, revisionService, conceptPackage, roadmap };
}

function revisionInput(overrides = {}) {
  return {
    experimentId: "plane_mirror",
    revisionType: "clarify_definition",
    teacherComment: "需要明确说明光线实际经过镜面反射后进入眼睛。",
    changes: [
      {
        operation: "update_field",
        targetConceptId: "concept_virtual_image",
        path: "/definition",
        value: "平面镜后的像由进入眼睛的反射光线的反向延长线确定，镜后没有真实光线会聚。",
        reason: "避免把镜后位置理解为真实光线会聚位置"
      }
    ],
    createdBy: { actorType: "teacher", actorId: "teacher_001", displayName: "实验教师" },
    ...overrides
  };
}

test("creates, validates, previews and publishes a concept revision", async () => {
  const { revisionService, versionService, roadmap } = await setup();
  const draft = await revisionService.createRevision(revisionInput());
  assert.equal(draft.status, "draft");
  assert.equal(draft.baseVersion, 1);
  assert.equal(draft.newVersion, 2);

  const validation = await revisionService.validateRevision(draft.proposalId, { roadmap });
  assert.equal(validation.valid, true);
  assert.equal(validation.revision.status, "validated");
  assert.ok(validation.impact.affectedStageIds.includes("stage_explain_mechanism"));

  const preview = await revisionService.previewRevision(draft.proposalId, { roadmap });
  assert.equal(preview.valid, true);
  assert.equal(preview.previewPackage.version, 2);
  assert.equal(preview.diff.hasChanges, true);

  const published = await revisionService.publishRevision(draft.proposalId, { roadmap });
  assert.equal(published.revision.status, "published");
  assert.equal(published.publishedPackage.version, 2);
  assert.equal((await versionService.getPublished("plane_mirror")).version, 2);
  assert.equal((await revisionService.getRevision(draft.proposalId)).status, "published");
  await assert.rejects(() => revisionService.rejectRevision(draft.proposalId, "不再采用"), /cannot be rejected/i);
});

test("rejects no-effect changes and stale base versions", async () => {
  const { revisionService, roadmap } = await setup();
  const noEffect = await revisionService.createRevision(revisionInput({
    changes: [
      {
        operation: "update_field",
        targetConceptId: "concept_virtual_image",
        path: "/definition",
        value: "平面镜后的像由反射光线的反向延长线确定，镜后没有真实光线会聚。",
        reason: "测试无效修改是否被拒绝"
      }
    ]
  }));
  const noEffectResult = await revisionService.previewRevision(noEffect.proposalId, { roadmap });
  assert.equal(noEffectResult.valid, false);
  assert.ok(noEffectResult.errors.some((item) => item.code === "no_effect_change" || item.code === "REVISION_NO_EFFECT"));

  const first = await revisionService.createRevision(revisionInput());
  await revisionService.publishRevision(first.proposalId, { roadmap });
  const stale = await revisionService.createRevision(revisionInput({
    proposalId: "concept_revision_stale",
    baseVersion: 1,
    newVersion: 2,
    teacherComment: "基于旧版本提交的教师修改建议，用于测试并发冲突。"
  }));
  const staleResult = await revisionService.previewRevision(stale.proposalId, { roadmap });
  assert.equal(staleResult.valid, false);
  assert.ok(staleResult.errors.some((item) => item.code === "CONCEPT_VERSION_CONFLICT"));
  await assert.rejects(() => revisionService.publishRevision(stale.proposalId, { roadmap }), /validation failed/i);
});

test("rejects a draft revision with a recorded reason", async () => {
  const { revisionService } = await setup();
  const draft = await revisionService.createRevision(revisionInput());
  const rejected = await revisionService.rejectRevision(draft.proposalId, "教师决定保留原定义");
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.rejectionReason, "教师决定保留原定义");
});
