import { validateContract } from "./contractValidator.js";
import { issue, validationResult } from "./result.js";

function getByPointer(object, pointer) {
  if (!pointer || pointer === "/") return object;
  const tokens = pointer.replace(/^\//, "").split("/").map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current = object;
  for (const token of tokens) {
    if (current === null || current === undefined) return undefined;
    current = current[token];
  }
  return current;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function validateConceptRevision(input, options = {}) {
  const revision = input?.revision || input;
  const conceptPackage = input?.revision ? input.conceptPackage : options.conceptPackage;
  const roadmap = input?.revision ? input.roadmap : options.roadmap;
  const schemaResult = validateContract("concept-revision", revision);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!revision || typeof revision !== "object") return validationResult(errors, warnings);

  if (!conceptPackage) {
    warnings.push(issue("missing_base_concept_package", "Semantic validation is limited because no base concept package was supplied.", ""));
    return validationResult(errors, warnings, { schema: schemaResult.schema, affectedStages: [] });
  }

  if (revision.conceptPackageId !== conceptPackage.conceptPackageId) errors.push(issue("concept_package_mismatch", "Revision targets a different concept package.", "/conceptPackageId"));
  if (revision.baseVersion !== conceptPackage.version) errors.push(issue("stale_base_version", `baseVersion ${revision.baseVersion} does not match active concept package version ${conceptPackage.version}.`, "/baseVersion"));
  if (["validated", "published"].includes(revision.status) && !(revision.newVersion > revision.baseVersion)) errors.push(issue("invalid_new_version", "A validated or published revision must increment the version.", "/newVersion"));

  const concepts = new Map((conceptPackage.concepts || []).map((concept) => [concept.conceptId, concept]));
  const removed = new Set();
  const affectedConcepts = new Set();

  revision.changes?.forEach((change, index) => {
    const path = `/changes/${index}`;
    const target = change.targetConceptId ? concepts.get(change.targetConceptId) : null;
    if (["remove_concept", "update_field", "append_item", "remove_item"].includes(change.operation) && !target) {
      errors.push(issue("unknown_target_concept", `Unknown target concept: ${change.targetConceptId}.`, `${path}/targetConceptId`));
      return;
    }
    if (change.operation === "add_concept") {
      const id = change.value?.conceptId;
      if (id && concepts.has(id)) errors.push(issue("duplicate_concept_id", `Concept already exists: ${id}.`, `${path}/value/conceptId`));
      if (id) affectedConcepts.add(id);
    }
    if (change.operation === "remove_concept") {
      removed.add(change.targetConceptId);
      affectedConcepts.add(change.targetConceptId);
    }
    if (["update_field", "append_item", "remove_item"].includes(change.operation)) {
      affectedConcepts.add(change.targetConceptId);
      const currentValue = getByPointer(target, change.path);
      if (change.operation === "update_field" && deepEqual(currentValue, change.value)) {
        errors.push(issue("no_effect_change", "The proposed update does not change the current value.", path));
      }
      if (change.operation === "append_item" && Array.isArray(currentValue) && currentValue.some((item) => deepEqual(item, change.value))) {
        errors.push(issue("duplicate_append", "The proposed item already exists.", path));
      }
      if (change.operation === "remove_item" && Array.isArray(currentValue) && !currentValue.some((item) => deepEqual(item, change.value))) {
        errors.push(issue("missing_remove_item", "The item to remove does not exist.", path));
      }
    }
    if (change.operation === "merge_concepts") {
      const missing = (change.sourceConceptIds || []).filter((id) => !concepts.has(id));
      if (missing.length) errors.push(issue("unknown_merge_source", `Unknown merge source concepts: ${missing.join(", ")}.`, `${path}/sourceConceptIds`));
      if (change.targetConceptId && concepts.has(change.targetConceptId) && !change.sourceConceptIds?.includes(change.targetConceptId)) {
        warnings.push(issue("merge_overwrites_existing", `Merge target already exists: ${change.targetConceptId}.`, `${path}/targetConceptId`));
      }
      (change.sourceConceptIds || []).forEach((id) => affectedConcepts.add(id));
      if (change.targetConceptId) affectedConcepts.add(change.targetConceptId);
    }
  });

  for (const requiredId of conceptPackage.requiredConceptIds || []) {
    if (removed.has(requiredId)) errors.push(issue("remove_required_concept", `Cannot remove required concept: ${requiredId}.`, "/changes"));
  }

  const affectedStages = [];
  if (roadmap) {
    for (const stage of roadmap.stages || []) {
      const hits = (stage.targetConceptIds || []).filter((id) => affectedConcepts.has(id));
      if (hits.length) affectedStages.push({ stageId: stage.stageId, conceptIds: hits, reason: "Stage references a concept changed by this revision." });
    }
    for (const conceptId of removed) {
      if ((roadmap.requiredConceptIds || []).includes(conceptId)) errors.push(issue("roadmap_reference_would_break", `Removing ${conceptId} would break the active roadmap.`, "/changes"));
    }
  }

  if (revision.impactAnalysis) {
    const declared = new Set(revision.impactAnalysis.affectedStageIds || []);
    for (const item of affectedStages) {
      if (!declared.has(item.stageId)) warnings.push(issue("impact_analysis_incomplete", `Impact analysis omits affected stage: ${item.stageId}.`, "/impactAnalysis/affectedStageIds"));
    }
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema, affectedStages });
}
