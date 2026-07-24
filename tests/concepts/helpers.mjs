import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectRoot } from "./testPaths.mjs";

export const packageRoot = projectRoot;

export async function readFixture(relativePath) {
  const filePath = path.join(packageRoot, relativePath);
  const raw = await fs.readFile(filePath, "utf8");

  // 兼容 Windows/PowerShell 生成的 UTF-8 BOM 文件
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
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
