/**
 * The type of a column, as plain data. The emitter prints it the way `supabase gen types` does, so a table gets the
 * same TypeScript types whichever tool wrote them.
 */
export type ColumnType =
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  /** JSON values, printed as the `Json` type */
  | { kind: "json" }
  /** A type the mapping does not know, such as `inet` or `point`, printed as `unknown` */
  | { kind: "unknown" }
  /** A Postgres enum, by its name in `DatabaseModel.enums` */
  | { kind: "enum"; name: string }
  | { kind: "array"; item: ColumnType };

/** One column of a table model */
export type ColumnModel = {
  name: string;
  type: ColumnType;
  /** The column accepts `null` */
  nullable: boolean;
  /** Inserts may leave it out, because the backend fills it in: a default, an identity or a serial */
  hasDefault: boolean;
  /** The backend computes it, so inserts and updates cannot set it: a generated column or `GENERATED ALWAYS` identity */
  readOnly: boolean;
  /** The column's comment, printed as TSDoc */
  description?: string;
};

/**
 * A table or view a reader found: its name, its key and its columns, from which the preset emitter prints the `Row`,
 * `Insert` and `Update` types and one collection.
 */
export type TableModel = {
  name: string;
  /** Views have no key of their own, and their inserts and updates leave every column optional */
  kind: "table" | "view";
  /** The primary key columns in key order, empty when there is none, and unset when the backend does not say */
  primaryKey?: string[];
  /**
   * The backend pushes this table's changes, so presets whose socket is optional, such as `trailbase`, pass it the
   * socket
   */
  live?: boolean;
  columns: ColumnModel[];
  /** The table's comment, printed as TSDoc */
  description?: string;
};

/** A Postgres enum, printed as a union of its labels */
export type EnumModel = {
  name: string;
  /** The labels in their sort order */
  values: string[];
};

/** Everything a database reader found, in the order the emitter prints it */
export type DatabaseModel = {
  /**
   * Where the model was read from, without credentials, for the header of the generated files, such as
   * `schema "public" of postgres://reader@localhost/app`
   */
  source: string;
  tables: TableModel[];
  enums: EnumModel[];
};
