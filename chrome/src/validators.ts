import type { SchemaValidator } from "./schema-validation";
import {
  validateJobObservedData,
  validateWorkHistoryItemObservedData,
} from "../generated/validators.mjs";

function toSchemaValidator(
  validate: (data: unknown) => boolean,
): SchemaValidator {
  const fn = validate as (data: unknown) => boolean & {
    errors?: ReturnType<SchemaValidator["errors"]>;
  };

  return {
    validate: (data) => Boolean(fn(data)),
    errors: () => fn.errors ?? null,
  };
}

export const jobObservedDataValidator = toSchemaValidator(
  validateJobObservedData,
);

export const workHistoryItemObservedDataValidator = toSchemaValidator(
  validateWorkHistoryItemObservedData,
);
