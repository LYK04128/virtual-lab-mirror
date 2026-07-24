import { validateContract } from "../contracts/contractValidator.js";
import { ConceptPackageRepository } from "./conceptPackageRepository.js";
import { migrateLegacyConceptPackage } from "./conceptMigrationService.js";
import { ConceptServiceError } from "./errors.js";

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export class ConceptVersionService {
  constructor(options = {}) {
    this.packageRepository = options.packageRepository || new ConceptPackageRepository(options);
  }

  async initialize() {
    await this.packageRepository.initialize();
    return this;
  }

  async importInitial({ experimentId, conceptPackage, legacyPackage, createdBy } = {}) {
    await this.initialize();
    const packageData = conceptPackage
      ? clone(conceptPackage)
      : migrateLegacyConceptPackage(legacyPackage, { experimentId, createdBy });
    if (experimentId && packageData.experimentId !== experimentId) {
      throw new ConceptServiceError("EXPERIMENT_ID_MISMATCH", "Imported concept package experimentId does not match the API target.", { status: 400 });
    }
    const validation = validateContract("concept-package", packageData);
    if (!validation.valid) {
      throw new ConceptServiceError("CONCEPT_PACKAGE_INVALID", "Concept package failed schema validation.", {
        status: 400,
        details: validation.errors
      });
    }
    if (packageData.version !== 1 || packageData.status !== "published") {
      throw new ConceptServiceError("INITIAL_CONCEPT_VERSION_INVALID", "Initial concept package must be published version 1.", { status: 400 });
    }
    return this.packageRepository.initializePublished(packageData);
  }

  async getPublished(experimentId) {
    return this.packageRepository.getPublished(experimentId);
  }

  async getVersion(experimentId, version) {
    return this.packageRepository.getVersion(experimentId, version);
  }

  async listVersions(experimentId) {
    return this.packageRepository.listVersions(experimentId);
  }

  async restoreVersion({ experimentId, version, createdBy, reason = "教师恢复历史概念版本" } = {}) {
    const current = await this.packageRepository.getPublished(experimentId);
    const historical = await this.packageRepository.getVersion(experimentId, version);
    if (historical.version === current.version) {
      throw new ConceptServiceError("RESTORE_VERSION_ALREADY_ACTIVE", `Version ${version} is already active.`, { status: 409 });
    }
    const now = new Date().toISOString();
    const restored = {
      ...clone(historical),
      version: current.version + 1,
      parentVersion: current.version,
      status: "published",
      createdBy: createdBy || { actorType: "teacher", actorId: "teacher" },
      createdAt: now,
      validatedAt: now,
      publishedAt: now,
      notes: reason,
      metadata: {
        ...(historical.metadata || {}),
        restoredFromVersion: historical.version,
        restoreReason: reason,
        restoredAt: now
      }
    };
    const validation = validateContract("concept-package", restored);
    if (!validation.valid) {
      throw new ConceptServiceError("RESTORED_CONCEPT_PACKAGE_INVALID", "Restored concept package failed validation.", { status: 400, details: validation.errors });
    }
    await this.packageRepository.saveVersion(restored, { setCurrent: true });
    return restored;
  }
}
