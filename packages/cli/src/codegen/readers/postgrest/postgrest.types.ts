/** The part of a PostgREST definition's property the reader uses */
export type PostgrestProperty = {
  type?: string;
  format?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  items?: PostgrestProperty;
};

/** A table or view as the PostgREST root document describes it, under `definitions` */
export type PostgrestDefinition = {
  description?: string;
  required?: string[];
  properties?: Record<string, PostgrestProperty>;
};

/**
 * What the document leaves out, per table: the columns inserts and updates cannot set (identity `ALWAYS` and generated
 * columns), and the columns the database fills in that show no default (identity and serial columns, and `'{}'`
 * defaults)
 */
export type ColumnFixes = Record<string, { readOnly?: string[]; hasDefault?: string[] }>;

export type ReadPostgrestOptions = {
  /** The URL of the PostgREST root, or a saved copy of its document relative to `cwd` */
  source: string;
  cwd: string;
  /** Headers sent when `source` is a URL, such as Supabase's `apikey` */
  headers?: Record<string, string>;
  columns?: ColumnFixes;
};
