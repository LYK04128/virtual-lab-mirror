import { defaultSchemaRegistry } from "./schemaRegistry.js";
import { issue, validationResult } from "./result.js";

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
  }
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    return deepEqual(aKeys, bKeys) && aKeys.every((key) => deepEqual(a[key], b[key]));
  }
  return false;
}

function jsonTypeMatches(value, type) {
  switch (type) {
    case "null": return value === null;
    case "array": return Array.isArray(value);
    case "object": return isObject(value);
    case "string": return typeof value === "string";
    case "boolean": return typeof value === "boolean";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return Number.isInteger(value);
    default: return true;
  }
}

function pointerGet(root, pointer) {
  if (!pointer || pointer === "/") return root;
  const parts = pointer.replace(/^\//, "").split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current = root;
  for (const part of parts) {
    if (current === null || current === undefined || !(part in current)) {
      throw new Error(`Unresolvable JSON pointer: #/${parts.join("/")}`);
    }
    current = current[part];
  }
  return current;
}

function appendPath(base, token) {
  const escaped = String(token).replace(/~/g, "~0").replace(/\//g, "~1");
  return `${base}/${escaped}`;
}

function isDateTime(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function validateNode({ schema, value, rootSchema, schemaFile, path, registry, errors }) {
  if (schema === true || schema === undefined) return;
  if (schema === false) {
    errors.push(issue("schema_false", "Value is rejected by the schema.", path));
    return;
  }

  if (schema.$ref) {
    try {
      const resolved = registry.resolveReference(schema.$ref, schemaFile);
      const referenced = pointerGet(resolved.schema, resolved.pointer);
      validateNode({ schema: referenced, value, rootSchema: resolved.schema, schemaFile: resolved.file, path, registry, errors });
    } catch (error) {
      errors.push(issue("unresolved_ref", error.message, path, { ref: schema.$ref }));
    }
    return;
  }

  if (Array.isArray(schema.allOf)) {
    for (const child of schema.allOf) {
      validateNode({ schema: child, value, rootSchema, schemaFile, path, registry, errors });
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const branchErrors = schema.anyOf.map((child) => {
      const local = [];
      validateNode({ schema: child, value, rootSchema, schemaFile, path, registry, errors: local });
      return local;
    });
    if (!branchErrors.some((items) => items.length === 0)) {
      errors.push(issue("any_of", "Value does not match any allowed schema branch.", path, {
        branches: branchErrors.map((items) => items.slice(0, 3)),
      }));
    }
  }

  if (schema.if) {
    const conditionErrors = [];
    validateNode({ schema: schema.if, value, rootSchema, schemaFile, path, registry, errors: conditionErrors });
    if (conditionErrors.length === 0 && schema.then) {
      validateNode({ schema: schema.then, value, rootSchema, schemaFile, path, registry, errors });
    } else if (conditionErrors.length > 0 && schema.else) {
      validateNode({ schema: schema.else, value, rootSchema, schemaFile, path, registry, errors });
    }
  }

  if (schema.const !== undefined && !deepEqual(value, schema.const)) {
    errors.push(issue("const", `Value must equal ${JSON.stringify(schema.const)}.`, path));
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((allowed) => deepEqual(value, allowed))) {
    errors.push(issue("enum", `Value must be one of: ${schema.enum.map((item) => JSON.stringify(item)).join(", ")}.`, path));
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => jsonTypeMatches(value, type))) {
      errors.push(issue("type", `Expected type ${types.join(" | ")}.`, path, { actual: value === null ? "null" : Array.isArray(value) ? "array" : typeof value }));
      return;
    }
  }

  if (typeof value === "string") {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) {
      errors.push(issue("min_length", `String must contain at least ${schema.minLength} characters.`, path));
    }
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) {
      errors.push(issue("max_length", `String must contain no more than ${schema.maxLength} characters.`, path));
    }
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(issue("pattern", `String does not match pattern ${schema.pattern}.`, path));
      } catch (error) {
        errors.push(issue("invalid_schema_pattern", error.message, path));
      }
    }
    if (schema.format === "date-time" && !isDateTime(value)) {
      errors.push(issue("format_date_time", "Value must be an ISO 8601 date-time string.", path));
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    if (typeof schema.minimum === "number" && value < schema.minimum) errors.push(issue("minimum", `Number must be at least ${schema.minimum}.`, path));
    if (typeof schema.maximum === "number" && value > schema.maximum) errors.push(issue("maximum", `Number must be at most ${schema.maximum}.`, path));
  }

  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) errors.push(issue("min_items", `Array must contain at least ${schema.minItems} items.`, path));
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) errors.push(issue("max_items", `Array must contain no more than ${schema.maxItems} items.`, path));
    if (schema.uniqueItems) {
      for (let i = 0; i < value.length; i += 1) {
        for (let j = i + 1; j < value.length; j += 1) {
          if (deepEqual(value[i], value[j])) errors.push(issue("unique_items", `Array items at positions ${i} and ${j} must be unique.`, path));
        }
      }
    }
    if (schema.items) {
      value.forEach((item, index) => validateNode({ schema: schema.items, value: item, rootSchema, schemaFile, path: appendPath(path, index), registry, errors }));
    }
  }

  if (isObject(value)) {
    const keys = Object.keys(value);
    if (Number.isInteger(schema.minProperties) && keys.length < schema.minProperties) errors.push(issue("min_properties", `Object must contain at least ${schema.minProperties} properties.`, path));
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(issue("required", `Missing required property: ${key}.`, appendPath(path, key)));
      }
    }
    if (isObject(schema.properties)) {
      for (const [key, childSchema] of Object.entries(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          validateNode({ schema: childSchema, value: value[key], rootSchema, schemaFile, path: appendPath(path, key), registry, errors });
        }
      }
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}));
      for (const key of keys) {
        if (!allowed.has(key)) errors.push(issue("additional_property", `Unexpected property: ${key}.`, appendPath(path, key)));
      }
    } else if (isObject(schema.additionalProperties)) {
      const known = new Set(Object.keys(schema.properties || {}));
      for (const key of keys) {
        if (!known.has(key)) validateNode({ schema: schema.additionalProperties, value: value[key], rootSchema, schemaFile, path: appendPath(path, key), registry, errors });
      }
    }
  }
}

export function validateContract(nameOrFile, data, { registry = defaultSchemaRegistry } = {}) {
  let entry;
  try {
    entry = registry.get(nameOrFile);
  } catch (error) {
    return validationResult([issue("schema_registry", error.message, "")]);
  }
  const errors = [];
  validateNode({ schema: entry.schema, value: data, rootSchema: entry.schema, schemaFile: entry.file, path: "", registry, errors });
  return validationResult(errors, [], { schema: entry.file });
}

export function assertContract(nameOrFile, data, options = {}) {
  const result = validateContract(nameOrFile, data, options);
  if (!result.valid) {
    const error = new Error(`Contract validation failed for ${nameOrFile}: ${result.errors.map((item) => `${item.path || "/"} ${item.message}`).join("; ")}`);
    error.name = "ContractValidationError";
    error.validation = result;
    throw error;
  }
  return data;
}
