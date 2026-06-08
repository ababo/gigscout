import { Validator, type OutputUnit } from "@cfworker/json-schema";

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
    if (
      key === "$schema" ||
      key === "selector" ||
      key === "parse" ||
      key === "transform" ||
      key === "branch"
    ) {
      continue;
    }
    cleaned[key] = stripSchemaForValidation(value);
  }

  return cleaned;
}

function formatValidationErrorLine(error: ValidationError): string {
  const path = error.instancePath || "/";
  const message = error.message ?? error.keyword;
  return `${path} ${message}`;
}

function formatValidationErrors(errors: ValidationError[]): string {
  return errors.map(formatValidationErrorLine).join("; ");
}

function snapshotForValidationLog(data: unknown): unknown {
  try {
    const snapshot = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    const job = snapshot.job;
    if (job && typeof job === "object" && !Array.isArray(job)) {
      const description = (job as Record<string, unknown>).description;
      if (typeof description === "string" && description.length > 300) {
        (job as Record<string, unknown>).description =
          `${description.slice(0, 300)}… [truncated for log]`;
      }
    }
    return snapshot;
  } catch {
    return data;
  }
}

/** Single validation failure log (one console.error, no duplicate dumps). */
export function logExtractedValidationFailure(
  label: string,
  extractedData: unknown,
  errors: ValidationError[],
): void {
  const errorLines = errors.map((error) => `  - ${formatValidationErrorLine(error)}`);
  const payload = snapshotForValidationLog(extractedData);
  console.error(
    `[gigscout] ${label}: validation failed\n` +
      `Errors:\n${errorLines.join("\n")}\n` +
      `Extracted data:\n${JSON.stringify(payload, null, 2)}`,
  );
}

function mapValidationError(error: OutputUnit): ValidationError {
  return {
    instancePath: error.instanceLocation,
    schemaPath: error.keywordLocation,
    keyword: error.keyword,
    message: error.error,
  };
}

export function compileValidator(schema: JsonObjectSchema): SchemaValidator {
  const cleaned = stripSchemaForValidation(schema) as object;
  const validator = new Validator(cleaned, "7", false);
  let lastErrors: ValidationError[] | null = null;

  return {
    validate: (data) => {
      const result = validator.validate(data);
      lastErrors = result.errors.map(mapValidationError);
      return result.valid;
    },
    errors: () => lastErrors,
  };
}

export type ParseKind = "currency" | "percentage";

export type JsonRefSchema = {
  $ref: string;
  selector?: string;
  transform?: string;
  parse?: string;
};

export type JsonSchemaNode =
  | JsonObjectSchema
  | JsonArraySchema
  | JsonLeafSchema
  | JsonRefSchema
  | JsonUnionSchema
  | boolean;

export type JsonUnionSchema = {
  anyOf?: readonly JsonSchemaNode[];
  oneOf?: readonly JsonSchemaNode[];
  [key: string]: unknown;
};

export type JsonObjectSchema = {
  type: "object";
  selector?: string;
  /** When set on a union member object, that arm is used when this selector matches in scope. */
  branch?: string;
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
  /** Pipe-separated steps applied to DOM text before type coercion, e.g. replace(...)|replace(...). */
  transform?: string;
  /** Pipe-separated type coercion steps applied after transform, e.g. currency|percentage. */
  parse?: string;
  enum?: readonly string[];
  [key: string]: unknown;
};

export class DataExtractionError extends Error {
  readonly validationErrors: ValidationError[];
  readonly extractedData: unknown;

  constructor(
    message: string,
    validationErrors: ValidationError[] = [],
    extractedData?: unknown,
  ) {
    super(message);
    this.name = "DataExtractionError";
    this.validationErrors = validationErrors;
    this.extractedData = extractedData;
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

const STRICT_NUMERIC_PATTERN = /^-?\d+(?:\.\d+)?$/;

function parseStrictNumericString(value: string): number | undefined {
  const normalized = trimText(value).replace(/,/g, "");
  if (!STRICT_NUMERIC_PATTERN.test(normalized)) {
    return undefined;
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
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

  const parsed = parseStrictNumericString(value);
  if (parsed === undefined) {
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
  const parsed = parseStrictNumericString(value);
  if (parsed === undefined) {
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

function parseNumber(text: string, parseAttr?: string): number | undefined {
  if (parseAttr === "currency") {
    return parseCurrency(text);
  }
  if (parseAttr === "percentage") {
    return parsePercentage(text);
  }

  return parseStrictNumericString(text);
}

function readQuotedString(
  input: string,
  start: number,
): { value: string; end: number } | undefined {
  const quote = input[start];
  if (quote !== '"' && quote !== "'") {
    return undefined;
  }

  let value = "";
  let index = start + 1;

  while (index < input.length) {
    const character = input[index];
    if (character === "\\") {
      if (index + 1 >= input.length) {
        return undefined;
      }

      const escaped = input[index + 1];
      if (escaped === "n") {
        value += "\n";
      } else if (escaped === "t") {
        value += "\t";
      } else if (escaped === "r") {
        value += "\r";
      } else if (
        escaped === "\\" ||
        escaped === '"' ||
        escaped === "'" ||
        escaped === "|"
      ) {
        value += escaped;
      } else {
        return undefined;
      }

      index += 2;
      continue;
    }

    if (character === quote) {
      return { value, end: index + 1 };
    }

    value += character;
    index += 1;
  }

  return undefined;
}

function readRegexLiteral(
  input: string,
  start: number,
): { pattern: RegExp; end: number } | undefined {
  if (input[start] !== "/") {
    return undefined;
  }

  let patternSource = "";
  let index = start + 1;

  while (index < input.length) {
    const character = input[index];
    if (character === "\\") {
      if (index + 1 >= input.length) {
        return undefined;
      }

      patternSource += character + input[index + 1];
      index += 2;
      continue;
    }

    if (character === "/") {
      let flags = "";
      while (index + 1 < input.length && /[dgimsuy]/.test(input[index + 1] ?? "")) {
        index += 1;
        flags += input[index];
      }

      try {
        return { pattern: new RegExp(patternSource, flags), end: index + 1 };
      } catch {
        return undefined;
      }
    }

    patternSource += character;
    index += 1;
  }

  return undefined;
}

function readReplaceFirstArg(
  input: string,
  start: number,
): { pattern: RegExp | string; end: number } | undefined {
  if (input[start] === "/") {
    const regex = readRegexLiteral(input, start);
    if (!regex) {
      return undefined;
    }

    return { pattern: regex.pattern, end: regex.end };
  }

  const literal = readQuotedString(input, start);
  if (!literal) {
    return undefined;
  }

  return { pattern: literal.value, end: literal.end };
}

function parseReplaceCall(
  parseAttr: string,
): { pattern: RegExp | string; replacement: string } | undefined {
  const trimmed = parseAttr.trim();
  const header = /^replace\s*\(/i.exec(trimmed);
  if (!header) {
    return undefined;
  }

  let index = header[0].length;
  while (index < trimmed.length && /\s/.test(trimmed[index] ?? "")) {
    index += 1;
  }

  const firstArg = readReplaceFirstArg(trimmed, index);
  if (!firstArg) {
    return undefined;
  }

  index = firstArg.end;
  while (index < trimmed.length && /\s/.test(trimmed[index] ?? "")) {
    index += 1;
  }

  if (trimmed[index] !== ",") {
    return undefined;
  }

  index += 1;
  while (index < trimmed.length && /\s/.test(trimmed[index] ?? "")) {
    index += 1;
  }

  const secondArg = readQuotedString(trimmed, index);
  if (!secondArg) {
    return undefined;
  }

  index = secondArg.end;
  while (index < trimmed.length && /\s/.test(trimmed[index] ?? "")) {
    index += 1;
  }

  if (trimmed[index] !== ")" || index + 1 !== trimmed.length) {
    return undefined;
  }

  return { pattern: firstArg.pattern, replacement: secondArg.value };
}

function applyReplace(
  text: string,
  pattern: RegExp | string,
  replacement: string,
): string {
  if (pattern instanceof RegExp) {
    return text.replace(pattern, replacement);
  }

  return text.replace(pattern, replacement);
}

function splitPipeline(attr: string): string[] {
  const segments: string[] = [];
  let current = "";
  let index = 0;
  let parenDepth = 0;
  let quote: '"' | "'" | undefined;
  let inRegex = false;

  while (index < attr.length) {
    const character = attr[index];

    if (quote) {
      if (character === "\\" && index + 1 < attr.length) {
        current += character + attr[index + 1];
        index += 2;
        continue;
      }
      if (character === quote) {
        quote = undefined;
      }
      current += character;
      index += 1;
      continue;
    }

    if (inRegex) {
      if (character === "\\" && index + 1 < attr.length) {
        current += character + attr[index + 1];
        index += 2;
        continue;
      }
      if (character === "/") {
        inRegex = false;
      }
      current += character;
      index += 1;
      continue;
    }

    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      index += 1;
      continue;
    }

    if (character === "/") {
      inRegex = true;
      current += character;
      index += 1;
      continue;
    }

    if (character === "(") {
      parenDepth += 1;
      current += character;
      index += 1;
      continue;
    }

    if (character === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += character;
      index += 1;
      continue;
    }

    if (character === "\\" && attr[index + 1] === "|") {
      current += "|";
      index += 2;
      continue;
    }

    if (character === "|" && parenDepth === 0 && !quote) {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        segments.push(trimmed);
      }
      current = "";
      index += 1;
      continue;
    }

    current += character;
    index += 1;
  }

  const trimmed = current.trim();
  if (trimmed.length > 0) {
    segments.push(trimmed);
  }

  return segments;
}

function applyTransformStep(text: string, step: string): string {
  const replaceCall = parseReplaceCall(step);
  if (replaceCall) {
    return applyReplace(text, replaceCall.pattern, replaceCall.replacement);
  }

  return text;
}

function applyTransformPipeline(text: string, transformAttr?: string): string {
  if (!transformAttr) {
    return text;
  }

  let working = text;
  for (const step of splitPipeline(transformAttr)) {
    working = applyTransformStep(working, step);
  }

  return working;
}

function parseNumberWithPipeline(text: string, parseAttr?: string): number | undefined {
  if (!parseAttr) {
    return parseNumber(text);
  }

  let working = trimText(text);
  let parsed: number | undefined;

  for (const step of splitPipeline(parseAttr)) {
    if (step === "currency") {
      parsed = parseCurrency(working);
    } else if (step === "percentage") {
      parsed = parsePercentage(working);
    } else {
      return undefined;
    }

    if (parsed === undefined) {
      return undefined;
    }

    working = String(parsed);
  }

  return parsed;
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
  const trimmed = trimText(text);
  const transformed = applyTransformPipeline(trimmed, schema.transform);
  const type = schema.type;

  if (type === "boolean") {
    return parseBoolean(transformed);
  }

  if (schema.enum) {
    return parseEnum(transformed, schema.enum);
  }

  if (type === "number" || type === "integer") {
    const parsed = parseNumberWithPipeline(transformed, schema.parse);
    if (parsed === undefined) {
      return undefined;
    }
    if (type === "integer" && !Number.isInteger(parsed)) {
      return undefined;
    }
    return parsed;
  }

  if (type === "string") {
    return transformed.length === 0 ? undefined : transformed;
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

const EXTRACTION_ANNOTATION_KEYS = ["selector", "transform", "parse"] as const;

function mergeExtractionAnnotations(
  source: Record<string, unknown>,
  target: JsonSchemaNode,
): JsonSchemaNode {
  if (typeof target === "boolean") {
    return target;
  }

  const merged: Record<string, unknown> = {
    ...(target as Record<string, unknown>),
  };

  for (const key of EXTRACTION_ANNOTATION_KEYS) {
    if (source[key] !== undefined) {
      merged[key] = source[key];
    }
  }

  return merged as JsonSchemaNode;
}

function resolveSchemaNode(
  schema: JsonSchemaNode,
  context: SchemaContext,
): JsonSchemaNode {
  if (typeof schema === "boolean") {
    return schema;
  }

  const record = schema as Record<string, unknown>;
  const ref = record.$ref;
  if (typeof ref === "string" && ref.startsWith("#/definitions/")) {
    const name = ref.slice("#/definitions/".length);
    const resolved = context.definitions[name];
    if (resolved !== undefined) {
      const resolvedNode = resolveSchemaNode(resolved, context);
      return mergeExtractionAnnotations(record, resolvedNode);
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

function getUnionVariants(schema: JsonSchemaNode): readonly JsonSchemaNode[] | undefined {
  if (typeof schema === "boolean") {
    return undefined;
  }

  const record = schema as JsonUnionSchema;
  if (Array.isArray(record.anyOf) && record.anyOf.length > 0) {
    return record.anyOf;
  }
  if (Array.isArray(record.oneOf) && record.oneOf.length > 0) {
    return record.oneOf;
  }

  return undefined;
}

function getSchemaConst(
  propertySchema: JsonSchemaNode,
  context: SchemaContext,
): unknown | undefined {
  const resolved = resolveSchemaNode(propertySchema, context);
  if (typeof resolved === "boolean") {
    return undefined;
  }

  const constValue = (resolved as { const?: unknown }).const;
  return constValue === undefined ? undefined : constValue;
}

function injectConstProperties(
  result: Record<string, unknown>,
  schema: JsonObjectSchema,
  context: SchemaContext,
): Record<string, unknown> {
  const enriched = { ...result };

  for (const [key, propertySchema] of Object.entries(schema.properties ?? {})) {
    const constValue = getSchemaConst(propertySchema, context);
    if (constValue !== undefined) {
      enriched[key] = constValue;
    }
  }

  return enriched;
}

function getBranchSelector(schema: JsonObjectSchema): string | undefined {
  const branch = schema.branch;
  return typeof branch === "string" && branch.length > 0 ? branch : undefined;
}

function extractUnion(
  scope: HTMLElement,
  schema: JsonSchemaNode,
  context: SchemaContext,
): Record<string, unknown> | undefined {
  const variants = getUnionVariants(schema);
  if (!variants) {
    return undefined;
  }

  for (const variant of variants) {
    const resolved = resolveSchemaNode(variant, context);
    if (normalizeType(resolved) !== "object") {
      continue;
    }

    const objectSchema = resolved as JsonObjectSchema;
    const branchSelector = getBranchSelector(objectSchema);
    if (!branchSelector) {
      continue;
    }

    if (!queryHTMLElement(scope, branchSelector)) {
      continue;
    }

    const extracted = extractObject(scope, objectSchema, context);
    if (!extracted) {
      continue;
    }

    return extracted;
  }

  return undefined;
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

  const enriched = injectConstProperties(result, schema, context);
  return Object.keys(enriched).length > 0 ? enriched : undefined;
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

  const constValue = getSchemaConst(schema, schemaContext);
  if (constValue !== undefined) {
    return constValue;
  }

  const resolved = resolveSchemaNode(schema, schemaContext);
  const unionVariants = getUnionVariants(resolved);
  if (unionVariants) {
    return extractUnion(scope, resolved, schemaContext);
  }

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
      data,
    );
  }

  return data;
}
