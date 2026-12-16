import * as fs from "fs-extra";
import * as path from "node:path";
import * as prettier from "prettier";

import type { CollectionsConfig } from "./emitters/presets/presets.config";
import type { CollectionTypes, SkippedTable } from "./emitters/presets/presets.emitter";
import { emitCollections, emitTableTypes, getTableSchemas } from "./emitters/presets/presets.emitter";
import { printDoc } from "./emitters/presets/presets.utils";
import type { DatabaseModel } from "./emitters/presets/table-model.types";
import { emitSchemas } from "./emitters/schema/schema";
import { readPostgres } from "./readers/postgres/postgres.reader";
import { readPostgrest } from "./readers/postgrest/postgrest.reader";
import type { ColumnFixes } from "./readers/postgrest/postgrest.types";
import { readTrailbase } from "./readers/trailbase/trailbase.reader";

/** Where a database entry reads its tables from */
export type DatabaseReaderOptions =
  | {
      /** Reads the catalog of a Postgres schema over a connection string */
      reader: "postgres";
      /** The connection string */
      source: string;
      /** The schema whose tables are read */
      schema: string;
    }
  | {
      /** Reads the document PostgREST serves at its root */
      reader: "postgrest";
      /** The URL of the PostgREST root, or a saved copy of its document relative to `cwd` */
      source: string;
      /** Headers sent when `source` is a URL */
      headers?: Record<string, string>;
      /** What the document leaves out, per table */
      columns?: ColumnFixes;
    }
  | {
      /** Reads the record APIs of a TrailBase server */
      reader: "trailbase";
      /** The server's URL */
      source: string;
      /** The server's `config.textproto`, relative to `cwd`, which lists the record APIs */
      config: string;
      /** Headers sent with every schema request */
      headers?: Record<string, string>;
    };

export type GenerateDatabaseOptions = DatabaseReaderOptions & {
  /** Names the files: `<name>.types.ts`, `<name>.schemas.ts` and `<name>.db.ts` */
  name: string;
  /** The directory the files are written to, relative to `cwd` */
  output: string;
  /** The directory `output` is relative to */
  cwd: string;
  emit?: { collections?: CollectionsConfig };
};

export type GenerateDatabaseResult = {
  /** Every file the entry generates, with whether it was written */
  files: { path: string; changed: boolean }[];
  /** Tables that got types but no collection, with the reason */
  skipped: SkippedTable[];
  /** Tables the reader could not read, so they got neither types nor a collection, with the reason */
  unread: SkippedTable[];
};

const prettierOptions: prettier.Options = {
  parser: "typescript",
  printWidth: 120,
  trailingComma: "all",
};

/** Writes a file when its content differs from the file on disk, so watchers and bundlers are not woken for nothing */
const writeIfChanged = async (filePath: string, code: string) => {
  const changed = !fs.existsSync(filePath) || fs.readFileSync(filePath, "utf8") !== code;
  if (changed) {
    await fs.mkdirp(path.dirname(filePath));
    await fs.writeFile(filePath, code);
  }
  return { path: filePath, changed };
};

/** Reads the model of a database entry with its reader */
const readModel = async (
  options: DatabaseReaderOptions,
  cwd: string,
): Promise<{ model: DatabaseModel; unread: SkippedTable[] }> => {
  if (options.reader === "postgres") {
    return { model: await readPostgres({ connectionString: options.source, schema: options.schema }), unread: [] };
  }
  if (options.reader === "postgrest") {
    const { source, headers, columns } = options;
    return { model: await readPostgrest({ source, cwd, headers, columns }), unread: [] };
  }
  const configPath = path.resolve(cwd, options.config);
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Cannot find the TrailBase config at ${configPath}. Set config to the path of traildepot/config.textproto.`,
    );
  }
  return readTrailbase({
    url: options.source,
    config: fs.readFileSync(configPath, "utf8"),
    configPath: options.config,
    headers: options.headers,
  });
};

/**
 * The schema of Supabase's `Database` type the tables are in: the entry's schema, or the one PostgREST serves for the
 * `Accept-Profile` header, `public` by default
 */
const getDatabaseSchema = (options: DatabaseReaderOptions) => {
  if (options.reader === "postgres") {
    return options.schema;
  }
  const header = Object.entries(options.headers ?? {}).find(([name]) => name.toLowerCase() === "accept-profile");
  return header?.[1] ?? "public";
};

/** The import path of the file `supabase gen types` wrote, from the directory the collections are written to */
const getSupabaseTypesModule = (file: string, { cwd, directory }: { cwd: string; directory: string }) => {
  const absolute = path.resolve(cwd, file);
  if (!fs.existsSync(absolute)) {
    throw new Error(
      `Cannot find the Supabase types at ${absolute}. Set emit.collections.types.supabase to the file \`supabase gen types\` writes.`,
    );
  }
  const relative = path
    .relative(directory, absolute)
    .split(path.sep)
    .join("/")
    .replace(/(\.d)?\.ts$/, "");
  return relative.startsWith(".") ? relative : `./${relative}`;
};

/**
 * Generates the files of a database entry: `<name>.types.ts` with `Row`, `Insert` and `Update` types per table, and,
 * with `emit.collections`, `<name>.db.ts` with one collection per table made with the preset, and `<name>.schemas.ts`
 * with the generated schema each collection checks rows with, unless `validate` is `false`. With
 * `emit.collections.types.supabase` the collections are typed with Supabase's `Database` type instead, and no types
 * file is written.
 */
export const generateDatabase = async ({
  name,
  output,
  cwd,
  emit,
  ...reader
}: GenerateDatabaseOptions): Promise<GenerateDatabaseResult> => {
  const { model, unread } = await readModel(reader, cwd);
  const header = printDoc(
    `Generated by @hyper-fetch/cli from ${model.source}.\nDo not edit it: run \`hyper-fetch generate\` again after the schema changes.`,
  ).trimEnd();
  const directory = path.resolve(cwd, output);

  const supabaseTypes = emit?.collections?.types?.supabase;
  const files: GenerateDatabaseResult["files"] = [];
  // With Supabase's types the collections take their row types from them, so the entry prints none of its own
  if (!supabaseTypes) {
    const code = await prettier.format(emitTableTypes(model, header), prettierOptions);
    files.push(await writeIfChanged(path.join(directory, `${name}.types.ts`), code));
  }
  if (!emit?.collections) {
    return { files, skipped: [], unread };
  }

  const types: CollectionTypes = supabaseTypes
    ? {
        from: "supabase",
        module: getSupabaseTypesModule(supabaseTypes, { cwd, directory }),
        schema: getDatabaseSchema(reader),
      }
    : { from: "generated", module: `./${name}.types` };
  const collections = emitCollections({
    model,
    config: emit.collections,
    types,
    schemasModule: `./${name}.schemas`,
    header,
  });
  if (emit.collections.validate !== false && collections.tables.length > 0) {
    const schemas = await emitSchemas(getTableSchemas({ model, tables: collections.tables, types }));
    files.push(await writeIfChanged(path.join(directory, `${name}.schemas.ts`), schemas));
  }
  const code = await prettier.format(collections.code, prettierOptions);
  files.push(await writeIfChanged(path.join(directory, `${name}.db.ts`), code));
  return { files, skipped: collections.skipped, unread };
};
