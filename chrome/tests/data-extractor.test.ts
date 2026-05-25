import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { describe, expect, it } from "vitest";
import {
  DataExtractionError,
  extractAndValidate,
  extractData,
  stripSchemaForValidation,
  type JsonObjectSchema,
  type SchemaValidator,
} from "../src/data-extractor";

function compileTestValidator(schema: JsonObjectSchema): SchemaValidator {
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

function html(markup: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container;
}

describe("extractData", () => {
  it("extracts scalar strings using the first selector match", () => {
    const root = html(`
      <div>
        <h1>First title</h1>
        <h1>Second title</h1>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "h1" },
      },
    };

    expect(extractData(root, schema)).toEqual({ title: "First title" });
  });

  it("ignores leaf fields without a selector", () => {
    const root = html(`<div><p>Hello</p></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "h1" },
        summary: { type: "string" },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("omits fields when the selector does not match", () => {
    const root = html(`<div><p>Hello</p></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "h1" },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("applies transform replace with a regex pattern", () => {
    const root = html(`<div><span class="posted">Posted 2 days ago</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        age: {
          type: "string",
          selector: ".posted",
          transform: "replace(/^Posted\\s+/, '')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ age: "2 days ago" });
  });

  it("applies transform replace with a string literal pattern", () => {
    const root = html(`<div><span>Posted hello</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: `replace("Posted ", "")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ text: "hello" });
  });

  it("keeps text when transform replace pattern does not match", () => {
    const root = html(`<div><span>hello</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: "replace(/^Posted\\s+/, '')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ text: "hello" });
  });

  it("supports escapes in transform replace string literals", () => {
    const root = html(`<div><span>\\nvalue</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: `replace("\\\\n", "\\n")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ text: "\nvalue" });
  });

  it("runs piped transform steps left to right", () => {
    const root = html(`<div><span>prefix: 42</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        value: {
          type: "string",
          selector: "span",
          transform: `replace("prefix: ", "")|replace("2", "9")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ value: "49" });
  });

  it("does not split transform pipelines on pipes inside quoted strings", () => {
    const root = html(`<div><span>a|b</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: `replace("|", "/")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ text: "a/b" });
  });

  it("treats backslash-pipe as a literal pipe inside transform steps", () => {
    const root = html(`<div><span>a|b</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: `replace("a\\|b", "c")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ text: "c" });
  });

  it("applies transform before boolean coercion", () => {
    const root = html(`<div><span>Payment: yes</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        verified: {
          type: "boolean",
          selector: "span",
          transform: `replace(/^Payment:\\s*/, "")`,
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ verified: true });
  });

  it("applies transform before number coercion", () => {
    const root = html(`<div><span>Rate: 42.5/hr</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        rate: {
          type: "number",
          selector: "span",
          transform: "replace(/^Rate:\\s*/, '')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ rate: 42.5 });
  });

  it("applies transform then parse currency in sequence", () => {
    const root = html(`<div><span>Total: $1,200</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        total: {
          type: "number",
          selector: "span",
          transform: `replace("Total: ", "")`,
          parse: "currency",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ total: 1200 });
  });

  it("applies transform replace before parse currency on cleaned digits", () => {
    const root = html(`<div><span>Total: $1,200</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        total: {
          type: "number",
          selector: "span",
          transform: "replace(/[^\\d.]/g, '')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ total: 1200 });
  });

  it("trims extracted text", () => {
    const root = html(`<div><p>  spaced value  </p></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "p" },
      },
    };

    expect(extractData(root, schema)).toEqual({ title: "spaced value" });
  });

  it("preserves selector and transform on properties that $ref an enum definition", () => {
    const root = html(`
      <div class="job-details">
        <span data-test="job-metrics-workload">Less than 30 hrs/week</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        numWeekHours: {
          $ref: "#/definitions/NumWeekHours",
          selector: '[data-test="job-metrics-workload"]',
          transform: `replace("Less than 30 hrs/week", "less_than_30")`,
        },
      },
      definitions: {
        NumWeekHours: {
          type: "string",
          enum: ["less_than_30", "more_than_30", "to_be_determined"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      numWeekHours: "less_than_30",
    });
  });

  it("extracts the first union arm whose @branch selector matches in scope", () => {
    const root = html(`
      <div class="panel">
        <div class="foo-panel"></div>
        <span class="foo-val">42</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        buzz: { $ref: "#/definitions/Buzz" },
      },
      definitions: {
        Buzz: {
          anyOf: [{ $ref: "#/definitions/Foo" }, { $ref: "#/definitions/Bar" }],
        },
        Foo: {
          type: "object",
          branch: ".foo-panel",
          properties: {
            type: { type: "string", const: "foo" },
            foo: { type: "number", selector: ".foo-val" },
          },
          required: ["type", "foo"],
        },
        Bar: {
          type: "object",
          branch: ".bar-panel",
          properties: {
            type: { type: "string", const: "bar" },
            bar: { type: "string", selector: ".bar-val" },
          },
          required: ["type", "bar"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      buzz: { type: "foo", foo: 42 },
    });
  });

  it("extracts the second union arm when only its @branch selector matches", () => {
    const root = html(`
      <div class="panel">
        <div class="bar-panel"></div>
        <span class="bar-val">hello</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        buzz: { $ref: "#/definitions/Buzz" },
      },
      definitions: {
        Buzz: {
          anyOf: [{ $ref: "#/definitions/Foo" }, { $ref: "#/definitions/Bar" }],
        },
        Foo: {
          type: "object",
          branch: ".foo-panel",
          properties: {
            type: { type: "string", const: "foo" },
            foo: { type: "number", selector: ".foo-val" },
          },
          required: ["type", "foo"],
        },
        Bar: {
          type: "object",
          branch: ".bar-panel",
          properties: {
            type: { type: "string", const: "bar" },
            bar: { type: "string", selector: ".bar-val" },
          },
          required: ["type", "bar"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      buzz: { type: "bar", bar: "hello" },
    });
  });

  it("prefers the first union arm when multiple @branch selectors match", () => {
    const root = html(`
      <div class="panel">
        <div class="foo-panel"></div>
        <div class="bar-panel"></div>
        <span class="foo-val">1</span>
        <span class="bar-val">2</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        buzz: { $ref: "#/definitions/Buzz" },
      },
      definitions: {
        Buzz: {
          anyOf: [{ $ref: "#/definitions/Foo" }, { $ref: "#/definitions/Bar" }],
        },
        Foo: {
          type: "object",
          branch: ".foo-panel",
          properties: {
            type: { type: "string", const: "foo" },
            foo: { type: "number", selector: ".foo-val" },
          },
          required: ["type", "foo"],
        },
        Bar: {
          type: "object",
          branch: ".bar-panel",
          properties: {
            type: { type: "string", const: "bar" },
            bar: { type: "string", selector: ".bar-val" },
          },
          required: ["type", "bar"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      buzz: { type: "foo", foo: 1 },
    });
  });

  it("skips union arms without a @branch selector", () => {
    const root = html(`
      <div class="panel">
        <div class="bar-panel"></div>
        <span class="bar-val">hello</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        buzz: { $ref: "#/definitions/Buzz" },
      },
      definitions: {
        Buzz: {
          anyOf: [{ $ref: "#/definitions/Foo" }, { $ref: "#/definitions/Bar" }],
        },
        Foo: {
          type: "object",
          properties: {
            type: { type: "string", const: "foo" },
            foo: { type: "number", selector: ".foo-val" },
          },
          required: ["type", "foo"],
        },
        Bar: {
          type: "object",
          branch: ".bar-panel",
          properties: {
            type: { type: "string", const: "bar" },
            bar: { type: "string", selector: ".bar-val" },
          },
          required: ["type", "bar"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      buzz: { type: "bar", bar: "hello" },
    });
  });

  it("omits union fields when no @branch selector matches", () => {
    const root = html(`<div class="panel"><p>other</p></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        buzz: { $ref: "#/definitions/Buzz" },
      },
      definitions: {
        Buzz: {
          anyOf: [{ $ref: "#/definitions/Foo" }, { $ref: "#/definitions/Bar" }],
        },
        Foo: {
          type: "object",
          branch: ".foo-panel",
          properties: {
            type: { type: "string", const: "foo" },
            foo: { type: "number", selector: ".foo-val" },
          },
          required: ["type", "foo"],
        },
        Bar: {
          type: "object",
          branch: ".bar-panel",
          properties: {
            type: { type: "string", const: "bar" },
            bar: { type: "string", selector: ".bar-val" },
          },
          required: ["type", "bar"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("assigns const properties unconditionally without selectors", () => {
    const root = html(`<div class="panel"><span class="type">wrong</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        type: { type: "string", const: "foo" },
        title: { type: "string", selector: "h1" },
      },
    };

    expect(extractData(root, schema)).toEqual({ type: "foo" });
  });

  it("assigns const-only schema values without a type field", () => {
    const root = html(`<div class="panel"></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        kind: { const: "hourly" },
        rate: { type: "number", selector: ".rate" },
      },
    };

    expect(extractData(root, schema)).toEqual({ kind: "hourly" });
  });

  it("resolves definition refs and extracts empty nested objects", () => {
    const root = html(`
      <div class="job-details">
        <h4><span>Job title</span></h4>
        <div data-test="Description"><p>Job body</p></div>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        job: { $ref: "#/definitions/JobObservedDetails" },
        client: { $ref: "#/definitions/JobClientObservedDetails" },
      },
      definitions: {
        JobObservedDetails: {
          type: "object",
          properties: {
            title: { type: "string", selector: "h4 span" },
            description: { type: "string", selector: '[data-test="Description"] p' },
          },
        },
        JobClientObservedDetails: {
          type: "object",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      job: { title: "Job title", description: "Job body" },
      client: {},
    });
  });

  it("extracts nested object fields within parent scope", () => {
    const root = html(`
      <div class="job">
        <section class="client">
          <span class="city">Buffalo</span>
        </section>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        client: {
          type: "object",
          properties: {
            city: { type: "string", selector: ".city" },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ client: { city: "Buffalo" } });
  });

  it("narrows nested object scope when the object has a selector", () => {
    const root = html(`
      <div>
        <section class="client">
          <span class="city">Buffalo</span>
        </section>
        <span class="city">Remote</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        client: {
          type: "object",
          selector: ".client",
          properties: {
            city: { type: "string", selector: ".city" },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ client: { city: "Buffalo" } });
  });

  it("ignores array fields without a selector", () => {
    const root = html(`
      <ul>
        <li class="skill">React</li>
        <li class="skill">Node.js</li>
      </ul>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        skills: {
          type: "array",
          items: { type: "string", selector: ".skill" },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("extracts all array matches when type is array", () => {
    const root = html(`
      <ul>
        <li class="skill">React</li>
        <li class="skill">Node.js</li>
      </ul>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        skills: {
          type: "array",
          selector: ".skill",
          items: { type: "string" },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      skills: ["React", "Node.js"],
    });
  });

  it("extracts array items as nested objects", () => {
    const root = html(`
      <div>
        <div class="row"><span class="name">A</span></div>
        <div class="row"><span class="name">B</span></div>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        rows: {
          type: "array",
          selector: ".row",
          items: {
            type: "object",
            properties: {
              name: { type: "string", selector: ".name" },
            },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      rows: [{ name: "A" }, { name: "B" }],
    });
  });

  it("parses numbers and integers", () => {
    const root = html(`
      <div>
        <span class="rate">42.5</span>
        <span class="count">7</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        rate: { type: "number", selector: ".rate" },
        count: { type: "integer", selector: ".count" },
      },
    };

    expect(extractData(root, schema)).toEqual({ rate: 42.5, count: 7 });
  });

  it("omits non-integer values for integer fields", () => {
    const root = html(`<div><span class="count">7.5</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        count: { type: "integer", selector: ".count" },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("parses currency values", () => {
    const root = html(`<div><span class="budget">$1,234.50</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        budget: { type: "number", selector: ".budget", parse: "currency" },
      },
    };

    expect(extractData(root, schema)).toEqual({ budget: 1234.5 });
  });

  it("parses currency values with k suffix", () => {
    const root = html(`
      <div>
        <span class="spent">$43.1K</span>
        <span class="rate">1.5k</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        spent: { type: "number", selector: ".spent", parse: "currency" },
        rate: { type: "number", selector: ".rate", parse: "currency" },
      },
    };

    expect(extractData(root, schema)).toEqual({ spent: 43100, rate: 1500 });
  });

  it("parses percentage values into 0..1 floats", () => {
    const root = html(`
      <div>
        <span class="hire-rate">100%</span>
        <span class="fee">15</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        hireRate: {
          type: "number",
          selector: ".hire-rate",
          parse: "percentage",
        },
        fee: { type: "number", selector: ".fee", parse: "percentage" },
      },
    };

    expect(extractData(root, schema)).toEqual({ hireRate: 1, fee: 0.15 });
  });

  it("parses booleans from text", () => {
    const root = html(`
      <div>
        <span class="verified">Yes</span>
        <span class="hidden">no</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        verified: { type: "boolean", selector: ".verified" },
        hidden: { type: "boolean", selector: ".hidden" },
      },
    };

    expect(extractData(root, schema)).toEqual({
      verified: true,
      hidden: false,
    });
  });

  it("extracts enum values case-insensitively", () => {
    const root = html(`<div><span class="level">expert</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        level: {
          type: "string",
          selector: ".level",
          enum: ["Entry", "Intermediate", "Expert"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ level: "Expert" });
  });

  it("omits enum values that do not match", () => {
    const root = html(`<div><span class="level">unknown</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        level: {
          type: "string",
          selector: ".level",
          enum: ["Entry", "Expert"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });
});

describe("extractAndValidate", () => {
  it("returns extracted data when it validates", () => {
    const root = html(`<div><h1>Title</h1></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "h1" },
      },
      required: ["title"],
      additionalProperties: false,
    };

    expect(
      extractAndValidate(root, schema, compileTestValidator(schema)),
    ).toEqual({ title: "Title" });
  });

  it("throws when required fields are missing after extraction", () => {
    const root = html(`<div><p>no title</p></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        title: { type: "string", selector: "h1" },
      },
      required: ["title"],
      additionalProperties: false,
    };

    expect(() =>
      extractAndValidate(root, schema, compileTestValidator(schema)),
    ).toThrow(DataExtractionError);
  });

  it("throws when extracted values have the wrong type", () => {
    const root = html(`<div><span class="count">not-a-number</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        count: { type: "number", selector: ".count" },
      },
      required: ["count"],
      additionalProperties: false,
    };

    expect(() =>
      extractAndValidate(root, schema, compileTestValidator(schema)),
    ).toThrow(DataExtractionError);
  });
});
