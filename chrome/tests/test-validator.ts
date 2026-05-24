import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import {
  stripSchemaForValidation,
  type SchemaValidator,
} from "../src/schema-validation";
import type { JsonObjectSchema } from "../src/data-extractor";

export function compileTestValidator(schema: JsonObjectSchema): SchemaValidator {
  const ajv = new Ajv({
    allErrors: true,
    strict: false,
    code: { source: true, esm: true },
  });
  const validate = ajv.compile(
    stripSchemaForValidation(schema) as object,
  );
  let moduleCode = standaloneCode(ajv, validate);
  moduleCode = moduleCode
    .replace(/export const \w+ = /g, "")
    .replace(/export default \w+;/g, "");
  const fnId = moduleCode.match(/function (validate\d+)/)?.[1];

  if (!fnId) {
    throw new Error("Failed to compile test validator");
  }

  type StandaloneValidate = ((data: unknown) => boolean) & {
    errors?: ReturnType<SchemaValidator["errors"]>;
  };

  const fn = new Function(
    `${moduleCode}; return ${fnId};`,
  )() as StandaloneValidate;

  return {
    validate: (data) => Boolean(fn(data)),
    errors: () => fn.errors ?? null,
  };
}
