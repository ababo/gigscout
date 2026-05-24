import { describe, expect, it } from "vitest";
import {
  DataExtractionError,
  extractAndValidate,
  extractData,
  type JsonObjectSchema,
} from "../src/data-extractor";
import { compileTestValidator } from "./test-validator";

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

  it("ignores fields without a selector", () => {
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
