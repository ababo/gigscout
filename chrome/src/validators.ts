import type { SchemaValidator, ValidationError } from "./schema-validation";
import {
  validateJobObservedData,
  validateWorkHistoryItemObservedData,
} from "../generated/validators";

function toSchemaValidator(validate: {
  (data: unknown): boolean;
  errors?: ValidationError[] | null;
}): SchemaValidator {
  return {
    validate: (data) => Boolean(validate(data)),
    errors: () => validate.errors ?? null,
  };
}

export const jobObservedDataValidator = toSchemaValidator(
  validateJobObservedData,
);

export const workHistoryItemObservedDataValidator = toSchemaValidator(
  validateWorkHistoryItemObservedData,
);
