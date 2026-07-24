import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConceptPackageRepository } from "../services/concepts/conceptPackageRepository.js";
import { ConceptRevisionRepository } from "../services/concepts/conceptRevisionRepository.js";
import { ConceptVersionService } from "../services/concepts/conceptVersionService.js";
import { ConceptRevisionService } from "../services/concepts/conceptRevisionService.js";

const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "virtual-lab-concept-smoke-"));
const fixtureRoot = path.resolve(new URL("..", import.meta.url).pathname);
const conceptPackage = JSON.parse(await fs.readFile(path.join(fixtureRoot, "tests/fixtures/contracts/valid/concept-package.valid.json"), "utf8"));
const roadmap = JSON.parse(await fs.readFile(path.join(fixtureRoot, "tests/fixtures/contracts/valid/roadmap.valid.json"), "utf8"));
const packageRepository = new ConceptPackageRepository({ rootDir });
const revisionRepository = new ConceptRevisionRepository({ rootDir });
const versions = new ConceptVersionService({ packageRepository });
const revisions = new ConceptRevisionService({ packageRepository, revisionRepository });
await versions.importInitial({ experimentId: "plane_mirror", conceptPackage });
const draft = await revisions.createRevision({
  experimentId: "plane_mirror",
  revisionType: "clarify_definition",
  teacherComment: "补充光经镜面反射进入眼睛的实验解释。",
  changes: [{
    operation: "update_field",
    targetConceptId: "concept_virtual_image",
    path: "/definition",
    value: "来自物体的光经平面镜反射后进入眼睛，人眼沿反射光方向反向判断镜后虚像的位置。",
    reason: "使定义与实验光路观察保持一致"
  }],
  createdBy: { actorType: "teacher", actorId: "teacher_001" }
});
const preview = await revisions.previewRevision(draft.proposalId, { roadmap });
const published = await revisions.publishRevision(draft.proposalId, { roadmap });
console.log(JSON.stringify({
  ok: true,
  store: rootDir,
  proposalId: draft.proposalId,
  previewValid: preview.valid,
  publishedVersion: published.publishedPackage.version,
  routeReviewRequired: published.impact.requiresRoadmapReview,
  activeSessionAutoApply: published.impact.activeSessionPolicy.autoApplyToRunningSessions
}, null, 2));
