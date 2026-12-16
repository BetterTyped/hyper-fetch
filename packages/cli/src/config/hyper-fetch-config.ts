import * as fs from "fs-extra";
import { createJiti } from "jiti";
import * as path from "node:path";
import { z } from "zod";

import { postgresEmitSchema, trailbaseEmitSchema } from "../codegen/emitters/presets/presets.config";
import { INTEGRITY_PATTERN } from "../registry/integrity";

const sdkEntrySchema = z.object({
  name: z
    .string()
    .regex(/^[\w.-]+$/, "Use letters, digits, `.`, `_` and `-`, it names the file")
    .describe("Names the file: `<name>.sdk.ts`"),
  source: z
    .string()
    .min(1)
    .describe("A URL, or a path relative to the config file. OpenAPI 3 or Swagger 2.0, JSON or YAML."),
  output: z.string().min(1).describe("The directory the SDK is written to, relative to the config file"),
  headers: z.record(z.string(), z.string()).optional().describe("Headers sent when `source` is a URL"),
  reader: z.literal("openapi").optional().describe("The default: OpenAPI 3 or Swagger 2.0, told apart by the document"),
  integrity: z
    .string()
    .regex(INTEGRITY_PATTERN, "Use `sha256-` followed by the base64 hash")
    .optional()
    .describe("The `sha256-<base64>` hash the schema must match, checked before every generation"),
  emit: z
    .object({
      mocks: z.boolean().optional().describe("Writes `<name>.mocks.ts` with a mock of every operation"),
      collections: z
        .boolean()
        .optional()
        .describe("Writes `<name>.db.ts` with a `@hyper-fetch/db` collection for every resource"),
    })
    .optional()
    .describe("The files to generate next to `<name>.sdk.ts`, which is always generated"),
  collections: z
    .object({
      validate: z
        .boolean()
        .optional()
        .describe("Validates rows with generated schemas in `<name>.schemas.ts`. `false` writes `rowType<T>()`."),
      resources: z
        .record(
          z.string(),
          z.object({
            key: z.string().optional().describe("The row field that is the key"),
            version: z.string().optional().describe("The row field that grows with every change, the `version`"),
            list: z
              .union([
                z.literal(false),
                z.object({
                  rows: z
                    .string()
                    .optional()
                    .describe("Dot path of the rows in the list response, such as `data.items`"),
                  cursor: z.string().optional().describe("Dot path of the next page's cursor, such as `meta.next`"),
                  cursorParam: z.string().optional().describe("The query param the cursor is sent in"),
                  where: z.array(z.string()).optional().describe("Query params sent as `eq` filters"),
                }),
              ])
              .optional()
              .describe("The list loader, or `false` to leave it out"),
          }),
        )
        .optional()
        .describe("What the schema does not tell about each collection, by collection name"),
    })
    .optional()
    .describe("How the collections of `<name>.db.ts` are written"),
});

/** A database read over a connection string, from which table types and collections are generated */
const postgresEntrySchema = sdkEntrySchema
  .omit({ headers: true, reader: true, integrity: true, collections: true })
  .extend({
    reader: z.literal("postgres").describe("Reads the tables of a Postgres schema from the catalog"),
    // Accepts `undefined` in its type, so `process.env.DATABASE_URL` needs no `!`, and says what to set when it is
    source: z
      .string()
      .min(1)
      .optional()
      .pipe(
        z.string({
          error: "Set it to a connection string, such as process.env.DATABASE_URL. The variable may be missing.",
        }),
      )
      .describe("A connection string. A role that can only connect is enough, the reader never reads rows."),
    schema: z.string().min(1).default("public").describe("The schema whose tables are read"),
    emit: postgresEmitSchema.optional(),
  })
  .strict();

/** The PostgREST root document, from which table types and collections are generated without a database connection */
const postgrestEntrySchema = sdkEntrySchema
  .omit({ reader: true, integrity: true, collections: true })
  .extend({
    reader: z.literal("postgrest").describe("Reads the tables of the document PostgREST serves at its root"),
    source: z
      .string()
      .min(1)
      .describe("The URL of the PostgREST root, or a saved copy of its document relative to the config file"),
    columns: z
      .record(
        z.string(),
        z
          .object({
            readOnly: z
              .array(z.string().min(1))
              .optional()
              .describe("Identity `ALWAYS` and generated columns, which inserts and updates cannot set"),
            hasDefault: z
              .array(z.string().min(1))
              .optional()
              .describe("Columns the database fills in that show no default, such as identity and serial columns"),
          })
          .strict(),
      )
      .optional()
      .describe("What the document leaves out, per table"),
    emit: postgresEmitSchema.optional(),
  })
  .strict();

/** A TrailBase server, whose record APIs get types and collections */
const trailbaseEntrySchema = sdkEntrySchema
  .omit({ reader: true, integrity: true, collections: true })
  .extend({
    reader: z.literal("trailbase").describe("Reads the record APIs of a TrailBase server"),
    source: z
      .string()
      .min(1)
      .optional()
      .pipe(
        z.string({
          error: "Set it to the server's URL, such as process.env.TRAILBASE_URL. The variable may be missing.",
        }),
      )
      .describe("The server's URL, such as `http://localhost:4000`"),
    config: z
      .string()
      .min(1)
      .default("traildepot/config.textproto")
      .describe("The server's config file, relative to the config file. Its `record_apis` are the APIs read."),
    headers: z
      .record(z.string(), z.string())
      .optional()
      .describe("Headers sent with every schema request, such as a user's `Authorization`"),
    emit: trailbaseEmitSchema.optional(),
  })
  .strict();

const hyperFetchConfigSchema = z.object({
  sdks: z
    .array(
      z.discriminatedUnion("reader", [sdkEntrySchema, postgresEntrySchema, postgrestEntrySchema, trailbaseEntrySchema]),
    )
    .min(1),
});

/** One SDK generated from one schema */
export type SdkEntry = z.infer<typeof sdkEntrySchema>;

/** One entry of `sdks` once checked: an SDK from a schema, a database or a TrailBase server */
export type ConfigEntry = LoadedHyperFetchConfig["sdks"][number];

/** Whether an entry reads an OpenAPI or Swagger schema, rather than a database or a TrailBase server */
export const isSchemaEntry = (entry: ConfigEntry): entry is SdkEntry => {
  return entry.reader === undefined || entry.reader === "openapi";
};

/** Table types and collections generated from a database, as the generator reads it */
export type DatabaseEntry =
  | z.output<typeof postgresEntrySchema>
  | z.output<typeof postgrestEntrySchema>
  | z.output<typeof trailbaseEntrySchema>;

/** The contents of `hyper-fetch.config.ts`, as it is written */
export type HyperFetchConfig = z.input<typeof hyperFetchConfigSchema>;

/** The contents of `hyper-fetch.config.ts` once checked, with defaults filled in */
export type LoadedHyperFetchConfig = z.output<typeof hyperFetchConfigSchema>;

/**
 * Types the contents of `hyper-fetch.config.ts`, the SDKs `hyper-fetch generate` writes. An entry with
 * `reader: "postgres"` reads the tables of a database, one with `reader: "postgrest"` the document PostgREST serves
 * at its root, and one with `reader: "trailbase"` the record APIs of a TrailBase server, and all write their types and
 * db collections.
 *
 * @example
 * import { defineConfig } from "@hyper-fetch/cli";
 *
 * export default defineConfig({
 *   sdks: [
 *     { name: "petstore", source: "./openapi.yaml", output: "src/api", emit: { mocks: true } },
 *     { name: "app", reader: "postgres", source: process.env.DATABASE_URL, output: "src/db" },
 *     { name: "trail", reader: "trailbase", source: "http://localhost:4000", output: "src/db" },
 *   ],
 * });
 */
export const defineConfig = (config: HyperFetchConfig): HyperFetchConfig => config;

/** File names of the config, in the order they are looked for */
export const CONFIG_FILE_NAMES = [
  "hyper-fetch.config.ts",
  "hyper-fetch.config.mts",
  "hyper-fetch.config.js",
  "hyper-fetch.config.mjs",
];

/** The path of the config file in `cwd`, or undefined when there is none */
export const findConfigFile = (cwd: string): string | undefined => {
  return CONFIG_FILE_NAMES.map((name) => path.join(cwd, name)).find((file) => fs.existsSync(file));
};

/**
 * Loads and checks a config file. TypeScript is transpiled on the fly, so the file needs no build step. Invalid content
 * throws an error that names the file and every problem in it.
 */
export const loadConfigFile = async (file: string): Promise<LoadedHyperFetchConfig> => {
  const jiti = createJiti(file, { moduleCache: false });
  // `jiti.import` hands `.mjs` files to Node, which caches them for the life of the process, so an edited file would
  // load stale. Evaluating the text reads every change.
  const module: unknown = await jiti.evalModule(fs.readFileSync(file, "utf8"), {
    filename: file,
    async: true,
    forceTranspile: true,
  });
  // ES modules come back with their default export on `default`, CommonJS ones as `module.exports`
  const exported = typeof module === "object" && module !== null && "default" in module ? module.default : module;
  const result = hyperFetchConfigSchema.safeParse(exported);

  if (!result.success) {
    throw new Error(`Invalid config in ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
};
