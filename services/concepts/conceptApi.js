import path from "node:path";
import { ConceptPackageRepository } from "./conceptPackageRepository.js";
import { ConceptRevisionRepository } from "./conceptRevisionRepository.js";
import { ConceptVersionService } from "./conceptVersionService.js";
import { ConceptRevisionService } from "./conceptRevisionService.js";
import { ConceptServiceError, asConceptServiceError } from "./errors.js";

function ok(res, data, extra = {}) {
  return res.json({ ok: true, data, errors: [], warnings: extra.warnings || [], ...extra });
}

function fail(res, error) {
  const normalised = asConceptServiceError(error, { code: "CONCEPT_API_ERROR", status: 500 });
  return res.status(normalised.status).json({
    ok: false,
    data: null,
    errors: [
      {
        code: normalised.code,
        message: normalised.message,
        path: normalised.path || "",
        details: normalised.details
      }
    ],
    warnings: []
  });
}

function handler(work) {
  return async (req, res) => {
    try {
      await work(req, res);
    } catch (error) {
      fail(res, error);
    }
  };
}

async function roadmapFor(req, options) {
  if (req.body?.roadmap) return req.body.roadmap;
  if (typeof options.resolveRoadmap === "function") {
    return options.resolveRoadmap({
      experimentId: req.body?.experimentId || req.query?.experimentId || req.params?.experimentId,
      proposalId: req.params?.proposalId,
      request: req
    });
  }
  return null;
}

export function createConceptServices(options = {}) {
  const rootDir = path.resolve(options.rootDir || process.env.CONCEPT_DATA_DIR || "data/concept-packages");
  const packageRepository = options.packageRepository || new ConceptPackageRepository({ rootDir });
  const revisionRepository = options.revisionRepository || new ConceptRevisionRepository({ rootDir });
  const versionService = options.versionService || new ConceptVersionService({ packageRepository });
  const revisionService = options.revisionService || new ConceptRevisionService({
    packageRepository,
    revisionRepository,
    experimentAdapter: options.experimentAdapter
  });
  return { rootDir, packageRepository, revisionRepository, versionService, revisionService };
}

export function registerConceptRevisionApi(app, options = {}) {
  if (!app || typeof app.get !== "function" || typeof app.post !== "function") {
    throw new ConceptServiceError("EXPRESS_APP_REQUIRED", "An Express-compatible app with get/post methods is required.", { status: 500 });
  }
  const services = options.services || createConceptServices(options);

  app.get("/api/concepts/packages/:experimentId", handler(async (req, res) => {
    const packageData = await services.versionService.getPublished(req.params.experimentId);
    ok(res, packageData);
  }));

  app.get("/api/concepts/packages/:experimentId/versions", handler(async (req, res) => {
    const versions = await services.versionService.listVersions(req.params.experimentId);
    ok(res, versions);
  }));

  app.get("/api/concepts/packages/:experimentId/versions/:version", handler(async (req, res) => {
    const packageData = await services.versionService.getVersion(req.params.experimentId, Number(req.params.version));
    ok(res, packageData);
  }));

  app.post("/api/concepts/packages/:experimentId/import", handler(async (req, res) => {
    const packageData = await services.versionService.importInitial({
      experimentId: req.params.experimentId,
      conceptPackage: req.body?.conceptPackage,
      legacyPackage: req.body?.legacyPackage || (!req.body?.conceptPackage ? req.body : null),
      createdBy: req.body?.createdBy
    });
    res.status(201);
    ok(res, packageData);
  }));

  app.post("/api/concepts/packages/:experimentId/restore/:version", handler(async (req, res) => {
    const packageData = await services.versionService.restoreVersion({
      experimentId: req.params.experimentId,
      version: Number(req.params.version),
      createdBy: req.body?.createdBy,
      reason: req.body?.reason
    });
    ok(res, packageData);
  }));

  app.post("/api/concepts/revisions", handler(async (req, res) => {
    const roadmap = await roadmapFor(req, options);
    const revision = await services.revisionService.createRevision({
      experimentId: req.body?.experimentId,
      revision: req.body?.revision || req.body,
      roadmap
    });
    res.status(201);
    ok(res, revision);
  }));

  app.get("/api/concepts/revisions", handler(async (req, res) => {
    const revisions = await services.revisionService.listRevisions({
      experimentId: req.query?.experimentId,
      status: req.query?.status
    });
    ok(res, revisions);
  }));

  app.get("/api/concepts/revisions/:proposalId", handler(async (req, res) => {
    const revision = await services.revisionService.getRevision(req.params.proposalId);
    ok(res, revision);
  }));

  app.post("/api/concepts/revisions/:proposalId/validate", handler(async (req, res) => {
    const roadmap = await roadmapFor(req, options);
    const result = await services.revisionService.validateRevision(req.params.proposalId, { roadmap });
    ok(res, result, { warnings: result.warnings || [] });
  }));

  app.post("/api/concepts/revisions/:proposalId/preview", handler(async (req, res) => {
    const roadmap = await roadmapFor(req, options);
    const result = await services.revisionService.previewRevision(req.params.proposalId, { roadmap });
    ok(res, result, { warnings: result.warnings || [] });
  }));

  app.post("/api/concepts/revisions/:proposalId/publish", handler(async (req, res) => {
    const roadmap = await roadmapFor(req, options);
    const result = await services.revisionService.publishRevision(req.params.proposalId, { roadmap });
    ok(res, result, { warnings: result.revision?.validationResult?.warnings || [] });
  }));

  app.post("/api/concepts/revisions/:proposalId/reject", handler(async (req, res) => {
    const revision = await services.revisionService.rejectRevision(req.params.proposalId, req.body?.reason);
    ok(res, revision);
  }));

  return services;
}
