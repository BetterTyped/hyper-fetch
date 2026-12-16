import { z } from "zod";

/** The collection presets the emitter writes collections with */
export const collectionPresets = ["postgrest", "supabase"] as const;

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
  })
  .strict();

const collectionsConfigSchema = z
  .object({
    preset: z.enum(collectionPresets).describe("The collection preset the collections are made with"),
    include: z
      .array(z.string().min(1))
      .optional()
      .describe("Tables to write collections for, by name or glob (`*`). Every table with a key by default."),
    exclude: z.array(z.string().min(1)).optional().describe("Tables to leave out, by name or glob (`*`)"),
    tables: z
      .record(z.string(), tableConfigSchema)
      .optional()
      .describe("Options per table, by table name. They are never inferred from the schema."),
  })
  .strict();

/** What a database entry writes besides its types */
export const tablesEmitSchema = z
  .object({
    collections: collectionsConfigSchema
      .optional()
      .describe("Writes `<name>.db.ts` with one collection per table, made with the preset"),
  })
  .strict();

/** The `emit.collections` options of a database entry */
export type CollectionsConfig = z.infer<typeof collectionsConfigSchema>;

/** The options of one table in `emit.collections.tables` */
export type TableConfig = z.infer<typeof tableConfigSchema>;
