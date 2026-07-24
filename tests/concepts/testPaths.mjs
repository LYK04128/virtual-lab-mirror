import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const conceptsTestDir = path.dirname(currentFile);

export const projectRoot = path.resolve(conceptsTestDir, "../..");

export function projectPath(...segments) {
  return path.join(projectRoot, ...segments);
}

export function fixturePath(...segments) {
  return path.join(projectRoot, "tests", "fixtures", ...segments);
}

export function schemaPath(...segments) {
  return path.join(projectRoot, "schemas", ...segments);
}