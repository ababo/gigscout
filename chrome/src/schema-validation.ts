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

export function formatValidationErrors(errors: ValidationError[]): string {
  return errors
    .map((error) => {
      const path = error.instancePath || "/";
      const message = error.message ?? error.keyword;
      return `${path} ${message}`;
    })
    .join("; ");
}
