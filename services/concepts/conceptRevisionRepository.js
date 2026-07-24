import path from "node:path";
import {
  copyJson,
  ensureDirectory,
  listJsonFiles,
  pathExists,
  readJsonFile,
  safeSegment,
  writeJsonAtomic
} from "./jsonFileStore.js";
import { ConceptServiceError } from "./errors.js";

function nowIso() {
  return new Date().toISOString();
}

export class ConceptRevisionRepository {
  constructor(options = {}) {
    this.rootDir = path.resolve(options.rootDir || process.env.CONCEPT_DATA_DIR || "data/concept-packages");
    this.lookupPath = path.join(this.rootDir, "revision-index.json");
  }

  revisionPath(experimentId, proposalId) {
    return path.join(
      this.rootDir,
      safeSegment(experimentId, "experimentId"),
      "revisions",
      `${safeSegment(proposalId, "proposalId")}.json`
    );
  }

  async initialize() {
    await ensureDirectory(this.rootDir);
    if (!(await pathExists(this.lookupPath))) {
      await writeJsonAtomic(this.lookupPath, {
        schemaVersion: "1.0.0",
        revisions: {},
        updatedAt: nowIso()
      });
    }
    return this;
  }

  async readLookup() {
    return readJsonFile(this.lookupPath, { schemaVersion: "1.0.0", revisions: {}, updatedAt: nowIso() });
  }

  async create(experimentId, revision) {
    await this.initialize();
    const filePath = this.revisionPath(experimentId, revision.proposalId);
    if (await pathExists(filePath)) {
      throw new ConceptServiceError(
        "CONCEPT_REVISION_ALREADY_EXISTS",
        `Revision ${revision.proposalId} already exists.`,
        { status: 409 }
      );
    }
    await writeJsonAtomic(filePath, revision);
    const lookup = await this.readLookup();
    lookup.revisions[revision.proposalId] = {
      experimentId,
      conceptPackageId: revision.conceptPackageId,
      status: revision.status,
      createdAt: revision.createdAt,
      updatedAt: nowIso()
    };
    lookup.updatedAt = nowIso();
    await writeJsonAtomic(this.lookupPath, lookup);
    return copyJson(revision);
  }

  async locate(proposalId) {
    const lookup = await this.readLookup();
    const item = lookup.revisions?.[proposalId];
    if (!item) {
      throw new ConceptServiceError("CONCEPT_REVISION_NOT_FOUND", `Revision ${proposalId} was not found.`, { status: 404 });
    }
    return item;
  }

  async get(proposalId) {
    const location = await this.locate(proposalId);
    return readJsonFile(this.revisionPath(location.experimentId, proposalId));
  }

  async update(proposalId, nextRevision) {
    const location = await this.locate(proposalId);
    await writeJsonAtomic(this.revisionPath(location.experimentId, proposalId), nextRevision);
    const lookup = await this.readLookup();
    lookup.revisions[proposalId] = {
      ...lookup.revisions[proposalId],
      status: nextRevision.status,
      updatedAt: nowIso()
    };
    lookup.updatedAt = nowIso();
    await writeJsonAtomic(this.lookupPath, lookup);
    return copyJson(nextRevision);
  }

  async list(options = {}) {
    const lookup = await this.readLookup();
    const rows = Object.entries(lookup.revisions || {})
      .filter(([, item]) => !options.experimentId || item.experimentId === options.experimentId)
      .filter(([, item]) => !options.status || item.status === options.status)
      .map(([proposalId, item]) => ({ proposalId, ...item }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return copyJson(rows);
  }

  async rebuildLookup() {
    const revisions = {};
    let experimentDirs = [];
    try {
      experimentDirs = await (await import("node:fs/promises")).readdir(this.rootDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    for (const entry of experimentDirs) {
      if (!entry.isDirectory()) continue;
      const experimentId = entry.name;
      const files = await listJsonFiles(path.join(this.rootDir, experimentId, "revisions"));
      for (const file of files) {
        const revision = await readJsonFile(file);
        revisions[revision.proposalId] = {
          experimentId,
          conceptPackageId: revision.conceptPackageId,
          status: revision.status,
          createdAt: revision.createdAt,
          updatedAt: revision.publishedAt || revision.validatedAt || revision.createdAt
        };
      }
    }
    const lookup = { schemaVersion: "1.0.0", revisions, updatedAt: nowIso() };
    await writeJsonAtomic(this.lookupPath, lookup);
    return copyJson(lookup);
  }
}
