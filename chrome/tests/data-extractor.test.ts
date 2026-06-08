import { describe, expect, it } from "vitest";
import {
  DataExtractionError,
  compileValidator,
  extractAndValidate,
  extractData,
  type JsonObjectSchema,
} from "../src/data-extractor";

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
    const root = html(`<div><span class="stamp">Prefix 2 days ago</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        age: {
          type: "string",
          selector: ".stamp",
          transform: "replace(/^Prefix\\s+/, '')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ age: "2 days ago" });
  });

  it("applies transform replace with a string literal pattern", () => {
    const root = html(`<div><span>Prefix hello</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        text: {
          type: "string",
          selector: "span",
          transform: `replace("Prefix ", "")`,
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
          transform: "replace(/^Prefix\\s+/, '')",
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
          transform:
            "replace(/^Rate:\\s*/, '')|replace(/\\/hr$/, '')",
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
      <div class="panel">
        <span class="metric">size small</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        size: {
          $ref: "#/definitions/SizeLabel",
          selector: ".metric",
          transform: `replace("size small", "small")`,
        },
      },
      definitions: {
        SizeLabel: {
          type: "string",
          enum: ["small", "medium", "large"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      size: "small",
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
        kind: { const: "alpha" },
        rate: { type: "number", selector: ".rate" },
      },
    };

    expect(extractData(root, schema)).toEqual({ kind: "alpha" });
  });

  it("resolves definition refs and extracts empty nested objects", () => {
    const root = html(`
      <div class="panel">
        <h4><span>Primary title</span></h4>
        <div class="body"><p>Primary body</p></div>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        primary: { $ref: "#/definitions/PrimaryBlock" },
        secondary: { $ref: "#/definitions/SecondaryBlock" },
      },
      definitions: {
        PrimaryBlock: {
          type: "object",
          properties: {
            title: { type: "string", selector: "h4 span" },
            body: { type: "string", selector: ".body p" },
          },
        },
        SecondaryBlock: {
          type: "object",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      primary: { title: "Primary title", body: "Primary body" },
      secondary: {},
    });
  });

  it("extracts nested object fields within parent scope", () => {
    const root = html(`
      <div class="outer">
        <section class="inner">
          <span class="label">Buffalo</span>
        </section>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        inner: {
          type: "object",
          properties: {
            label: { type: "string", selector: ".label" },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ inner: { label: "Buffalo" } });
  });

  it("narrows nested object scope when the object has a selector", () => {
    const root = html(`
      <div>
        <section class="inner">
          <span class="label">Buffalo</span>
        </section>
        <span class="label">Remote</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        inner: {
          type: "object",
          selector: ".inner",
          properties: {
            label: { type: "string", selector: ".label" },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ inner: { label: "Buffalo" } });
  });

  it("ignores array fields without a selector", () => {
    const root = html(`
      <ul>
        <li class="tag">alpha</li>
        <li class="tag">beta</li>
      </ul>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        tags: {
          type: "array",
          items: { type: "string", selector: ".tag" },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("extracts all array matches when type is array", () => {
    const root = html(`
      <ul>
        <li class="tag">alpha</li>
        <li class="tag">beta</li>
      </ul>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        tags: {
          type: "array",
          selector: ".tag",
          items: { type: "string" },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      tags: ["alpha", "beta"],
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

  it("extracts multiple scalar fields from each array item", () => {
    const root = html(`
      <ul>
        <li class="item"><span class="k">a:</span><span class="v">1</span></li>
        <li class="item"><span class="k">b:</span><span class="w">2</span></li>
      </ul>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        pairs: {
          type: "array",
          selector: ".item",
          items: {
            type: "object",
            properties: {
              key: {
                type: "string",
                selector: ".k",
                transform: 'replace(":", "")',
              },
              value: { type: "string", selector: ".v, .w" },
            },
          },
        },
      },
    };

    expect(extractData(root, schema)).toEqual({
      pairs: [
        { key: "a", value: "1" },
        { key: "b", value: "2" },
      ],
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

  it("omits number fields when text is not a strict numeric string", () => {
    const root = html(`<div><span class="rating">5.00 of 1 review</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        reviewCount: {
          type: "number",
          selector: ".rating",
          transform: "replace(/^.* of (\\d+) reviews$/, '$1')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("parses review count from singular review text after transform", () => {
    const root = html(`<div><span class="rating">5.00 of 1 review</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        reviewCount: {
          type: "number",
          selector: ".rating",
          transform: "replace(/^.* of (\\d+) reviews?$/, '$1')",
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ reviewCount: 1 });
  });

  it("omits currency fields when digits are followed by garbage", () => {
    const root = html(`<div><span class="amount">$1,234.50 total spent</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        amount: { type: "number", selector: ".amount", parse: "currency" },
      },
    };

    expect(extractData(root, schema)).toEqual({});
  });

  it("parses currency values", () => {
    const root = html(`<div><span class="amount">$1,234.50</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        amount: { type: "number", selector: ".amount", parse: "currency" },
      },
    };

    expect(extractData(root, schema)).toEqual({ amount: 1234.5 });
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
        <span class="ratio">100%</span>
        <span class="share">15</span>
      </div>
    `);

    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        ratio: {
          type: "number",
          selector: ".ratio",
          parse: "percentage",
        },
        share: { type: "number", selector: ".share", parse: "percentage" },
      },
    };

    expect(extractData(root, schema)).toEqual({ ratio: 1, share: 0.15 });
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
    const root = html(`<div><span class="level">gamma</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        level: {
          type: "string",
          selector: ".level",
          enum: ["alpha", "beta", "gamma"],
        },
      },
    };

    expect(extractData(root, schema)).toEqual({ level: "gamma" });
  });

  it("omits enum values that do not match", () => {
    const root = html(`<div><span class="level">unknown</span></div>`);
    const schema: JsonObjectSchema = {
      type: "object",
      properties: {
        level: {
          type: "string",
          selector: ".level",
          enum: ["alpha", "gamma"],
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
      extractAndValidate(root, schema, compileValidator(schema)),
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
      extractAndValidate(root, schema, compileValidator(schema)),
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
      extractAndValidate(root, schema, compileValidator(schema)),
    ).toThrow(DataExtractionError);
  });
});
