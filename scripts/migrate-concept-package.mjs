import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { migrateLegacyConceptPackage } from "../services/concepts/conceptMigrationService.js";
import { validateConceptPackage } from "../services/concepts/conceptPackageValidator.js";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i += 1; }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.input || !args.output) {
  console.error("Usage: node scripts/migrate-concept-package.mjs --input <legacy.json> --output <concept-package.json> [--experiment plane_mirror] [--package-id plane_mirror_concepts] [--force]");
  process.exit(2);
}

const inputPath = path.resolve(args.input);
const outputPath = path.resolve(args.output);
if (!args.force) {
  try {
    await fs.access(outputPath);
    console.error(`Output already exists: ${outputPath}. Use --force to overwrite.`);
    process.exit(3);
  } catch {}
}

const legacy = JSON.parse(await fs.readFile(inputPath, "utf8"));
const migrated = migrateLegacyConceptPackage(legacy, {
  experimentId: args.experiment || "plane_mirror",
  conceptPackageId: args["package-id"] || undefined,
  createdBy: { actorType: "system", actorId: "legacy_concept_migration_cli" },
  metadata: { sourceFile: path.basename(inputPath) }
});
const validation = validateConceptPackage(migrated);
if (!validation.valid) {
  console.error(JSON.stringify({ ok: false, errors: validation.errors, warnings: validation.warnings }, null, 2));
  process.exit(4);
}
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(migrated, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  ok: true,
  output: outputPath,
  conceptPackageId: migrated.conceptPackageId,
  experimentId: migrated.experimentId,
  version: migrated.version,
  conceptCount: migrated.concepts.length,
  warnings: validation.warnings
}, null, 2));
