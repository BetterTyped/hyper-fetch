import type { ColumnType } from "../../emitters/presets/table-model.types";
import type { CatalogType } from "./postgres.types";

/**
 * Postgres types by the TypeScript type `supabase gen types` gives them. A type that is in none of these lists, such as
 * `inet`, `point` or a range, is `unknown`, as it is there.
 */
const typesByKind: Record<"boolean" | "number" | "string" | "json", readonly string[]> = {
  boolean: ["bool"],
  number: ["int2", "int4", "int8", "float4", "float8", "numeric"],
  string: [
    "bytea",
    "bpchar",
    "varchar",
    "date",
    "text",
    "citext",
    "time",
    "timetz",
    "timestamp",
    "timestamptz",
    "uuid",
    "vector",
    "interval",
  ],
  json: ["json", "jsonb"],
};

const kindByTypeName = new Map(
  Object.entries(typesByKind).flatMap(([kind, names]) => names.map((name) => [name, kind as keyof typeof typesByKind])),
);

/** The name an enum gets in the model: its own name in the schema being read, else qualified with its schema */
export const getEnumName = (type: Pick<CatalogType, "name" | "schema">, schema: string) => {
  return type.schema === schema ? type.name : `${type.schema}.${type.name}`;
};

/**
 * Maps a column's Postgres type to a column type the way `supabase gen types` does: domains take their base type,
 * arrays (`_text`) the type of their elements, enums the union of their labels, and both `json` and `jsonb` the `Json`
 * type.
 */
export const toColumnType = (typeId: string, types: ReadonlyMap<string, CatalogType>, schema: string): ColumnType => {
  const type = types.get(typeId);
  if (!type) {
    return { kind: "unknown" };
  }
  if (type.kind === "d") {
    return toColumnType(type.baseId, types, schema);
  }
  if (type.kind === "e") {
    return { kind: "enum", name: getEnumName(type, schema) };
  }
  if (type.name.startsWith("_") && type.elementId !== "0") {
    return { kind: "array", item: toColumnType(type.elementId, types, schema) };
  }
  return { kind: kindByTypeName.get(type.name) ?? "unknown" };
};
