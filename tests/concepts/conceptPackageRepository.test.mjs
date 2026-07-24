import test from "node:test";
import assert from "node:assert/strict";
import { ConceptPackageRepository } from "../../services/concepts/conceptPackageRepository.js";
import { ConceptVersionService } from "../../services/concepts/conceptVersionService.js";
import { clone, readFixture, tempStore } from "./helpers.mjs";

test("stores immutable versions and restores history as a new version", async () => {
  const rootDir = await tempStore();
  const repository = new ConceptPackageRepository({ rootDir });
  const service = new ConceptVersionService({ packageRepository: repository });
  const v1 = await readFixture("tests/fixtures/contracts/valid/concept-package.valid.json");
  await service.importInitial({ experimentId: "plane_mirror", conceptPackage: v1 });
  assert.equal((await service.getPublished("plane_mirror")).version, 1);
  await assert.rejects(() => service.importInitial({ experimentId: "plane_mirror", conceptPackage: v1 }), /already initialized/i);

  const v2 = clone(v1);
  v2.version = 2;
  v2.parentVersion = 1;
  v2.createdAt = "2026-07-24T01:00:00Z";
  v2.validatedAt = "2026-07-24T01:01:00Z";
  v2.publishedAt = "2026-07-24T01:02:00Z";
  v2.concepts[0].learningGoal = "学生能够使用三组数据比较物距与像距关系。";
  await repository.saveVersion(v2, { setCurrent: true });
  assert.equal((await service.getPublished("plane_mirror")).version, 2);
  await assert.rejects(() => repository.saveVersion(v2), /already exists/i);

  const restored = await service.restoreVersion({
    experimentId: "plane_mirror",
    version: 1,
    createdBy: { actorType: "teacher", actorId: "teacher_001" },
    reason: "恢复第一版概念表述"
  });
  assert.equal(restored.version, 3);
  assert.equal(restored.metadata.restoredFromVersion, 1);
  assert.equal((await service.listVersions("plane_mirror")).length, 3);
});
