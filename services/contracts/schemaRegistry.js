import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SCHEMA_DIR = path.resolve(HERE, "../../schemas");

const CONTRACT_FILES = Object.freeze({
  "concept-package": "concept-package.schema.json",
  "concept-revision": "concept-revision.schema.json",
  "micro-stage": "micro-stage.schema.json",
  roadmap: "roadmap.schema.json",
  "route-revision": "route-revision.schema.json",
  "session-state": "session-state.schema.json",
  "teacher-command": "teacher-command.schema.json",
});

const aliases = new Map();
for (const [name, file] of Object.entries(CONTRACT_FILES)) {
  aliases.set(name, file);
  aliases.set(file, file);
  aliases.set(file.replace(/\.schema\.json$/, ""), file);
}

export class SchemaRegistry {
  constructor({ schemaDir = DEFAULT_SCHEMA_DIR } = {}) {
    this.schemaDir = schemaDir;
    this.cache = new Map();
  }

  list() {
    return Object.keys(CONTRACT_FILES);
  }

  resolveFile(nameOrFile) {
    if (typeof nameOrFile !== "string" || !nameOrFile.trim()) {
      throw new TypeError("Schema name must be a non-empty string.");
    }
    const clean = nameOrFile.split("#", 1)[0];
    const basename = path.basename(clean);
    const file = aliases.get(clean) || aliases.get(basename) || (basename.endsWith(".json") ? basename : null);
    if (!file) throw new Error(`Unknown contract schema: ${nameOrFile}`);
    return file;
  }

  get(nameOrFile) {
    const file = this.resolveFile(nameOrFile);
    if (this.cache.has(file)) return this.cache.get(file);
    const fullPath = path.join(this.schemaDir, file);
    if (!fs.existsSync(fullPath)) throw new Error(`Schema file not found: ${fullPath}`);
    const schema = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    const entry = { file, fullPath, schema };
    this.cache.set(file, entry);
    if (schema.$id) this.cache.set(schema.$id, entry);
    return entry;
  }

  resolveReference(ref, fromFile) {
    if (ref.startsWith("#")) {
      const entry = this.get(fromFile);
      return { ...entry, pointer: ref.slice(1) };
    }
    const [external, fragment = ""] = ref.split("#", 2);
    const entry = this.get(external);
    return { ...entry, pointer: fragment };
  }
}

export const defaultSchemaRegistry = new SchemaRegistry();
export { CONTRACT_FILES, DEFAULT_SCHEMA_DIR };
