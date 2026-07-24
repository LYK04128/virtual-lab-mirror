import path from "node:path";
import {
  copyJson,
  ensureDirectory,
  pathExists,
  readJsonFile,
  safeSegment,
  writeJsonAtomic
} from "./jsonFileStore.js";
import { ConceptServiceError } from "./errors.js";

function nowIso() {
  return new Date().toISOString();
}

export class ConceptPackageRepository {
  constructor(options = {}) {
    this.rootDir = path.resolve(options.rootDir || process.env.CONCEPT_DATA_DIR || "data/concept-packages");
  }

  experimentDir(experimentId) {
    return path.join(this.rootDir, safeSegment(experimentId, "experimentId"));
  }

  indexPath(experimentId) {
    return path.join(this.experimentDir(experimentId), "index.json");
  }

  versionPath(experimentId, version) {
    const numericVersion = Number(version);
    if (!Number.isInteger(numericVersion) || numericVersion < 1) {
      throw new ConceptServiceError("INVALID_CONCEPT_VERSION", `Invalid concept package version: ${version}.`, { status: 400 });
    }
    return path.join(this.experimentDir(experimentId), "versions", `v${numericVersion}.json`);
  }

  async initialize() {
    await ensureDirectory(this.rootDir);
    return this;
  }

  async readIndex(experimentId) {
    return readJsonFile(this.indexPath(experimentId), null);
  }

  async writeIndex(experimentId, index) {
    return writeJsonAtomic(this.indexPath(experimentId), index);
  }

  async hasVersion(experimentId, version) {
    return pathExists(this.versionPath(experimentId, version));
  }

  async getVersion(experimentId, version) {
    const packageData = await readJsonFile(this.versionPath(experimentId, version), null);
    if (!packageData) {
      throw new ConceptServiceError(
        "CONCEPT_VERSION_NOT_FOUND",
        `Concept package version ${version} was not found for ${experimentId}.`,
        { status: 404 }
      );
    }
    return copyJson(packageData);
  }

  async getPublished(experimentId) {
    const index = await this.readIndex(experimentId);
    if (!index?.currentPublishedVersion) {
      throw new ConceptServiceError(
        "CONCEPT_PACKAGE_NOT_INITIALIZED",
        `No published concept package exists for ${experimentId}.`,
        { status: 404 }
      );
    }
    return this.getVersion(experimentId, index.currentPublishedVersion);
  }

  async listVersions(experimentId) {
    const index = await this.readIndex(experimentId);
    return copyJson(index?.versions || []);
  }

  async saveVersion(conceptPackage, options = {}) {
    const experimentId = safeSegment(conceptPackage?.experimentId, "experimentId");
    const version = Number(conceptPackage?.version);
    if (!Number.isInteger(version) || version < 1) {
      throw new ConceptServiceError("INVALID_CONCEPT_VERSION", "Concept package version must be a positive integer.", { status: 400 });
    }

    const filePath = this.versionPath(experimentId, version);
    const exists = await pathExists(filePath);
    if (exists && options.allowOverwrite !== true) {
      throw new ConceptServiceError(
        "CONCEPT_VERSION_IMMUTABLE",
        `Concept package ${conceptPackage.conceptPackageId} version ${version} already exists.`,
        { status: 409 }
      );
    }

    const current = (await this.readIndex(experimentId)) || {
      schemaVersion: "1.0.0",
      experimentId,
      conceptPackageId: conceptPackage.conceptPackageId,
      currentPublishedVersion: null,
      versions: [],
      createdAt: nowIso(),
      updatedAt: nowIso()
    };

    if (current.conceptPackageId && current.conceptPackageId !== conceptPackage.conceptPackageId) {
      throw new ConceptServiceError(
        "CONCEPT_PACKAGE_ID_CONFLICT",
        `Experiment ${experimentId} is already bound to concept package ${current.conceptPackageId}.`,
        { status: 409 }
      );
    }

    await writeJsonAtomic(filePath, conceptPackage);

    const metadata = {
      version,
      parentVersion: conceptPackage.parentVersion ?? null,
      status: conceptPackage.status,
      createdAt: conceptPackage.createdAt,
      publishedAt: conceptPackage.publishedAt || null,
      createdBy: conceptPackage.createdBy,
      sourceRevisionId: options.sourceRevisionId || null,
      storedAt: nowIso()
    };

    const versions = [...(current.versions || []).filter((item) => item.version !== version), metadata]
      .sort((a, b) => a.version - b.version);

    const nextIndex = {
      ...current,
      conceptPackageId: conceptPackage.conceptPackageId,
      versions,
      currentPublishedVersion:
        conceptPackage.status === "published" && options.setCurrent !== false
          ? version
          : current.currentPublishedVersion,
      updatedAt: nowIso()
    };

    await this.writeIndex(experimentId, nextIndex);
    return copyJson(conceptPackage);
  }

  async initializePublished(conceptPackage) {
    const existing = await this.readIndex(conceptPackage.experimentId);
    if (existing?.currentPublishedVersion) {
      throw new ConceptServiceError(
        "CONCEPT_PACKAGE_ALREADY_INITIALIZED",
        `Concept package store for ${conceptPackage.experimentId} is already initialized.`,
        { status: 409 }
      );
    }
    return this.saveVersion(conceptPackage, { setCurrent: true });
  }

  async setCurrentPublishedVersion(experimentId, version) {
    const packageData = await this.getVersion(experimentId, version);
    if (packageData.status !== "published") {
      throw new ConceptServiceError(
        "CONCEPT_VERSION_NOT_PUBLISHED",
        `Version ${version} is not a published concept package.`,
        { status: 409 }
      );
    }
    const index = await this.readIndex(experimentId);
    if (!index) throw new ConceptServiceError("CONCEPT_PACKAGE_NOT_INITIALIZED", "Concept package store is not initialized.", { status: 404 });
    const next = { ...index, currentPublishedVersion: Number(version), updatedAt: nowIso() };
    await this.writeIndex(experimentId, next);
    return this.getPublished(experimentId);
  }
}
