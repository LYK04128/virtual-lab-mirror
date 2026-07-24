import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ConceptServiceError } from "./errors.js";

const writeLocks = new Map();

export function safeSegment(value, label = "identifier") {
  const text = String(value || "").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,127}$/.test(text)) {
    throw new ConceptServiceError(
      "INVALID_STORAGE_IDENTIFIER",
      `Invalid ${label}: ${text || "<empty>"}.`,
      { status: 400 }
    );
  }
  return text;
}

export async function ensureDirectory(directory) {
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

export async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function readJsonFile(filePath, fallback = undefined) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT" && fallback !== undefined) return fallback;
    if (error?.code === "ENOENT") {
      throw new ConceptServiceError("STORAGE_NOT_FOUND", `File not found: ${filePath}`, { status: 404 });
    }
    if (error instanceof SyntaxError) {
      throw new ConceptServiceError("STORAGE_CORRUPT_JSON", `Invalid JSON in ${filePath}.`, {
        status: 500,
        cause: error
      });
    }
    throw error;
  }
}

async function withWriteLock(lockKey, work) {
  const previous = writeLocks.get(lockKey) || Promise.resolve();
  const current = previous.catch(() => undefined).then(work);
  writeLocks.set(lockKey, current);
  try {
    return await current;
  } finally {
    if (writeLocks.get(lockKey) === current) writeLocks.delete(lockKey);
  }
}

export async function writeJsonAtomic(filePath, value) {
  return withWriteLock(filePath, async () => {
    await ensureDirectory(path.dirname(filePath));
    const tmp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const payload = `${JSON.stringify(value, null, 2)}\n`;
    await fs.writeFile(tmp, payload, "utf8");
    await fs.rename(tmp, filePath);
    return value;
  });
}

export async function listJsonFiles(directory) {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => path.join(directory, entry.name))
      .sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export async function copyJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
