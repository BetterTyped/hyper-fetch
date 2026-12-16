import { toColumnType } from "codegen/readers/trailbase/trailbase.type-map";
import type { JsonSchema } from "codegen/readers/trailbase/trailbase.types";

describe("Codegen [ TrailBase type map ]", () => {
  it.each<[string, JsonSchema, ReturnType<typeof toColumnType>]>([
    ["an integer", { type: "integer" }, { type: { kind: "number" }, nullable: false }],
    ["a nullable real", { type: ["null", "number"] }, { type: { kind: "number" }, nullable: true }],
    ["a text", { type: "string" }, { type: { kind: "string" }, nullable: false }],
    ["a boolean", { type: "boolean" }, { type: { kind: "boolean" }, nullable: false }],
    ["an object", { type: "object" }, { type: { kind: "json" }, nullable: false }],
    ["an array", { type: ["array", "null"] }, { type: { kind: "json" }, nullable: true }],
    [
      "an ANY column",
      { type: ["number", "string", "boolean", "object", "array", "null"] },
      { type: { kind: "unknown" }, nullable: true },
    ],
    ["a property without a type", {}, { type: { kind: "unknown" }, nullable: false }],
    ["a type the map does not know", { type: "date" }, { type: { kind: "unknown" }, nullable: false }],
    ["a type named like an Object member", { type: "constructor" }, { type: { kind: "unknown" }, nullable: false }],
    [
      "an anyOf with null",
      { anyOf: [{ type: "null" }, { type: "object" }] },
      { type: { kind: "json" }, nullable: true },
    ],
    ["a oneOf without null", { oneOf: [{ type: "object" }] }, { type: { kind: "json" }, nullable: false }],
  ])("should map %s", (_, property, expected) => {
    expect(toColumnType(property)).toStrictEqual(expected);
  });

  it("should follow a $ref to tell whether a jsonschema column is nullable", () => {
    const defs: Record<string, JsonSchema> = {
      doc: { anyOf: [{ type: "null" }, { $ref: "#/$defs/upload" }] },
      upload: { type: "object" },
      self: { $ref: "#/$defs/self" },
    };

    expect(toColumnType({ $ref: "#/$defs/doc" }, defs)).toStrictEqual({ type: { kind: "json" }, nullable: true });
    expect(toColumnType({ $ref: "#/$defs/upload" }, defs)).toStrictEqual({ type: { kind: "json" }, nullable: false });
    expect(toColumnType({ $ref: "#/$defs/missing" }, defs)).toStrictEqual({ type: { kind: "json" }, nullable: false });
    // A reference to itself ends instead of recursing forever
    expect(toColumnType({ $ref: "#/$defs/self" }, defs)).toStrictEqual({ type: { kind: "json" }, nullable: false });
  });
});
