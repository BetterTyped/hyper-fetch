import { loadDocument } from "../../document/document";
import type { DatabaseModel, EnumModel, TableModel } from "../../emitters/presets/table-model.types";
import { getComment, getEnumName, isPrimaryKey, toColumnType } from "./postgrest.type-map";
import type { ColumnFixes, PostgrestDefinition, ReadPostgrestOptions } from "./postgrest.types";

/** Where the document came from, without credentials or a query string, such as Supabase's `apikey` */
export const describeDocument = (source: string) => {
  try {
    const url = new URL(source);
    return `the PostgREST document at ${url.origin}${url.pathname}`;
  } catch {
    return `the PostgREST document in ${source}`;
  }
};

/** Throws on fixes that name a table or column the document does not have */
const assertColumnFixes = (tables: TableModel[], columns: ColumnFixes) => {
  Object.entries(columns).forEach(([name, fixes]) => {
    const table = tables.find((item) => item.name === name);
    if (!table) {
      throw new Error(`columns.${name} names a table the document does not have.`);
    }
    Object.entries(fixes).forEach(([option, names]) => {
      names?.forEach((column) => {
        if (!table.columns.some((item) => item.name === column)) {
          throw new Error(`columns.${name}.${option} names "${column}", which is not a column of ${name}.`);
        }
      });
    });
  });
};

/**
 * Reads the tables and views of a PostgREST root document, the Swagger 2.0 document PostgREST serves at `/`: columns,
 * their types, nullability from `required`, defaults, primary keys from the `<pk/>` notes, enums and comments.
 *
 * The document leaves out what `columns` fills in: identity and generated columns look like plain columns, so name
 * the ones inserts cannot set in `readOnly`, and the ones the database fills in without a `default` in the document,
 * such as identity and serial columns and `'{}'` defaults, in `hasDefault`.
 */
export const readPostgrestDocument = (
  definitions: Record<string, PostgrestDefinition>,
  { source, columns = {} }: { source: string; columns?: ColumnFixes },
): DatabaseModel => {
  const entries = Object.entries(definitions);
  if (entries.length === 0) {
    throw new Error(`${source} has no tables or views. Is it the root of a PostgREST server?`);
  }

  const enums = new Map<string, string[]>();
  entries.forEach(([, definition]) => {
    Object.values(definition.properties ?? {}).forEach((property) => {
      if (property.enum && property.format) {
        enums.set(getEnumName(property.format), property.enum.map(String));
      }
    });
  });
  const enumNames = new Set(enums.keys());

  const tables = entries.map(([name, definition]): TableModel => {
    const required = new Set(definition.required);
    const fixes = Object.hasOwn(columns, name) ? columns[name] : {};
    const properties = Object.entries(definition.properties ?? {});
    const comment = getComment(definition.description);
    return {
      name,
      kind: "table",
      primaryKey: properties.filter(([, property]) => isPrimaryKey(property)).map(([column]) => column),
      ...(comment ? { description: comment } : {}),
      columns: properties.map(([column, property]) => {
        const description = getComment(property.description);
        return {
          name: column,
          type: toColumnType(property, enumNames),
          nullable: !required.has(column),
          hasDefault: property.default !== undefined || fixes.hasDefault?.includes(column) === true,
          readOnly: fixes.readOnly?.includes(column) === true,
          ...(description ? { description } : {}),
        };
      }),
    };
  });
  assertColumnFixes(tables, columns);

  const enumModels: EnumModel[] = [...enums.entries()]
    .map(([name, values]) => ({ name, values }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return { source, tables, enums: enumModels };
};

/** Loads the PostgREST root document from a URL or a file, and reads its tables */
export const readPostgrest = async ({
  source,
  cwd,
  headers,
  columns,
}: ReadPostgrestOptions): Promise<DatabaseModel> => {
  const described = describeDocument(source);
  const { document } = await loadDocument({ source, cwd, headers });
  const definitions = (document.components?.schemas ?? {}) as Record<string, PostgrestDefinition>;
  return readPostgrestDocument(definitions, { source: described, columns });
};
