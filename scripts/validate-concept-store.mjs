import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { ConceptPackageRepository } from "../services/concepts/conceptPackageRepository.js";
import { ConceptRevisionRepository } from "../services/concepts/conceptRevisionRepository.js";
import { validateConceptPackage } from "../services/concepts/conceptPackageValidator.js";
import { validateContract } from "../services/contracts/contractValidator.js";

const rootArg = process.argv.find((item) => item.startsWith("--root="));
const rootDir = path.resolve(rootArg ? rootArg.slice("--root=".length) : process.env.CONCEPT_DATA_DIR || "data/concept-packages");
const packageRepository = new ConceptPackageRepository({ rootDir });
const revisionRepository = new ConceptRevisionRepository({ rootDir });
await packageRepository.initialize();
await revisionRepository.initialize();

const results = { rootDir, packages: [], revisions: [], valid: true, errors: [], warnings: [] };
let entries = [];
try { entries = await fs.readdir(rootDir, { withFileTypes: true }); } catch {}
for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  const experimentId = entry.name;
  const versions = await packageRepository.listVersions(experimentId);
  for (const meta of versions) {
    try {
      const pkg = await packageRepository.getVersion(experimentId, meta.version);
      const validation = validateConceptPackage(pkg);
      results.packages.push({ experimentId, version: meta.version, valid: validation.valid, errors: validation.errors, warnings: validation.warnings });
      if (!validation.valid) results.valid = false;
    } catch (error) {
      results.valid = false;
      results.errors.push({ experimentId, version: meta.version, message: error.message });
    }
  }
}
const revisionRows = await revisionRepository.list();
for (const row of revisionRows) {
  const revision = await revisionRepository.get(row.proposalId);
  const validation = validateContract("concept-revision", revision);
  results.revisions.push({ proposalId: row.proposalId, experimentId: row.experimentId, status: row.status, valid: validation.valid, errors: validation.errors });
  if (!validation.valid) results.valid = false;
}
console.log(JSON.stringify(results, null, 2));
process.exitCode = results.valid ? 0 : 1;
