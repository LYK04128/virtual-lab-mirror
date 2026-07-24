export function issue(code, message, path = "", details = undefined) {
  const value = { code, message, path };
  if (details !== undefined) value.details = details;
  return value;
}

export function validationResult(errors = [], warnings = [], extra = {}) {
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    ...extra,
  };
}

export function mergeResults(...results) {
  const errors = [];
  const warnings = [];
  for (const result of results) {
    if (!result) continue;
    if (Array.isArray(result.errors)) errors.push(...result.errors);
    if (Array.isArray(result.warnings)) warnings.push(...result.warnings);
  }
  return validationResult(errors, warnings);
}

export function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export function unique(values) {
  return [...new Set(values)];
}
