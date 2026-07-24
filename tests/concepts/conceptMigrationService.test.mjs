import test from "node:test";
import assert from "node:assert/strict";
import { migrateLegacyConceptPackage } from "../../services/concepts/conceptMigrationService.js";
import { validateConceptPackage } from "../../services/concepts/conceptPackageValidator.js";

test("migrates a legacy core concept package without overwriting source shape", () => {
  const legacy = {
    experimentTitle: "平面镜成像实验",
    coreConcepts: [
      {
        id: "concept_1",
        name: "物像等距",
        definition: "平面镜成像时物距与像距相等。",
        studentShouldMaster: "学生能够用两组测量数据说明物距与像距关系。",
        platformSupportedIndicators: ["两组物距和像距读数近似相等"],
        commonMisconceptions: ["一次读数就能证明规律"]
      }
    ]
  };
  const before = JSON.stringify(legacy);
  const migrated = migrateLegacyConceptPackage(legacy, {
    experimentId: "plane_mirror",
    createdBy: { actorType: "teacher", actorId: "teacher_001" },
    now: "2026-07-24T00:00:00.000Z"
  });
  assert.equal(JSON.stringify(legacy), before);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.status, "published");
  assert.equal(migrated.concepts[0].conceptId, "concept_1");
  assert.equal(validateConceptPackage(migrated).valid, true);
});
