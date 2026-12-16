import { createMockValue, createRandom } from "codegen/emitters/mocks/mock-value";

const mock = (schema: unknown, seed = "operation") => createMockValue(schema, createRandom(seed));

describe("Codegen [ Mock values ]", () => {
  describe("When the schema states a value", () => {
    it("should prefer const, example, examples, default and the first enum value, in that order", () => {
      expect(mock({ type: "string", const: "fixed", example: "example" })).toBe("fixed");
      expect(mock({ type: "string", example: "example", examples: ["first"], default: "default" })).toBe("example");
      expect(mock({ type: "string", examples: ["first", "second"], default: "default" })).toBe("first");
      expect(mock({ type: "string", default: "default", enum: ["a", "b"] })).toBe("default");
      expect(mock({ type: "string", enum: ["a", "b"] })).toBe("a");
    });

    it("should use an example of a whole object as it is", () => {
      const example = { id: 1, name: "Rex" };

      expect(mock({ type: "object", properties: { id: { type: "integer" } }, example })).toStrictEqual(example);
    });

    it("should use the examples of the fields of a generated object", () => {
      const value = mock({
        type: "object",
        properties: { id: { type: "integer", example: 7 }, status: { type: "string", enum: ["sold"] } },
      });

      expect(value).toStrictEqual({ id: 7, status: "sold" });
    });
  });

  describe("When generating values", () => {
    it("should give the same value for the same seed and another for another seed", () => {
      const schema = {
        type: "object",
        properties: { id: { type: "string", format: "uuid" }, count: { type: "integer" } },
      };

      expect(mock(schema, "getPet")).toStrictEqual(mock(schema, "getPet"));
      expect(mock(schema, "getPet")).not.toStrictEqual(mock(schema, "listPets"));
    });

    it.each([
      ["email", /^[a-z]+@example\.com$/],
      ["uuid", /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/],
      ["date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/],
      ["date", /^\d{4}-\d{2}-\d{2}$/],
      ["time", /^\d{2}:\d{2}:\d{2}$/],
      ["uri", /^https:\/\/example\.com\/[a-z]+$/],
      ["hostname", /^[a-z]+\.example\.com$/],
      ["ipv4", /^192\.0\.2\.\d{1,3}$/],
      ["ipv6", /^2001:db8::[\da-f]+$/],
      ["byte", /^[\w+/]+=*$/],
    ])("should give a %s string the shape of its format", (format, shape) => {
      expect(mock({ type: "string", format })).toMatch(shape);
    });

    it("should pick values by the name of a field without a format", () => {
      const value = mock({
        type: "object",
        properties: {
          email: { type: "string" },
          avatarUrl: { type: "string" },
          phone: { type: "string" },
          lastName: { type: "string" },
        },
      });

      expect(value).toStrictEqual({
        email: expect.stringMatching(/@example\.com$/),
        avatarUrl: expect.stringMatching(/^https:\/\/example\.com\//),
        phone: expect.stringMatching(/^\+1-555-01\d{2}$/),
        lastName: expect.any(String),
      });
    });

    it("should keep strings within their length limits", () => {
      expect(String(mock({ type: "string", minLength: 30 })).length).toBeGreaterThanOrEqual(30);
      expect(String(mock({ type: "string", format: "email", maxLength: 4 })).length).toBe(4);
    });

    it("should keep numbers within their limits and on their multiple", () => {
      Array.from({ length: 20 }, (_, index) => `seed-${index}`).forEach((seed) => {
        const integer = mock({ type: "integer", minimum: 0, exclusiveMinimum: true, maximum: 3 }, seed);
        const exclusive = mock({ type: "integer", exclusiveMinimum: 10, exclusiveMaximum: 12 }, seed);
        const number = mock({ type: "number", minimum: 1, maximum: 5, multipleOf: 0.5 }, seed);

        expect([1, 2, 3]).toContain(integer);
        expect(exclusive).toBe(11);
        expect(Number(number) * 2).toSatisfy(Number.isInteger);
        expect(number).toBeWithin(1, 5.01);
      });
    });

    it("should give arrays two items, within minItems and maxItems", () => {
      expect(mock({ type: "array", items: { type: "integer" } })).toHaveLength(2);
      expect(mock({ type: "array", minItems: 4, items: { type: "integer" } })).toHaveLength(4);
      expect(mock({ type: "array", maxItems: 1, items: { type: "integer" } })).toHaveLength(1);
      expect(mock({ type: "array", prefixItems: [{ const: "a" }, { const: 1 }, { const: true }] })).toStrictEqual([
        "a",
        1,
        true,
      ]);
    });

    it("should read OpenAPI 3.1 type arrays by their first type that is not null", () => {
      expect(mock({ type: ["null", "string"] })).toBeString();
      expect(mock({ type: ["null"] })).toBeNull();
    });

    it("should merge allOf parts and pick the first oneOf variant that is not null", () => {
      const merged = mock({
        allOf: [
          { type: "object", properties: { id: { const: 1 } } },
          { type: "object", properties: { name: { const: "Rex" } } },
        ],
        properties: { tag: { const: "dog" } },
      });

      expect(merged).toStrictEqual({ id: 1, name: "Rex", tag: "dog" });
      expect(mock({ oneOf: [{ type: "null" }, { const: "value" }] })).toBe("value");
      expect(mock({ anyOf: [{ const: 1 }, { const: 2 }] })).toBe(1);
    });

    it("should keep a field named __proto__ a field", () => {
      const value = mock({
        type: "object",
        properties: { ["__proto__"]: { const: { admin: true } }, id: { const: 1 } },
      });

      expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
      expect(Object.keys(value as object)).toStrictEqual(["__proto__", "id"]);
    });

    it("should fill a map with one entry", () => {
      expect(mock({ type: "object", additionalProperties: { type: "integer", const: 3 } })).toStrictEqual({ key: 3 });
    });

    it("should stop a schema that contains itself where it repeats", () => {
      const node: Record<string, unknown> = { type: "object", required: ["id", "parent"] };
      node.properties = {
        id: { const: 1 },
        parent: node,
        next: node,
        children: { type: "array", items: node },
      };

      expect(mock(node)).toStrictEqual({ id: 1, parent: null, children: [] });
    });

    it("should give null for a schema without a type", () => {
      expect(mock({})).toBeNull();
      expect(mock(null)).toBeNull();
    });
  });

  describe("When the schema is an edge case", () => {
    it("should give an array for a schema with items and no type", () => {
      expect(mock({ items: { type: "string", example: "a" } })).toStrictEqual(["a", "a"]);
    });

    it("should give a password in the password format", () => {
      expect(mock({ type: "string", format: "password" })).toMatch(/^[a-z]+-\d{4}$/);
    });

    it("should stay below a maximum marked exclusive the OpenAPI 3.0 way", () => {
      const seeds = ["a", "b", "c", "d", "e", "f", "g", "h"];

      seeds.forEach((seed) => {
        expect(mock({ type: "integer", minimum: 1, maximum: 3, exclusiveMaximum: true }, seed)).toBeOneOf([1, 2]);
      });
      expect(mock({ type: "integer", minimum: 5, exclusiveMaximum: true })).toBeGreaterThanOrEqual(5);
    });

    it("should round a multiple down when rounding up passes the maximum", () => {
      const seeds = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

      const values = seeds.map((seed) => mock({ type: "integer", minimum: 1, maximum: 7, multipleOf: 5 }, seed));

      expect(new Set(values)).toStrictEqual(new Set([5]));
    });

    it("should give an empty object for a map of itself", () => {
      const schema: Record<string, unknown> = { type: "object" };
      schema.additionalProperties = schema;

      expect(mock(schema)).toStrictEqual({});
    });

    it("should take the first part with a value when no part of allOf is an object", () => {
      expect(mock({ allOf: [{ type: "null" }, { type: "string", example: "text" }] })).toBe("text");
    });

    it("should give null when every variant is null", () => {
      expect(mock({ oneOf: [{ type: "null" }] })).toBeNull();
    });

    it("should give null for a schema that is only a variant of itself", () => {
      const schema: Record<string, unknown> = {};
      schema.oneOf = [schema];

      expect(mock(schema)).toBeNull();
    });
  });
});
