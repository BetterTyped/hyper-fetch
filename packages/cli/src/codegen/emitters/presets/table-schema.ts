import type { ColumnType, EnumModel, TableModel } from "./table-model.types";

/** The JSON types a column can take */
type JsonType = "string" | "number" | "boolean" | "object" | "array" | "null";

/** The part of JSON Schema (draft 2020-12) a table's schema uses */
export type TableJsonSchema = {
  type?: JsonType | JsonType[];
  enum?: (string | null)[];
  items?: TableJsonSchema;
  properties?: Record<string, TableJsonSchema>;
  required?: string[];
  title?: string;
  description?: string;
};

/** Every JSON value but `null`, the `NonNullable<Json>` of a `NOT NULL` json column */
const jsonValueTypes: JsonType[] = ["string", "number", "boolean", "object", "array"];

/**
 * The schema of a column type. It matches the type the emitter prints: `unknown` takes anything, a nullable json column
 * any JSON value, array items never `null`, and other nullable types also take `null`.
 */
const toTypeSchema = (
  type: ColumnType,
  nullable: boolean,
  { enums, at }: { enums: Map<string, string[]>; at: string },
): TableJsonSchema => {
  switch (type.kind) {
    case "json": {
      return nullable ? {} : { type: jsonValueTypes };
    }
    case "unknown": {
      return {};
    }
    case "enum": {
      const values = enums.get(type.name);
      if (!values) {
        throw new Error(`${at} has the enum type "${type.name}", which the database model does not have.`);
      }
      return { enum: nullable ? [...values, null] : values };
    }
    case "array": {
      return { type: nullable ? ["array", "null"] : "array", items: toTypeSchema(type.item, false, { enums, at }) };
    }
    default: {
      return { type: nullable ? [type.kind, "null"] : type.kind };
    }
  }
};

/**
 * Converts a table model to the JSON Schema its generated schema checks. One schema checks both what the server
 * returns and what an insert sends, so it describes the `Insert` type and accepts every `Row`:
 *
 * - every column is a property with its type, and `null` when the column is nullable;
 * - only the columns an insert must set are required, the ones that are not nullable and have no default;
 * - columns the backend computes are allowed with their type, because rows carry them;
 * - other properties are allowed, because a `select` can embed related rows;
 * - a view requires no column, and every column of it takes `null`, as its `Insert` type does.
 */
export const toTableJsonSchema = (table: TableModel, enums: EnumModel[]): TableJsonSchema => {
  const enumValues = new Map(enums.map((item) => [item.name, item.values]));
  const isView = table.kind === "view";
  const properties = Object.fromEntries(
    table.columns.map((column) => [
      column.name,
      {
        ...toTypeSchema(column.type, isView || column.nullable, {
          enums: enumValues,
          at: `Column "${column.name}" of ${table.name}`,
        }),
        ...(column.description ? { description: column.description } : {}),
      },
    ]),
  );
  const required = isView
    ? []
    : table.columns
        .filter((column) => !column.nullable && !column.hasDefault && !column.readOnly)
        .map((column) => column.name);

  return {
    title: table.name,
    ...(table.description ? { description: table.description } : {}),
    type: "object",
    properties,
    required,
  };
};
