import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const packageRoot = path.resolve(new URL("../..", import.meta.url).pathname);

export async function readFixture(relativePath) {
  const filePath = path.join(packageRoot, relativePath);
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

export async function tempStore(prefix = "virtual-lab-concepts-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function fakeResponse() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
}
