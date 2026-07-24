import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { validateContract } from "../../services/contracts/contractValidator.js";
import { readJson } from "./helpers.mjs";

test("all schema fixtures match their expected validity", () => {
  const manifest = readJson("tests/fixtures/contracts/fixture-manifest.json");
  for (const fixture of manifest.fixtures) {
    const data = readJson(fixture.file);
    const result = validateContract(path.basename(fixture.schema), data);
    assert.equal(result.valid ? "valid" : "invalid", fixture.expected, `${fixture.file}: ${JSON.stringify(result.errors.slice(0, 3))}`);
  }
  assert.equal(manifest.fixtures.length, 30);
});

test("unknown schema returns a structured registry error", () => {
  const result = validateContract("does-not-exist", {});
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, "schema_registry");
});
