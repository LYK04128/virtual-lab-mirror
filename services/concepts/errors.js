export class ConceptServiceError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = "ConceptServiceError";
    this.code = code || "CONCEPT_SERVICE_ERROR";
    this.status = Number(options.status || 400);
    this.path = options.path || "";
    this.details = options.details ?? null;
    this.cause = options.cause;
  }
}

export function asConceptServiceError(error, fallback = {}) {
  if (error instanceof ConceptServiceError) return error;
  return new ConceptServiceError(
    fallback.code || "CONCEPT_SERVICE_ERROR",
    error?.message || fallback.message || "Concept service operation failed.",
    {
      status: fallback.status || 500,
      details: fallback.details || null,
      cause: error
    }
  );
}
