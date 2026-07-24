import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConceptPackageRepository } from "../services/concepts/conceptPackageRepository.js";
import { ConceptRevisionRepository } from "../services/concepts/conceptRevisionRepository.js";
import { ConceptVersionService } from "../services/concepts/conceptVersionService.js";
import { ConceptRevisionService } from "../services/concepts/conceptRevisionService.js";

// 将 ES Module URL 转为真实本地路径。
// 兼容 Windows 盘符、中文目录、空格和百分号编码。
const scriptFile = fileURLToPath(import.meta.url);
const scriptDir = path.dirname(scriptFile);
const projectRoot = path.resolve(scriptDir, "..");

async function readProjectJson(...segments) {
  const filePath = path.join(projectRoot, ...segments);
  const raw = await fs.readFile(filePath, "utf8");

  // 兼容 PowerShell 或部分 Windows 编辑器产生的 UTF-8 BOM。
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

async function main() {
  const rootDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "virtual-lab-concept-smoke-")
  );

  try {
    const conceptPackage = await readProjectJson(
      "tests",
      "fixtures",
      "contracts",
      "valid",
      "concept-package.valid.json"
    );

    const roadmap = await readProjectJson(
      "tests",
      "fixtures",
      "contracts",
      "valid",
      "roadmap.valid.json"
    );

    const packageRepository = new ConceptPackageRepository({
      rootDir,
    });

    const revisionRepository = new ConceptRevisionRepository({
      rootDir,
    });

    const versions = new ConceptVersionService({
      packageRepository,
    });

    const revisions = new ConceptRevisionService({
      packageRepository,
      revisionRepository,
    });

    // 1. 初始化概念包版本 1
    await versions.importInitial({
      experimentId: "plane_mirror",
      conceptPackage,
    });

    // 2. 创建教师修改建议草稿
    const draft = await revisions.createRevision({
      experimentId: "plane_mirror",
      revisionType: "clarify_definition",

      teacherComment:
        "补充光经镜面反射进入眼睛的实验解释。",

      changes: [
        {
          operation: "update_field",
          targetConceptId: "concept_virtual_image",
          path: "/definition",

          value:
            "来自物体的光经平面镜反射后进入眼睛，人眼沿反射光方向反向判断镜后虚像的位置。",

          reason:
            "使定义与实验光路观察保持一致。",
        },
      ],

      createdBy: {
        actorType: "teacher",
        actorId: "teacher_001",
      },
    });

    // 3. 生成前后对照与路线影响预览
    const preview = await revisions.previewRevision(
      draft.proposalId,
      {
        roadmap,
      }
    );

    // 4. 发布新版本
    const published = await revisions.publishRevision(
      draft.proposalId,
      {
        roadmap,
      }
    );

    const result = {
      ok: true,
      store: rootDir,
      proposalId: draft.proposalId,
      previewValid: preview.valid,
      publishedVersion: published.publishedPackage.version,
      routeReviewRequired:
        published.impact.requiresRoadmapReview,
      activeSessionAutoApply:
        published.impact.activeSessionPolicy
          .autoApplyToRunningSessions,
    };

    console.log(JSON.stringify(result, null, 2));

    if (!result.previewValid) {
      throw new Error("概念修改预览未通过校验。");
    }

    if (result.publishedVersion !== 2) {
      throw new Error(
        `预期发布版本为 2，实际为 ${result.publishedVersion}。`
      );
    }

    if (result.activeSessionAutoApply !== false) {
      throw new Error(
        "概念修改不应自动应用到正在运行的实验会话。"
      );
    }

    console.log("Concept revision smoke test passed.");
  } finally {
    // Smoke Test 使用临时仓库，执行结束后自动清理。
    await fs.rm(rootDir, {
      recursive: true,
      force: true,
    });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});