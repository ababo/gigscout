import {
  validateJobObservedData,
  validateWorkHistoryItemObservedData,
} from "../generated/validators";

export type ValidationError = {
  instancePath: string;
  schemaPath: string;
  keyword: string;
  message?: string;
  params?: Record<string, unknown>;
};

export type SchemaValidator = {
  validate: (data: unknown) => boolean;
  errors: () => ValidationError[] | null | undefined;
};

export function stripSchemaForValidation(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(stripSchemaForValidation);
  }

  if (typeof node !== "object" || node === null) {
    return node;
  }

  const record = node as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key === "$schema" || key === "selector" || key === "parse") {
      continue;
    }
    cleaned[key] = stripSchemaForValidation(value);
  }

  return cleaned;
}

function formatValidationErrors(errors: ValidationError[]): string {
  return errors
    .map((error) => {
      const path = error.instancePath || "/";
      const message = error.message ?? error.keyword;
      return `${path} ${message}`;
    })
    .join("; ");
}

function toSchemaValidator(validate: {
  (data: unknown): boolean;
  errors?: ValidationError[] | null;
}): SchemaValidator {
  return {
    validate: (data) => Boolean(validate(data)),
    errors: () => validate.errors ?? null,
  };
}

export const jobObservedDataValidator = toSchemaValidator(validateJobObservedData);

export const workHistoryItemObservedDataValidator = toSchemaValidator(
  validateWorkHistoryItemObservedData,
);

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

type SchemaContext = {
  definitions: Readonly<Record<string, JsonSchemaNode>>;
};

function schemaContextFromRoot(schema: JsonObjectSchema): SchemaContext {
  const definitions = schema.definitions;
  if (definitions && typeof definitions === "object" && !Array.isArray(definitions)) {
    return {
      definitions: definitions as Readonly<Record<string, JsonSchemaNode>>,
    };
  }

  return { definitions: {} };
}

function resolveSchemaNode(
  schema: JsonSchemaNode,
  context: SchemaContext,
): JsonSchemaNode {
  if (typeof schema === "boolean") {
    return schema;
  }

  const ref = (schema as { $ref?: string }).$ref;
  if (typeof ref === "string" && ref.startsWith("#/definitions/")) {
    const name = ref.slice("#/definitions/".length);
    const resolved = context.definitions[name];
    if (resolved !== undefined) {
      return resolveSchemaNode(resolved, context);
    }
  }

  return schema;
}

function extractLeaf(
  scope: HTMLElement,
  schema: JsonLeafSchema,
  context: ExtractContext = {},
): unknown | undefined {
  if (!schema.selector) {
    if (!context.scopeIsTarget) {
      return undefined;
    }

    return parseLeafValue(getElementText(scope), schema);
  }

  const element = queryHTMLElement(scope, schema.selector);
  if (!element) {
    return undefined;
  }

  return parseLeafValue(getElementText(element), schema);
}

function extractObject(
  scope: HTMLElement,
  schema: JsonObjectSchema,
  context: SchemaContext,
): Record<string, unknown> | undefined {
  const objectScope = resolveScope(scope, schema.selector);
  if (!objectScope) {
    return undefined;
  }

  const propertyEntries = Object.entries(schema.properties ?? {});
  if (propertyEntries.length === 0) {
    return {};
  }

  const result: Record<string, unknown> = {};

  for (const [key, propertySchema] of propertyEntries) {
    const value = extractFromScope(objectScope, propertySchema, context, {});
    if (value !== undefined) {
      result[key] = value;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function extractArray(
  scope: HTMLElement,
  schema: JsonArraySchema,
  context: SchemaContext,
): unknown[] | undefined {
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
    const value = extractFromScope(element as HTMLElement, itemsSchema, context, {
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
  schemaContext: SchemaContext,
  context: ExtractContext,
): unknown | undefined {
  if (typeof schema === "boolean") {
    return undefined;
  }

  const resolved = resolveSchemaNode(schema, schemaContext);
  const type = normalizeType(resolved);
  if (type === "object") {
    return extractObject(scope, resolved as JsonObjectSchema, schemaContext);
  }
  if (type === "array") {
    return extractArray(scope, resolved as JsonArraySchema, schemaContext);
  }

  return extractLeaf(scope, resolved as JsonLeafSchema, context);
}

export function extractData(
  root: HTMLElement,
  schema: JsonObjectSchema,
): Record<string, unknown> {
  const schemaContext = schemaContextFromRoot(schema);
  const extracted = extractObject(root, schema, schemaContext);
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
