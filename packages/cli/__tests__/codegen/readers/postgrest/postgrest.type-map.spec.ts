import { getComment, isPrimaryKey, toColumnType } from "codegen/readers/postgrest/postgrest.type-map";
import type { PostgrestProperty } from "codegen/readers/postgrest/postgrest.types";

describe("Codegen [ PostgREST type map ]", () => {
  const enums = new Set(["post_status"]);

  it.each<[string, PostgrestProperty, ReturnType<typeof toColumnType>]>([
    ["int4", { type: "integer", format: "int32" }, { kind: "number" }],
    ["int8", { type: "integer", format: "int64" }, { kind: "number" }],
    ["numeric", { type: "number", format: "numeric" }, { kind: "number" }],
    ["bool", { type: "boolean", format: "boolean" }, { kind: "boolean" }],
    ["text", { type: "string", format: "text" }, { kind: "string" }],
    ["timestamptz", { type: "string", format: "timestamp with time zone" }, { kind: "string" }],
    ["varchar", { type: "string", format: "character varying" }, { kind: "string" }],
    ["a string without a format", { type: "string" }, { kind: "string" }],
    ["jsonb", { format: "jsonb" }, { kind: "json" }],
    ["json", { format: "json" }, { kind: "json" }],
    ["inet", { type: "string", format: "inet" }, { kind: "unknown" }],
    ["oid", { type: "string", format: "oid" }, { kind: "unknown" }],
    ["an untyped property", {}, { kind: "unknown" }],
    ["an enum", { type: "string", format: "api.post_status", enum: ["draft"] }, { kind: "enum", name: "post_status" }],
    [
      "text[]",
      { type: "array", format: "text[]", items: { type: "string" } },
      { kind: "array", item: { kind: "string" } },
    ],
    [
      "integer[]",
      { type: "array", format: "integer[]", items: { type: "integer" } },
      { kind: "array", item: { kind: "number" } },
    ],
    [
      "an array of enums, which carries no labels",
      { type: "array", format: "api.post_status[]", items: { type: "string" } },
      { kind: "array", item: { kind: "enum", name: "post_status" } },
    ],
    [
      "an array of a type the map does not know",
      { type: "array", format: "inet[]", items: { type: "string" } },
      { kind: "array", item: { kind: "unknown" } },
    ],
    [
      "an array without a format",
      { type: "array", items: { type: "boolean" } },
      { kind: "array", item: { kind: "boolean" } },
    ],
    ["an array without items", { type: "array" }, { kind: "array", item: { kind: "unknown" } }],
  ])("should map %s", (_, property, expected) => {
    expect(toColumnType(property, enums)).toStrictEqual(expected);
  });

  it("should find the primary key notes", () => {
    expect(isPrimaryKey({ description: "Note:\nThis is a Primary Key.<pk/>" })).toBeTrue();
    expect(
      isPrimaryKey({ description: "Note:\nThis is a Foreign Key to `users.id`.<fk table='users' column='id'/>" }),
    ).toBeFalse();
    expect(isPrimaryKey({})).toBeFalse();
  });

  it.each([
    ["Note:\nThis is a Primary Key.<pk/>", undefined],
    [
      "Note:\nThis is a Primary Key.<pk/>\nThis is a Foreign Key to `users.id`.<fk table='users' column='id'/>",
      undefined,
    ],
    ["Shown in lists\n\nNote:\nThis is a Primary Key.<pk/>", "Shown in lists"],
    ["Shown in lists", "Shown in lists"],
    ["Note: kept, it is not a key note", "Note: kept, it is not a key note"],
    [undefined, undefined],
  ])("should keep only the comment of %j", (description, expected) => {
    expect(getComment(description)).toBe(expected);
  });
});
