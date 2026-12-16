import type { ColumnType } from "../../emitters/presets/table-model.types";
import type { JsonSchema } from "./trailbase.types";

const typesByName: Record<string, ColumnType> = {
  integer: { kind: "number" },
  number: { kind: "number" },
  string: { kind: "string" },
  boolean: { kind: "boolean" },
  object: { kind: "json" },
  array: { kind: "json" },
};

const allowsNull = (schema: JsonSchema, defs: Record<string, JsonSchema>, seen: Set<string>): boolean => {
  if (schema.$ref) {
    const name = schema.$ref.replace("#/$defs/", "");
    const target = defs[name];
    return !seen.has(name) && target !== undefined && allowsNull(target, defs, new Set([...seen, name]));
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return (
    types.includes("null") ||
    [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].some((item) => allowsNull(item, defs, seen))
  );
};

/**
 * The type of a column from the JSON Schema of its property, as TrailBase writes it: `["null", "integer"]` is a
 * nullable number, and a column checked with `jsonschema(...)`, which comes as a `$ref` or `anyOf`, is JSON. A column
 * that takes several types, such as an `ANY` column, is `unknown`.
 */
export const toColumnType = (
  property: JsonSchema,
  defs: Record<string, JsonSchema> = {},
): { type: ColumnType; nullable: boolean } => {
  const nullable = allowsNull(property, defs, new Set());
  if (property.$ref || property.anyOf || property.oneOf) {
    return { type: { kind: "json" }, nullable };
  }
  const types = (Array.isArray(property.type) ? property.type : [property.type]).filter(
    (type): type is string => type !== undefined && type !== "null",
  );
  const [only] = types;
  const type =
    types.length === 1 && Object.hasOwn(typesByName, only) ? typesByName[only] : { kind: "unknown" as const };
  return { type, nullable };
};
