import { validateContract } from "../contracts/contractValidator.js";
import { ConceptServiceError } from "./errors.js";

function slug(value, fallback) {
  const cleaned = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const ascii = cleaned.replace(/[\u4e00-\u9fff]/g, "");
  const output = ascii || fallback;
  return /^[a-z]/.test(output) ? output.slice(0, 120) : `concept_${output}`.slice(0, 120);
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === "") return [];
  if (typeof value === "object") return Object.values(value);
  return [value];
}

function uniqueStrings(values) {
  return [...new Set(asArray(values).map((value) => String(value || "").trim()).filter(Boolean))];
}

function normaliseMisconceptions(items, conceptId) {
  return asArray(items).map((item, index) => {
    if (item && typeof item === "object") {
      return {
        misconceptionId: slug(item.misconceptionId || item.id, `misconception_${conceptId}_${index + 1}`),
        statement: String(item.statement || item.description || item.text || "学生可能形成不完整理解。"),
        ...(item.correctionGoal ? { correctionGoal: String(item.correctionGoal) } : {}),
        ...(item.severity ? { severity: item.severity } : {})
      };
    }
    return {
      misconceptionId: `misconception_${conceptId}_${index + 1}`,
      statement: String(item || "学生可能形成不完整理解。"),
      correctionGoal: "通过实验操作、观察和证据比较修正理解。",
      severity: "medium"
    };
  });
}

function normaliseEvidence(concept, conceptId) {
  const source = [
    ...asArray(concept.observableEvidence),
    ...asArray(concept.platformSupportedIndicators),
    ...asArray(concept.observableIndicators),
    ...asArray(concept.textbookObservableIndicators)
  ];
  const seen = new Set();
  const evidence = [];
  source.forEach((item, index) => {
    const description = String(item?.description || item?.text || item || "").trim();
    if (!description || seen.has(description)) return;
    seen.add(description);
    evidence.push({
      evidenceId: slug(item?.evidenceId || item?.id, `evidence_${conceptId}_${index + 1}`),
      description,
      evidenceType: item?.evidenceType || "observation",
      sourceOperationIds: uniqueStrings(item?.sourceOperationIds),
      relatedMaterialIds: uniqueStrings(item?.relatedMaterialIds),
      required: item?.required !== false
    });
  });
  if (!evidence.length) {
    evidence.push({
      evidenceId: `evidence_${conceptId}_1`,
      description: "学生通过实验操作、观察和解释提供支持该概念的证据。",
      evidenceType: "explanation",
      sourceOperationIds: [],
      relatedMaterialIds: [],
      required: true
    });
  }
  return evidence;
}

export function migrateLegacyConceptPackage(legacy, options = {}) {
  const source = legacy?.rawStrategy && typeof legacy.rawStrategy === "object" ? legacy.rawStrategy : legacy || {};
  const experimentId = options.experimentId || source.experimentId || legacy?.experimentId || "plane_mirror";
  const rawConcepts = asArray(source.coreConcepts || source.concepts || source.scientificConcepts || legacy?.concepts);
  if (!rawConcepts.length) {
    throw new ConceptServiceError("LEGACY_CONCEPTS_EMPTY", "Legacy concept package contains no concepts.", { status: 400 });
  }
  const concepts = rawConcepts.map((item, index) => {
    const concept = typeof item === "string" ? { name: item, definition: item } : item || {};
    const conceptId = slug(concept.conceptId || concept.id, `concept_${index + 1}`);
    const definition = String(concept.definition || concept.description || concept.summary || concept.studentShouldMaster || concept.name || "待教师完善的科学概念定义。");
    const learningGoal = String(concept.learningGoal || concept.studentShouldMaster || `学生能够通过实验操作、观察和证据解释${concept.name || `概念${index + 1}`}。`);
    return {
      conceptId,
      name: String(concept.name || concept.title || concept.concept || concept.coreConcept || `概念${index + 1}`),
      definition: definition.length >= 8 ? definition : `${definition}，并能够联系实验现象进行解释。`,
      learningGoal: learningGoal.length >= 8 ? learningGoal : `${learningGoal}，并能使用实验证据说明。`,
      commonMisconceptions: normaliseMisconceptions(concept.commonMisconceptions, conceptId),
      observableEvidence: normaliseEvidence(concept, conceptId),
      relatedMaterialIds: uniqueStrings(concept.relatedMaterialIds || concept.materialIds),
      relatedOperationIds: uniqueStrings(concept.relatedOperationIds || concept.operationIds),
      relatedConceptIds: uniqueStrings(concept.relatedConceptIds),
      sourceTaskIds: uniqueStrings(concept.sourceTaskIds),
      status: concept.status === "deprecated" ? "deprecated" : "active",
      ...(concept.notes ? { notes: String(concept.notes) } : {})
    };
  });

  const now = options.now || new Date().toISOString();
  const packageData = {
    schemaVersion: "1.0.0",
    conceptPackageId: options.conceptPackageId || `${experimentId}_concepts`,
    experimentId,
    version: Number(options.version || 1),
    parentVersion: options.parentVersion ?? null,
    status: "published",
    concepts,
    requiredConceptIds: uniqueStrings(options.requiredConceptIds || concepts.filter((item) => item.status === "active").map((item) => item.conceptId)),
    createdBy: options.createdBy || { actorType: "system", actorId: "legacy_concept_migrator" },
    createdAt: options.createdAt || now,
    validatedAt: options.validatedAt || now,
    publishedAt: options.publishedAt || now,
    notes: options.notes || "由旧版核心概念数据迁移生成；原数据未被覆盖。",
    metadata: {
      sourceFormat: options.sourceFormat || "legacy_core_concept_package",
      migratedAt: now,
      ...(options.metadata || {})
    }
  };

  const validation = validateContract("concept-package", packageData);
  if (!validation.valid) {
    throw new ConceptServiceError("MIGRATED_CONCEPT_PACKAGE_INVALID", "Migrated concept package does not satisfy the concept-package contract.", {
      status: 400,
      details: validation.errors
    });
  }
  return packageData;
}
