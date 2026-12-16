import * as lodash from "lodash";

import type { SchemaDefinition } from "../schema/schema";
import type { CollectionsConfig, TableConfig } from "./presets.config";
import { matchesGlob, printDoc, printKey, printLiteralKey, toTypeName } from "./presets.utils";
import type { ColumnModel, ColumnType, DatabaseModel, TableModel } from "./table-model.types";
import { toTableJsonSchema } from "./table-schema";

/**
 * Where the row types of the collections come from: the types file the emitter wrote, or the `Database` type
 * `supabase gen types` wrote, read in one of its schemas
 */
export type CollectionTypes =
  | { from: "generated"; module: string }
  | { from: "supabase"; module: string; schema: string };

/** A table the emitter wrote no collection for, and why */
export type SkippedTable = { table: string; reason: string };

type PresetName = CollectionsConfig["preset"];

/** How the collections of a preset are imported and declared */
type Preset = {
  module: string;
  factory: string;
  /** The option that names the table: `table`, or `api` for a TrailBase record API */
  tableOption: "table" | "api";
  /**
   * Whether the preset takes a socket: every collection gets it, only collections of live tables get it, or none
   */
  socket: "required" | "optional" | "none";
  /** The per-table options of the config the preset accepts, besides `key` */
  options: readonly (keyof TableConfig)[];
};

const presets: Record<PresetName, Preset> = {
  postgrest: {
    module: "@hyper-fetch/postgrest/db",
    factory: "postgrestCollection",
    tableOption: "table",
    socket: "none",
    options: ["version", "select", "gcTime"],
  },
  supabase: {
    module: "@hyper-fetch/supabase/db",
    factory: "supabaseCollection",
    tableOption: "table",
    socket: "required",
    options: ["version", "stable", "select", "gcTime"],
  },
  trailbase: {
    module: "@hyper-fetch/trailbase/db",
    factory: "trailbaseCollection",
    tableOption: "api",
    socket: "optional",
    options: ["version", "pageSize"],
  },
};

/** Supabase's `Json` type, so `json` and `jsonb` columns get the same type from both tools */
const jsonType = "export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];";

/** The names of the types printed for a table */
export const getTableTypeNames = (table: string) => {
  const base = toTypeName(table);
  return { row: `${base}Row`, insert: `${base}Insert`, update: `${base}Update` };
};

const printType = (type: ColumnType): string => {
  switch (type.kind) {
    case "json": {
      return "Json";
    }
    case "enum": {
      return toTypeName(type.name);
    }
    case "array": {
      return `${printType(type.item)}[]`;
    }
    default: {
      return type.kind;
    }
  }
};

/** A column's type as `supabase gen types` prints it: `unknown` takes no `null`, and a `NOT NULL` json column none */
const printColumnType = (column: ColumnModel, nullable = column.nullable) => {
  if (column.type.kind === "unknown") {
    return "unknown";
  }
  if (column.type.kind === "json" && !nullable) {
    return "NonNullable<Json>";
  }
  return nullable ? `${printType(column.type)} | null` : printType(column.type);
};

const printObject = (fields: string[]) => (fields.length > 0 ? `{\n${fields.join("\n")}\n}` : "Record<string, never>");

/**
 * `Insert` and `Update` follow `supabase gen types`: generated and `GENERATED ALWAYS` columns are `?: never`, columns
 * with a default, identity or `null` are optional in inserts, every column is optional in updates, and a view's
 * columns are all optional and nullable.
 */
const printWriteField = (table: TableModel, column: ColumnModel, mode: "insert" | "update") => {
  const key = printKey(column.name);
  if (column.readOnly) {
    return `  ${key}?: never;`;
  }
  if (table.kind === "view") {
    return `  ${key}?: ${printColumnType(column, true)};`;
  }
  const optional = mode === "update" || column.nullable || column.hasDefault;
  return `  ${key}${optional ? "?" : ""}: ${printColumnType(column)};`;
};

/** Throws when two tables or enums would print types of the same name, such as `post_titles` and `postTitles` */
const assertUniqueTypeNames = (model: DatabaseModel) => {
  const owners = new Map<string, string>();
  const names = [
    ...model.tables.flatMap((table) => Object.values(getTableTypeNames(table.name)).map((type) => [type, table.name])),
    ...model.enums.map((item) => [toTypeName(item.name), item.name]),
    ["Json", "the Json type"],
  ];
  names.forEach(([type, owner]) => {
    const other = owners.get(type);
    if (other && other !== owner) {
      throw new Error(`"${other}" and "${owner}" would both be typed as ${type}. Rename one of them.`);
    }
    owners.set(type, owner);
  });
};

/**
 * Prints the types of a database: the `Json` type, a union per enum, and `Row`, `Insert` and `Update` per table and
 * view. Types follow `supabase gen types`, so they match the ones that tool writes for the same table.
 */
export const emitTableTypes = (model: DatabaseModel, header: string) => {
  assertUniqueTypeNames(model);
  const enums = model.enums.map(
    (item) =>
      `export type ${toTypeName(item.name)} = ${item.values.map((value) => JSON.stringify(value)).join(" | ") || "never"};`,
  );
  const tables = model.tables.map((table) => {
    const names = getTableTypeNames(table.name);
    const row = table.columns.map(
      (column) => `${printDoc(column.description, "  ")}  ${printKey(column.name)}: ${printColumnType(column)};`,
    );
    const insert = table.columns.map((column) => printWriteField(table, column, "insert"));
    const update = table.columns.map((column) => printWriteField(table, column, "update"));
    return [
      `${printDoc(table.description)}export type ${names.row} = ${printObject(row)};`,
      `export type ${names.insert} = ${printObject(insert)};`,
      `export type ${names.update} = ${printObject(update)};`,
    ].join("\n\n");
  });

  return [header, jsonType, ...enums, ...tables].join("\n\n").concat("\n");
};

const isKeyType = (type: ColumnType) => ["string", "number", "enum"].includes(type.kind);

/** The key of a table, or why it has none a collection can use */
const resolveKey = (table: TableModel, config: TableConfig | undefined): { key: string } | { reason: string } => {
  const configHint = `Name its key in emit.collections.tables.${table.name}.key`;
  if (config?.key) {
    return { key: config.key };
  }
  if (table.kind === "view") {
    return { reason: `it is a view, and views have no primary key. ${configHint}.` };
  }
  if (!table.primaryKey) {
    return { reason: `the backend does not say which column is its primary key. ${configHint}.` };
  }
  if (table.primaryKey.length === 0) {
    return { reason: `it has no primary key. ${configHint}.` };
  }
  if (table.primaryKey.length > 1) {
    return {
      reason: `its primary key has ${table.primaryKey.length} columns (${table.primaryKey.join(", ")}), and a collection keys rows by one. ${configHint}, if one column is unique.`,
    };
  }
  return { key: table.primaryKey[0] };
};

/** Throws on options that name a table or column that does not exist, or that the preset does not accept */
const assertTableConfig = (preset: PresetName, table: TableModel, config: TableConfig) => {
  const path = `emit.collections.tables.${table.name}`;
  const columns = new Set(table.columns.map((column) => column.name));
  const assertColumn = (option: string, column: string) => {
    if (!columns.has(column)) {
      throw new Error(`${path}.${option} names "${column}", which is not a column of ${table.name}.`);
    }
  };

  Object.keys(config).forEach((option) => {
    if (option !== "key" && !presets[preset].options.includes(option as keyof TableConfig)) {
      throw new Error(`${path}.${option} is not an option of the ${preset} preset.`);
    }
  });
  if (config.key) {
    assertColumn("key", config.key);
    const keyColumn = table.columns.find((column) => column.name === config.key);
    if (keyColumn && !isKeyType(keyColumn.type)) {
      throw new Error(`${path}.key names "${config.key}", which is not a string or a number column.`);
    }
  }
  if (config.version) {
    assertColumn("version", config.version);
  }
  config.stable?.forEach((column) => assertColumn("stable", column));
};

/** Whether the collection of a table gets the socket */
const takesSocket = (preset: Preset, table: TableModel) =>
  preset.socket === "required" || (preset.socket === "optional" && table.live === true);

/** The options object of one collection: the table and key from the schema, every other option from the config */
const printOptions = (preset: Preset, { table, key }: { table: TableModel; key: string }, config?: TableConfig) => {
  const entries = [
    "client",
    ...(takesSocket(preset, table) ? ["socket"] : []),
    `${preset.tableOption}: ${JSON.stringify(table.name)}`,
    `key: ${JSON.stringify(key)}`,
    ...preset.options.flatMap((option) =>
      config?.[option] === undefined ? [] : [`${option}: ${JSON.stringify(config[option])}`],
    ),
  ];
  return `{ ${entries.join(", ")} }`;
};

/**
 * The `Row` and `Insert` types of a collection. A view takes `Row` alone from `Database`, because `supabase gen types`
 * prints no `Insert` for a view Postgres cannot update.
 */
const getRowTypes = (types: CollectionTypes, table: TableModel) => {
  if (types.from === "generated") {
    const names = getTableTypeNames(table.name);
    return [names.row, names.insert];
  }
  const group = table.kind === "view" ? "Views" : "Tables";
  const base = `Database[${JSON.stringify(types.schema)}]["${group}"][${JSON.stringify(table.name)}]`;
  return table.kind === "view" ? [`${base}["Row"]`] : [`${base}["Row"]`, `${base}["Insert"]`];
};

/** The import of the row types of the tables, from the types file or Supabase's file */
const printTypeImports = (types: CollectionTypes, tables: TableModel[]) => {
  if (tables.length === 0) {
    return [];
  }
  const names =
    types.from === "supabase" ? ["Database"] : tables.flatMap((table) => getRowTypes(types, table).toReversed());
  return [`import type { ${names.join(", ")} } from "${types.module}";`];
};

/** The name of a table's generated schema: `post_titles` becomes `postTitlesSchema` */
export const getSchemaName = (table: string) => `${lodash.lowerFirst(toTypeName(table))}Schema`;

/**
 * The generated schemas of the tables that got a collection, for `emitSchemas`, with the imports of their types. Each
 * one's input type is the table's `Insert` type, and its output type its `Row` type.
 */
export const getTableSchemas = ({
  model,
  tables,
  types,
}: {
  model: DatabaseModel;
  tables: TableModel[];
  types: CollectionTypes;
}): { schemas: SchemaDefinition[]; imports: string[] } => {
  const schemas = tables.map((table) => {
    const [row, insert = row] = getRowTypes(types, table);
    return {
      name: getSchemaName(table.name),
      schema: toTableJsonSchema(table, model.enums),
      input: insert,
      output: row,
    };
  });
  return { schemas, imports: printTypeImports(types, tables) };
};

/**
 * Prints `<name>.db.ts`: a `createCollections` function that returns one collection per table, made with the preset.
 * With `validate` (the default) each collection takes the table's generated schema from `schemasModule`, which checks
 * the rows the server returns and the rows an insert sends. With `validate: false` it is typed with
 * `rowType<Row, Insert>()` from the types file or from Supabase's `Database` type, and rows are not checked. The table and key come from the schema. Every
 * other option comes from the config, because a wrong guess, such as a `version` column, loses writes without an error.
 *
 * Tables are emitted when `include` matches them (every table by default), `exclude` does not, and they have a key.
 * Every table left out for want of a key is returned with the reason.
 */
export const emitCollections = ({
  model,
  config,
  types,
  schemasModule,
  header,
}: {
  model: DatabaseModel;
  config: CollectionsConfig;
  /** Where the row types come from, such as `{ from: "generated", module: "./app.types" }` */
  types: CollectionTypes;
  /** The module the generated schemas are imported from, such as `./app.schemas` */
  schemasModule: string;
  header: string;
}): { code: string; skipped: SkippedTable[]; tables: TableModel[] } => {
  const preset = presets[config.preset];
  const tableConfigs = config.tables ?? {};
  // Own keys only, so a table named `constructor` or `__proto__` never reads the prototype as its options
  const getTableConfig = (name: string) => (Object.hasOwn(tableConfigs, name) ? tableConfigs[name] : undefined);

  Object.entries(tableConfigs).forEach(([name, tableConfig]) => {
    const table = model.tables.find((item) => item.name === name);
    if (!table) {
      throw new Error(`emit.collections.tables.${name} names a table the schema does not have.`);
    }
    assertTableConfig(config.preset, table, tableConfig);
  });

  const selected = model.tables.filter(
    (table) =>
      (!config.include || config.include.some((pattern) => matchesGlob(table.name, pattern))) &&
      !config.exclude?.some((pattern) => matchesGlob(table.name, pattern)),
  );

  const skipped: SkippedTable[] = [];
  const collections: { table: TableModel; key: string }[] = [];
  selected.forEach((table) => {
    const result = resolveKey(table, getTableConfig(table.name));
    if ("reason" in result) {
      skipped.push({ table: table.name, reason: result.reason });
      return;
    }
    const keyColumn = table.columns.find((column) => column.name === result.key);
    if (keyColumn && !isKeyType(keyColumn.type)) {
      skipped.push({ table: table.name, reason: `its primary key "${result.key}" is not a string or a number.` });
      return;
    }
    collections.push({ table, key: result.key });
  });

  const validate = config.validate !== false;
  const tables = collections.map(({ table }) => table);
  // A preset whose socket is optional takes one only when a collection subscribes with it
  const socket = collections.some(({ table }) => takesSocket(preset, table)) ? preset.socket : "none";
  const params = {
    required: "{ client, socket }: { client: ClientInstance; socket: SocketInstance }",
    optional: "{ client, socket }: { client: ClientInstance; socket?: SocketInstance }",
    none: "{ client }: { client: ClientInstance }",
  }[socket];
  const members = collections.map(({ table, key }) => {
    const options = printOptions(preset, { table, key }, getTableConfig(table.name));
    const schema = validate ? getSchemaName(table.name) : `rowType<${getRowTypes(types, table).join(", ")}>()`;
    return `  ${printLiteralKey(table.name)}: ${preset.factory}(${schema}, ${options}),`;
  });

  const code = [
    header,
    [
      `import type { ClientInstance } from "@hyper-fetch/core";`,
      ...(validate ? [] : [`import { rowType } from "@hyper-fetch/db";`]),
      ...(socket === "none" ? [] : [`import type { SocketInstance } from "@hyper-fetch/sockets";`]),
      `import { ${preset.factory} } from "${preset.module}";`,
    ].join("\n"),
    ...(validate && tables.length > 0
      ? [`import { ${tables.map((table) => getSchemaName(table.name)).join(", ")} } from "${schemasModule}";`]
      : []),
    ...(validate ? [] : printTypeImports(types, tables)),
    [
      `/**`,
      ` * One collection per table, made with \`${preset.factory}\`. Pass the result to \`createDb\`.`,
      ` *`,
      ` * @example`,
      ` * const db = createDb(createCollections(${socket === "none" ? "{ client }" : "{ client, socket }"}));`,
      ` */`,
      `export const createCollections = (${params}) => ({`,
      ...members,
      `});`,
    ].join("\n"),
  ].join("\n\n");

  return { code: `${code}\n`, skipped, tables };
};
