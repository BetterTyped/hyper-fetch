import type { ColumnType } from "../../emitters/presets/table-model.types";
import type { PostgrestProperty } from "./postgrest.types";

/** Postgres types, as PostgREST names them in `format`, that `supabase gen types` types as `string` */
const stringFormats = new Set([
  "text",
  "uuid",
  "character",
  "character varying",
  "bpchar",
  "varchar",
  "citext",
  "date",
  "time",
  "timetz",
  "time with time zone",
  "time without time zone",
  "timestamp",
  "timestamptz",
  "timestamp with time zone",
  "timestamp without time zone",
  "interval",
  "bytea",
  "vector",
]);

/** The marks PostgREST appends to a column's comment: `Note:` and a line per primary or foreign key */
const notesPattern = /(?:^|\n+)Note:(?:\nThis is a (?:Primary Key\.<pk\/>|Foreign Key to `[^`]*`\.<fk [^>]*\/>))+$/;

/** Whether PostgREST marks the column as part of the primary key */
export const isPrimaryKey = (property: PostgrestProperty) => property.description?.includes("<pk/>") === true;

/** The column's own comment, without the key notes PostgREST appends, or undefined when it has none */
export const getComment = (description: string | undefined) => {
  const comment = description?.replace(notesPattern, "").trim();
  return comment || undefined;
};

/** The enum name of a `format` such as `api.post_status`: the type's name without its schema */
export const getEnumName = (format: string) => format.slice(format.lastIndexOf(".") + 1);

/**
 * The type of a column from its property in the PostgREST document, the way `supabase gen types` types the Postgres
 * type `format` names: numbers and booleans by `type`, JSON, string types and enums by `format`, and every other
 * Postgres type, such as `inet` or `point`, as `unknown`. `enums` holds the names of the enums found in the document,
 * so an array of enums, which carries no labels, is typed by its `format`.
 */
export const toColumnType = (property: PostgrestProperty, enums: ReadonlySet<string> = new Set()): ColumnType => {
  const { format, type } = property;
  if (format?.endsWith("[]")) {
    return { kind: "array", item: toColumnType({ type: property.items?.type, format: format.slice(0, -2) }, enums) };
  }
  if (format === "json" || format === "jsonb") {
    return { kind: "json" };
  }
  if (type === "integer" || type === "number") {
    return { kind: "number" };
  }
  if (type === "boolean") {
    return { kind: "boolean" };
  }
  if (type === "string" && (!format || stringFormats.has(format))) {
    return { kind: "string" };
  }
  if (format && (property.enum || enums.has(getEnumName(format)))) {
    return { kind: "enum", name: getEnumName(format) };
  }
  if (type === "array" && !format) {
    return { kind: "array", item: property.items ? toColumnType(property.items, enums) : { kind: "unknown" } };
  }
  return { kind: "unknown" };
};
