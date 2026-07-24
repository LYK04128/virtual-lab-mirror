import { validateContract } from "../contracts/contractValidator.js";
import { resolveExperimentCapabilities } from "../contracts/vocabulary.js";
import { issue, validationResult } from "../contracts/result.js";

export function validateConceptPackage(conceptPackage, options = {}) {
  const schemaResult = validateContract("concept-package", conceptPackage);
  const errors = [...schemaResult.errors];
  const warnings = [...schemaResult.warnings];
  if (!conceptPackage || typeof conceptPackage !== "object") return validationResult(errors, warnings);

  const concepts = Array.isArray(conceptPackage.concepts) ? conceptPackage.concepts : [];
  const ids = new Set();
  const activeIds = new Set();
  const capabilities = resolveExperimentCapabilities(conceptPackage.experimentId, options.experimentAdapter);

  concepts.forEach((concept, index) => {
    const path = `/concepts/${index}`;
    if (ids.has(concept.conceptId)) {
      errors.push(issue("CONCEPT_DUPLICATE_ID", `Duplicate conceptId: ${concept.conceptId}.`, `${path}/conceptId`));
    }
    ids.add(concept.conceptId);
    if (concept.status !== "deprecated") activeIds.add(concept.conceptId);

    for (const relatedId of concept.relatedConceptIds || []) {
      if (relatedId === concept.conceptId) warnings.push(issue("CONCEPT_SELF_REFERENCE", `Concept ${concept.conceptId} references itself.`, `${path}/relatedConceptIds`));
    }
    for (const materialId of concept.relatedMaterialIds || []) {
      if (capabilities.materialIds.size && !capabilities.materialIds.has(materialId)) {
        errors.push(issue("CONCEPT_UNSUPPORTED_MATERIAL", `Unsupported material for ${conceptPackage.experimentId}: ${materialId}.`, `${path}/relatedMaterialIds`));
      }
    }
    for (const operationId of concept.relatedOperationIds || []) {
      if (capabilities.operationIds.size && !capabilities.operationIds.has(operationId)) {
        errors.push(issue("CONCEPT_UNSUPPORTED_OPERATION", `Unsupported operation for ${conceptPackage.experimentId}: ${operationId}.`, `${path}/relatedOperationIds`));
      }
    }
    for (const [evidenceIndex, evidence] of (concept.observableEvidence || []).entries()) {
      for (const materialId of evidence.relatedMaterialIds || []) {
        if (capabilities.materialIds.size && !capabilities.materialIds.has(materialId)) {
          errors.push(issue("CONCEPT_EVIDENCE_UNSUPPORTED_MATERIAL", `Unsupported evidence material: ${materialId}.`, `${path}/observableEvidence/${evidenceIndex}/relatedMaterialIds`));
        }
      }
      for (const operationId of evidence.sourceOperationIds || []) {
        if (capabilities.operationIds.size && !capabilities.operationIds.has(operationId)) {
          errors.push(issue("CONCEPT_EVIDENCE_UNSUPPORTED_OPERATION", `Unsupported evidence operation: ${operationId}.`, `${path}/observableEvidence/${evidenceIndex}/sourceOperationIds`));
        }
      }
    }
  });

  concepts.forEach((concept, index) => {
    for (const relatedId of concept.relatedConceptIds || []) {
      if (!ids.has(relatedId)) {
        warnings.push(issue("CONCEPT_RELATED_ID_NOT_FOUND", `Concept ${concept.conceptId} references concept ${relatedId}, which is not included in this package.`, `/concepts/${index}/relatedConceptIds`));
      }
    }
  });

  for (const requiredId of conceptPackage.requiredConceptIds || []) {
    if (!ids.has(requiredId)) errors.push(issue("CONCEPT_REQUIRED_ID_NOT_FOUND", `Required concept does not exist: ${requiredId}.`, "/requiredConceptIds"));
    else if (!activeIds.has(requiredId)) errors.push(issue("CONCEPT_REQUIRED_ID_DEPRECATED", `Required concept is deprecated: ${requiredId}.`, "/requiredConceptIds"));
  }

  return validationResult(errors, warnings, { schema: schemaResult.schema });
}
