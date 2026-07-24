function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const TRACKED_FIELDS = [
  "name",
  "definition",
  "learningGoal",
  "commonMisconceptions",
  "observableEvidence",
  "relatedMaterialIds",
  "relatedOperationIds",
  "relatedConceptIds",
  "sourceTaskIds",
  "status",
  "notes"
];

function arrayDelta(before = [], after = []) {
  const beforeKeys = new Map(before.map((item) => [JSON.stringify(item), item]));
  const afterKeys = new Map(after.map((item) => [JSON.stringify(item), item]));
  return {
    added: [...afterKeys.entries()].filter(([key]) => !beforeKeys.has(key)).map(([, item]) => clone(item)),
    removed: [...beforeKeys.entries()].filter(([key]) => !afterKeys.has(key)).map(([, item]) => clone(item))
  };
}

export function diffConceptPackages(beforePackage, afterPackage) {
  const before = new Map((beforePackage?.concepts || []).map((concept) => [concept.conceptId, concept]));
  const after = new Map((afterPackage?.concepts || []).map((concept) => [concept.conceptId, concept]));
  const addedConcepts = [];
  const removedConcepts = [];
  const changedConcepts = [];

  for (const [id, concept] of after) if (!before.has(id)) addedConcepts.push(clone(concept));
  for (const [id, concept] of before) if (!after.has(id)) removedConcepts.push(clone(concept));

  for (const [id, beforeConcept] of before) {
    const afterConcept = after.get(id);
    if (!afterConcept) continue;
    const changes = [];
    for (const field of TRACKED_FIELDS) {
      if (equal(beforeConcept[field], afterConcept[field])) continue;
      if (Array.isArray(beforeConcept[field]) || Array.isArray(afterConcept[field])) {
        changes.push({ field, before: clone(beforeConcept[field]), after: clone(afterConcept[field]), ...arrayDelta(beforeConcept[field] || [], afterConcept[field] || []) });
      } else {
        changes.push({ field, before: clone(beforeConcept[field]), after: clone(afterConcept[field]) });
      }
    }
    if (changes.length) changedConcepts.push({ conceptId: id, name: afterConcept.name || beforeConcept.name, changes });
  }

  const requiredConceptIds = arrayDelta(beforePackage?.requiredConceptIds || [], afterPackage?.requiredConceptIds || []);
  return {
    fromVersion: beforePackage?.version ?? null,
    toVersion: afterPackage?.version ?? null,
    addedConcepts,
    removedConcepts,
    changedConcepts,
    requiredConceptIds,
    changedConceptIds: [
      ...addedConcepts.map((concept) => concept.conceptId),
      ...removedConcepts.map((concept) => concept.conceptId),
      ...changedConcepts.map((concept) => concept.conceptId)
    ],
    hasChanges: Boolean(addedConcepts.length || removedConcepts.length || changedConcepts.length || requiredConceptIds.added.length || requiredConceptIds.removed.length)
  };
}
