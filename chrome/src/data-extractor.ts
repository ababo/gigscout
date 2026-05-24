import {
  formatValidationErrors,
  type SchemaValidator,
  type ValidationError,
} from "./schema-validation";

export type ParseKind = "currency" | "percentage";

export type JsonSchemaNode = JsonObjectSchema | JsonArraySchema | JsonLeafSchema | boolean;

export type JsonObjectSchema = {
  type: "object";
  selector?: string;
  properties?: Readonly<Record<string, JsonSchemaNode>>;
  required?: readonly string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
};

export type JsonArraySchema = {
  type: "array";
  selector?: string;
  items?: JsonSchemaNode;
  [key: string]: unknown;
};

export type JsonLeafSchema = {
  type: "string" | "number" | "integer" | "boolean";
  selector?: string;
  parse?: ParseKind;
  enum?: readonly string[];
  [key: string]: unknown;
};

export class DataExtractionError extends Error {
  readonly validationErrors: ValidationError[];

  constructor(message: string, validationErrors: ValidationError[] = []) {
    super(message);
    this.name = "DataExtractionError";
    this.validationErrors = validationErrors;
  }
}

export type { SchemaValidator, ValidationError };

function normalizeType(schema: JsonSchemaNode): string | undefined {
  if (typeof schema === "boolean") {
    return undefined;
  }

  const type = (schema as { type?: string | readonly string[] }).type;
  if (typeof type === "string") {
    return type;
  }

  if (Array.isArray(type)) {
    const preferred = ["object", "array", "boolean", "integer", "number", "string"];
    return preferred.find((candidate) => type.includes(candidate));
  }

  return undefined;
}

function trimText(text: string): string {
  return text.trim();
}

function getElementText(element: HTMLElement): string {
  const raw =
    ("innerText" in element && typeof element.innerText === "string"
      ? element.innerText
      : undefined) ??
    element.textContent ??
    "";
  return typeof raw === "string" ? raw : "";
}

function parseCurrency(text: string): number | undefined {
  let value = trimText(text);
  if (value.length === 0) {
    return undefined;
  }

  const first = value[0];
  if (first !== undefined && !/[-+\d.]/.test(first)) {
    value = value.slice(1).trim();
  }

  value = value.replace(/,/g, "");

  let multiplier = 1;
  const kSuffix = value.match(/^(.+?)\s*[kK]$/);
  const kBody = kSuffix?.[1];
  if (kBody !== undefined) {
    value = kBody.trim();
    multiplier = 1000;
  }

  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  return parsed * multiplier;
}

function parsePercentage(text: string): number | undefined {
  let value = trimText(text);
  if (value.length === 0) {
    return undefined;
  }

  const hasPercentSign = value.endsWith("%");
  if (hasPercentSign) {
    value = value.slice(0, -1).trim();
  }

  value = value.replace(/,/g, "");
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  if (hasPercentSign || parsed > 1) {
    return parsed / 100;
  }

  return parsed;
}

function parseBoolean(text: string): boolean | undefined {
  const value = trimText(text).toLowerCase();
  if (value === "true" || value === "yes" || value === "1") {
    return true;
  }
  if (value === "false" || value === "no" || value === "0") {
    return false;
  }
  return undefined;
}

function parseNumber(text: string, parseKind?: ParseKind): number | undefined {
  if (parseKind === "currency") {
    return parseCurrency(text);
  }
  if (parseKind === "percentage") {
    return parsePercentage(text);
  }

  const parsed = Number.parseFloat(trimText(text).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseEnum(text: string, enumValues: readonly string[]): string | undefined {
  const trimmed = trimText(text);
  if (enumValues.includes(trimmed)) {
    return trimmed;
  }

  const insensitive = enumValues.find(
    (value) => value.toLowerCase() === trimmed.toLowerCase(),
  );
  return insensitive;
}

function parseLeafValue(text: string, schema: JsonLeafSchema): unknown | undefined {
  const type = schema.type;

  if (type === "boolean") {
    return parseBoolean(text);
  }

  if (schema.enum) {
    return parseEnum(text, schema.enum);
  }

  if (type === "number" || type === "integer") {
    const parsed = parseNumber(text, schema.parse);
    if (parsed === undefined) {
      return undefined;
    }
    if (type === "integer" && !Number.isInteger(parsed)) {
      return undefined;
    }
    return parsed;
  }

  if (type === "string") {
    const trimmed = trimText(text);
    return trimmed.length === 0 ? undefined : trimmed;
  }

  return undefined;
}

function queryHTMLElement(
  parent: HTMLElement,
  selector: string,
): HTMLElement | undefined {
  const element = parent.querySelector(selector);
  return element instanceof HTMLElement ? element : undefined;
}

function resolveScope(
  parent: HTMLElement,
  selector: string | undefined,
): HTMLElement | undefined {
  if (!selector) {
    return parent;
  }

  return queryHTMLElement(parent, selector);
}

type ExtractContext = {
  scopeIsTarget?: boolean;
};

function extractLeaf(
  scope: HTMLElement,
  schema: JsonLeafSchema,
  context: ExtractContext = {},
): unknown | undefined {
  let element: HTMLElement | undefined;

  if (schema.selector) {
    element = queryHTMLElement(scope, schema.selector);
  } else if (context.scopeIsTarget) {
    element = scope;
  } else {
    return undefined;
  }

  if (!element) {
    return undefined;
  }

  return parseLeafValue(getElementText(element), schema);
}

function extractObject(
  scope: HTMLElement,
  schema: JsonObjectSchema,
): Record<string, unknown> | undefined {
  const objectScope = resolveScope(scope, schema.selector);
  if (!objectScope) {
    return undefined;
  }

  const result: Record<string, unknown> = {};

  for (const [key, propertySchema] of Object.entries(schema.properties ?? {})) {
    const value = extractFromScope(objectScope, propertySchema, {});
    if (value !== undefined) {
      result[key] = value;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function extractArray(scope: HTMLElement, schema: JsonArraySchema): unknown[] | undefined {
  if (!schema.selector) {
    return undefined;
  }

  const elements = scope.querySelectorAll(schema.selector);
  if (elements.length === 0) {
    return undefined;
  }

  const itemsSchema = schema.items;
  if (itemsSchema === undefined) {
    return undefined;
  }

  const values: unknown[] = [];

  for (const element of elements) {
    const value = extractFromScope(element as HTMLElement, itemsSchema, {
      scopeIsTarget: true,
    });
    if (value !== undefined) {
      values.push(value);
    }
  }

  return values.length > 0 ? values : undefined;
}

function extractFromScope(
  scope: HTMLElement,
  schema: JsonSchemaNode,
  context: ExtractContext,
): unknown | undefined {
  if (typeof schema === "boolean") {
    return undefined;
  }

  const type = normalizeType(schema);
  if (type === "object") {
    return extractObject(scope, schema as JsonObjectSchema);
  }
  if (type === "array") {
    return extractArray(scope, schema as JsonArraySchema);
  }

  return extractLeaf(scope, schema as JsonLeafSchema, context);
}

export function extractData(
  root: HTMLElement,
  schema: JsonObjectSchema,
): Record<string, unknown> {
  const extracted = extractObject(root, schema);
  return extracted ?? {};
}

export function validateExtractedData(
  validator: SchemaValidator,
  data: unknown,
): { valid: true } | { valid: false; errors: ValidationError[] } {
  const valid = validator.validate(data);

  if (valid) {
    return { valid: true };
  }

  return { valid: false, errors: validator.errors() ?? [] };
}

export function extractAndValidate(
  root: HTMLElement,
  schema: JsonObjectSchema,
  validator: SchemaValidator,
): Record<string, unknown> {
  const data = extractData(root, schema);
  const validation = validateExtractedData(validator, data);

  if (!validation.valid) {
    throw new DataExtractionError(
      `Extracted data failed schema validation: ${formatValidationErrors(validation.errors)}`,
      validation.errors,
    );
  }

  return data;
}
