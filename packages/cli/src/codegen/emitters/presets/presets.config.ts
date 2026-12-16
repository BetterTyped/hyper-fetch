import { z } from "zod";

/** The collection presets the emitter writes collections with */
export const collectionPresets = ["postgrest", "supabase", "trailbase"] as const;

/** A collection preset */
export type CollectionPreset = (typeof collectionPresets)[number];

const tableConfigSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .optional()
      .describe("The key column, for a view or a table without a single-column primary key"),
    version: z
      .string()
      .min(1)
      .optional()
      .describe(
        "A column that grows with every change, such as `updated_at`, so older writes never replace newer ones",
      ),
    stable: z
      .array(z.string().min(1))
      .optional()
      .describe("Columns that never change after insert, such as `team_id`, for filtered Realtime channels (supabase)"),
    select: z
      .string()
      .min(1)
      .optional()
      .describe("The columns and embedded resources to read, such as `*,author:users(*)`"),
    gcTime: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe("How long a loaded subset is kept after the last query stopped using it, in milliseconds"),
    pageSize: z.number().int().positive().optional().describe("How many records one list request asks for (trailbase)"),
  })
  .strict();

const createCollectionsConfigSchema = <const Presets extends readonly [CollectionPreset, ...CollectionPreset[]]>(
  presets: Presets,
) =>
  z
    .object({
      preset: z.enum(presets).describe("The collection preset the collections are made with"),
      include: z
        .array(z.string().min(1))
        .optional()
        .describe("Tables to write collections for, by name or glob (`*`). Every table with a key by default."),
      exclude: z.array(z.string().min(1)).optional().describe("Tables to leave out, by name or glob (`*`)"),
      tables: z
        .record(z.string(), tableConfigSchema)
        .optional()
        .describe("Options per table, by table name. They are never inferred from the schema."),
      validate: z
        .boolean()
        .optional()
        .describe(
          "Checks rows with a generated schema per table, written to `<name>.schemas.ts` (the default). `false` types the collections with `rowType<Row, Insert>()` and checks nothing.",
        ),
    })
    .strict();

/** Where the collections of a Postgres entry take their row types from */
const postgresTypesSchema = z
  .object({
    supabase: z
      .string()
      .min(1)
      .describe(
        "The file `supabase gen types` wrote, relative to the project, such as `./src/database.types.ts`. Collections are typed with its `Database` type, and no types file is written.",
      ),
  })
  .strict();

/** The `emit` options of a `postgres` or `postgrest` entry: its tables are served by PostgREST, alone or in Supabase */
export const postgresEmitSchema = z
  .object({
    collections: createCollectionsConfigSchema(["postgrest", "supabase"])
      .extend({ types: postgresTypesSchema.optional().describe("Where the collections take their row types from") })
      .strict()
      .optional()
      .describe("Writes `<name>.db.ts` with one collection per table, made with the preset"),
  })
  .strict();

/** The `emit` options of a `trailbase` entry */
export const trailbaseEmitSchema = z
  .object({
    collections: createCollectionsConfigSchema(["trailbase"])
      .optional()
      .describe("Writes `<name>.db.ts` with one collection per record API, made with the preset"),
  })
  .strict();

/** The `emit.collections` options of a database entry */
export type CollectionsConfig = z.infer<ReturnType<typeof createCollectionsConfigSchema<typeof collectionPresets>>> & {
  types?: z.infer<typeof postgresTypesSchema>;
};

/** The options of one table in `emit.collections.tables` */
export type TableConfig = z.infer<typeof tableConfigSchema>;
