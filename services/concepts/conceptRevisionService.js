import crypto from "node:crypto";
import { validateConceptRevision } from "../contracts/conceptRevisionValidator.js";
import { validateContract } from "../contracts/contractValidator.js";
import { ConceptPackageRepository } from "./conceptPackageRepository.js";
import { ConceptRevisionRepository } from "./conceptRevisionRepository.js";
import { validateConceptPackage } from "./conceptPackageValidator.js";
import { applyConceptRevision } from "./conceptRevisionApplier.js";
import { diffConceptPackages } from "./conceptDiffService.js";
import { analyzeConceptRouteImpact } from "./conceptRouteImpactAnalyzer.js";
import { ConceptServiceError } from "./errors.js";

const experimentLocks = new Map();

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function issueToString(item) {
  if (typeof item === "string") return item;
  return [item?.code, item?.path, item?.message].filter(Boolean).join(" | ");
}

function revisionId() {
  return `concept_revision_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`.toLowerCase();
}

function inferTargetConceptIds(changes = []) {
  const ids = [];
  for (const change of changes) {
    if (change.targetConceptId) ids.push(change.targetConceptId);
    for (const id of change.sourceConceptIds || []) ids.push(id);
    if (change.operation === "add_concept" && change.value?.conceptId) ids.push(change.value.conceptId);
  }
  return [...new Set(ids)];
}

async function withExperimentLock(experimentId, work) {
  const previous = experimentLocks.get(experimentId) || Promise.resolve();
  const current = previous.catch(() => undefined).then(work);
  experimentLocks.set(experimentId, current);
  try {
    return await current;
  } finally {
    if (experimentLocks.get(experimentId) === current) experimentLocks.delete(experimentId);
  }
}

export class ConceptRevisionService {
  constructor(options = {}) {
    this.packageRepository = options.packageRepository || new ConceptPackageRepository(options);
    this.revisionRepository = options.revisionRepository || new ConceptRevisionRepository(options);
    this.experimentAdapter = options.experimentAdapter || null;
  }

  async initialize() {
    await this.packageRepository.initialize();
    await this.revisionRepository.initialize();
    return this;
  }

  async createRevision(input = {}) {
    await this.initialize();
    const experimentId = input.experimentId || input.revision?.experimentId;
    if (!experimentId) throw new ConceptServiceError("EXPERIMENT_ID_REQUIRED", "experimentId is required.", { status: 400 });
    const current = await this.packageRepository.getPublished(experimentId);
    const source = input.revision || input;
    const now = new Date().toISOString();
    const revision = {
      schemaVersion: "1.0.0",
      proposalId: source.proposalId || revisionId(),
      conceptPackageId: source.conceptPackageId || current.conceptPackageId,
      baseVersion: source.baseVersion || current.version,
      newVersion: source.newVersion || current.version + 1,
      revisionType: source.revisionType || "mixed",
      targetConceptIds: source.targetConceptIds || inferTargetConceptIds(source.changes || []),
      teacherComment: source.teacherComment,
      changes: clone(source.changes || []),
      status: "draft",
      createdBy: source.createdBy || { actorType: "teacher", actorId: "teacher" },
      createdAt: source.createdAt || now
    };

    const schemaResult = validateContract("concept-revision", revision);
    if (!schemaResult.valid) {
      throw new ConceptServiceError("CONCEPT_REVISION_SCHEMA_INVALID", "Concept revision failed schema validation.", {
        status: 400,
        details: schemaResult.errors
      });
    }
    return this.revisionRepository.create(experimentId, revision);
  }

  async getRevision(proposalId) {
    return this.revisionRepository.get(proposalId);
  }

  async listRevisions(options = {}) {
    return this.revisionRepository.list(options);
  }

  async evaluateRevision(proposalId, options = {}) {
    const revision = await this.revisionRepository.get(proposalId);
    const location = await this.revisionRepository.locate(proposalId);
    const current = await this.packageRepository.getPublished(location.experimentId);
    const base = await this.packageRepository.getVersion(location.experimentId, revision.baseVersion);
    const semantic = validateConceptRevision({ revision, conceptPackage: base, roadmap: options.roadmap });
    const errors = [...semantic.errors];
    const warnings = [...semantic.warnings];

    if (current.version !== revision.baseVersion) {
      errors.push({
        code: "CONCEPT_VERSION_CONFLICT",
        message: `Revision is based on version ${revision.baseVersion}, but current published version is ${current.version}.`,
        path: "/baseVersion"
      });
    }

    let preview = null;
    let packageValidation = null;
    let diff = null;
    let impact = null;
    if (errors.length === 0) {
      preview = applyConceptRevision(base, revision, {
        newVersion: revision.newVersion,
        status: "published",
        createdBy: revision.createdBy,
        metadata: { preview: true }
      });
      packageValidation = validateConceptPackage(preview, { experimentAdapter: this.experimentAdapter });
      errors.push(...packageValidation.errors);
      warnings.push(...packageValidation.warnings);
      diff = diffConceptPackages(base, preview);
      impact = analyzeConceptRouteImpact({ beforePackage: base, afterPackage: preview, diff, roadmap: options.roadmap });
      if (!diff.hasChanges) errors.push({ code: "REVISION_NO_EFFECT", message: "Revision produces no effective concept package changes.", path: "/changes" });
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      revision,
      experimentId: location.experimentId,
      basePackage: base,
      currentPackage: current,
      preview,
      packageValidation,
      diff,
      impact
    };
  }

  async validateRevision(proposalId, options = {}) {
    const evaluated = await this.evaluateRevision(proposalId, options);
    const now = new Date().toISOString();
    const next = {
      ...evaluated.revision,
      status: evaluated.valid ? "validated" : "draft",
      validationResult: {
        valid: evaluated.valid,
        errors: evaluated.errors.map(issueToString),
        warnings: evaluated.warnings.map(issueToString)
      },
      impactAnalysis: evaluated.impact
        ? {
            affectedStageIds: evaluated.impact.affectedStageIds,
            requiresRoadmapReview: evaluated.impact.requiresRoadmapReview,
            summary: evaluated.impact.summary
          }
        : undefined,
      ...(evaluated.valid ? { validatedAt: now } : {})
    };
    if (!next.impactAnalysis) delete next.impactAnalysis;
    const stored = await this.revisionRepository.update(proposalId, next);
    return {
      revision: stored,
      valid: evaluated.valid,
      errors: evaluated.errors,
      warnings: evaluated.warnings,
      diff: evaluated.diff,
      impact: evaluated.impact
    };
  }

  async previewRevision(proposalId, options = {}) {
    const evaluated = await this.evaluateRevision(proposalId, options);
    return {
      valid: evaluated.valid,
      errors: evaluated.errors,
      warnings: evaluated.warnings,
      revision: evaluated.revision,
      basePackage: evaluated.basePackage,
      previewPackage: evaluated.preview,
      diff: evaluated.diff,
      impact: evaluated.impact
    };
  }

  async publishRevision(proposalId, options = {}) {
    const location = await this.revisionRepository.locate(proposalId);
    return withExperimentLock(location.experimentId, async () => {
      const evaluated = await this.evaluateRevision(proposalId, options);
      if (!evaluated.valid) {
        throw new ConceptServiceError("CONCEPT_REVISION_NOT_PUBLISHABLE", "Concept revision cannot be published because validation failed.", {
          status: evaluated.errors.some((item) => item.code === "CONCEPT_VERSION_CONFLICT") ? 409 : 400,
          details: evaluated.errors
        });
      }
      const now = new Date().toISOString();
      const publishedPackage = applyConceptRevision(evaluated.basePackage, evaluated.revision, {
        newVersion: evaluated.revision.newVersion,
        status: "published",
        createdBy: evaluated.revision.createdBy,
        createdAt: now,
        validatedAt: now,
        publishedAt: now,
        metadata: { preview: false }
      });
      const packageValidation = validateConceptPackage(publishedPackage, { experimentAdapter: this.experimentAdapter });
      if (!packageValidation.valid) {
        throw new ConceptServiceError("PUBLISHED_CONCEPT_PACKAGE_INVALID", "Published concept package failed final validation.", {
          status: 400,
          details: packageValidation.errors
        });
      }
      await this.packageRepository.saveVersion(publishedPackage, {
        setCurrent: true,
        sourceRevisionId: proposalId
      });
      const nextRevision = {
        ...evaluated.revision,
        status: "published",
        validationResult: { valid: true, errors: [], warnings: evaluated.warnings.map(issueToString) },
        impactAnalysis: {
          affectedStageIds: evaluated.impact.affectedStageIds,
          requiresRoadmapReview: evaluated.impact.requiresRoadmapReview,
          summary: evaluated.impact.summary
        },
        validatedAt: now,
        publishedAt: now
      };
      await this.revisionRepository.update(proposalId, nextRevision);
      return {
        revision: nextRevision,
        publishedPackage,
        diff: evaluated.diff,
        impact: evaluated.impact
      };
    });
  }

  async rejectRevision(proposalId, reason) {
    if (!String(reason || "").trim()) {
      throw new ConceptServiceError("REJECTION_REASON_REQUIRED", "A rejection reason is required.", { status: 400 });
    }
    const revision = await this.revisionRepository.get(proposalId);
    if (revision.status === "published") {
      throw new ConceptServiceError("PUBLISHED_REVISION_IMMUTABLE", "A published revision cannot be rejected.", { status: 409 });
    }
    const next = { ...revision, status: "rejected", rejectionReason: String(reason).trim() };
    return this.revisionRepository.update(proposalId, next);
  }
}
