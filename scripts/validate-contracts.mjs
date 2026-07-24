import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateContract } from "../services/contracts/contractValidator.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(ROOT, "tests/fixtures/contracts/fixture-manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
let failed = 0;
for (const fixture of manifest.fixtures) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, fixture.file), "utf8"));
  const result = validateContract(path.basename(fixture.schema), data);
  const actual = result.valid ? "valid" : "invalid";
  const ok = actual === fixture.expected;
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${fixture.file} expected=${fixture.expected} actual=${actual}`);
  if (!ok) console.log(JSON.stringify(result.errors.slice(0, 5), null, 2));
}
if (failed) process.exitCode = 1;
else console.log(`All ${manifest.fixtures.length} contract fixtures matched expectations.`);
