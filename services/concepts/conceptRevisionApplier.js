import { ConceptServiceError } from "./errors.js";

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function decodePointer(path) {
  return String(path || "")
    .replace(/^\//, "")
    .split("/")
    .filter(Boolean)
    .map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function getContainer(root, path, create = false) {
  const tokens = decodePointer(path);
  if (!tokens.length) return { container: null, key: null, value: root };
  let current = root;
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const token = tokens[index];
    if (current[token] === undefined) {
      if (!create) return { container: null, key: tokens.at(-1), value: undefined };
      current[token] = {};
    }
    current = current[token];
    if (current === null || typeof current !== "object") {
      throw new ConceptServiceError("INVALID_REVISION_PATH", `Path ${path} traverses a non-object value.`, { status: 400, path });
    }
  }
  const key = tokens.at(-1);
  return { container: current, key, value: current?.[key] };
}

function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function uniqueArray(values) {
  const seen = new Set();
  const output = [];
  for (const value of values || []) {
    const key = typeof value === "string" ? `s:${value}` : `j:${JSON.stringify(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(value);
  }
  return output;
}

function replaceConceptReferences(concepts, sourceIds, targetId = null) {
  const sourceSet = new Set(sourceIds || []);
  for (const concept of concepts) {
    const next = [];
    for (const id of concept.relatedConceptIds || []) {
      if (!sourceSet.has(id)) next.push(id);
      else if (targetId && targetId !== concept.conceptId) next.push(targetId);
    }
    concept.relatedConceptIds = uniqueArray(next);
  }
}

export function applyConceptRevision(basePackage, revision, options = {}) {
  if (!basePackage || !revision) {
    throw new ConceptServiceError("REVISION_INPUT_REQUIRED", "Both base concept package and revision are required.", { status: 400 });
  }
  const next = clone(basePackage);
  const concepts = next.concepts || [];
  const conceptMap = () => new Map(concepts.map((concept, index) => [concept.conceptId, { concept, index }]));

  for (const [index, change] of (revision.changes || []).entries()) {
    const changePath = `/changes/${index}`;
    const map = conceptMap();

    if (change.operation === "add_concept") {
      const newConcept = clone(change.value);
      if (!newConcept?.conceptId) {
        throw new ConceptServiceError("ADDED_CONCEPT_ID_REQUIRED", "Added concept must have a conceptId.", { status: 400, path: `${changePath}/value` });
      }
      if (map.has(newConcept.conceptId)) {
        throw new ConceptServiceError("DUPLICATE_CONCEPT_ID", `Concept ${newConcept.conceptId} already exists.`, { status: 409, path: `${changePath}/value/conceptId` });
      }
      concepts.push(newConcept);
      continue;
    }

    if (change.operation === "remove_concept") {
      const found = map.get(change.targetConceptId);
      if (!found) throw new ConceptServiceError("CONCEPT_TARGET_NOT_FOUND", `Concept ${change.targetConceptId} does not exist.`, { status: 404, path: `${changePath}/targetConceptId` });
      concepts.splice(found.index, 1);
      next.requiredConceptIds = (next.requiredConceptIds || []).filter((id) => id !== change.targetConceptId);
      replaceConceptReferences(concepts, [change.targetConceptId]);
      continue;
    }

    if (["update_field", "append_item", "remove_item"].includes(change.operation)) {
      const found = map.get(change.targetConceptId);
      if (!found) throw new ConceptServiceError("CONCEPT_TARGET_NOT_FOUND", `Concept ${change.targetConceptId} does not exist.`, { status: 404, path: `${changePath}/targetConceptId` });
      const pointer = getContainer(found.concept, change.path, change.operation === "update_field");
      if (!pointer.container) {
        throw new ConceptServiceError("INVALID_REVISION_PATH", `Path ${change.path} does not exist.`, { status: 400, path: `${changePath}/path` });
      }
      if (change.operation === "update_field") {
        pointer.container[pointer.key] = clone(change.value);
      } else {
        if (!Array.isArray(pointer.value)) {
          throw new ConceptServiceError("REVISION_PATH_NOT_ARRAY", `Path ${change.path} is not an array.`, { status: 400, path: `${changePath}/path` });
        }
        if (change.operation === "append_item") {
          pointer.container[pointer.key] = uniqueArray([...pointer.value, clone(change.value)]);
        } else {
          pointer.container[pointer.key] = pointer.value.filter((item) => !equal(item, change.value));
        }
      }
      continue;
    }

    if (change.operation === "merge_concepts") {
      const sourceIds = change.sourceConceptIds || [];
      const missing = sourceIds.filter((id) => !map.has(id));
      if (missing.length) {
        throw new ConceptServiceError("MERGE_SOURCE_NOT_FOUND", `Merge source concepts do not exist: ${missing.join(", ")}.`, { status: 404, path: `${changePath}/sourceConceptIds` });
      }
      const target = clone(change.value);
      target.conceptId = change.targetConceptId;
      const removeSet = new Set(sourceIds);
      const retained = concepts.filter((concept) => !removeSet.has(concept.conceptId) && concept.conceptId !== change.targetConceptId);
      retained.push(target);
      concepts.splice(0, concepts.length, ...retained);
      const wasRequired = (next.requiredConceptIds || []).some((id) => removeSet.has(id));
      next.requiredConceptIds = uniqueArray([
        ...(next.requiredConceptIds || []).filter((id) => !removeSet.has(id) && id !== change.targetConceptId),
        ...(wasRequired ? [change.targetConceptId] : [])
      ]);
      replaceConceptReferences(concepts, sourceIds, change.targetConceptId);
      continue;
    }

    throw new ConceptServiceError("UNSUPPORTED_REVISION_OPERATION", `Unsupported concept revision operation: ${change.operation}.`, { status: 400, path: `${changePath}/operation` });
  }

  const publishedAt = options.publishedAt || new Date().toISOString();
  const createdBy = options.createdBy || revision.createdBy || { actorType: "system", actorId: "concept_revision_service" };
  next.version = Number(options.newVersion || revision.newVersion || (basePackage.version + 1));
  next.parentVersion = basePackage.version;
  next.status = options.status || "published";
  next.createdBy = clone(createdBy);
  next.createdAt = options.createdAt || publishedAt;
  next.validatedAt = options.validatedAt || publishedAt;
  next.publishedAt = publishedAt;
  next.metadata = {
    ...(basePackage.metadata || {}),
    ...(options.metadata || {}),
    sourceRevisionId: revision.proposalId
  };
  next.concepts = concepts;
  next.requiredConceptIds = uniqueArray(next.requiredConceptIds || []);
  return next;
}
