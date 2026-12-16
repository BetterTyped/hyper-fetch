import type { ClientInstance } from "@hyper-fetch/core";
import type {
  CollectionConfig,
  ComparisonOperator,
  FieldComparators,
  InferInsert,
  InferRow,
  KeyFieldOf,
  KeyLoaderDescriptor,
  ListLoaderDescriptor,
  RowKey,
  SchemaOrRowType,
} from "@hyper-fetch/db";
import { Collection, schemaOf } from "@hyper-fetch/db";

import { isPostgrestAdapter } from "../adapter/postgrest-adapter";
import type { PostgrestQueryParams } from "../adapter/query-params";
import { embeddedFields, filterParams, formatIn, postgrestNotation } from "./notation";

export type PostgrestCollectionOptions<Row, KeyField extends string> = {
  /** A client whose adapter is `PostgrestAdapter`, with the URL of the PostgREST server and its authentication */
  client: ClientInstance;
  /** The table or view, as PostgREST exposes it, such as `"posts"` */
  table: string;
  /** The primary key column */
  key: KeyField;
  /** A column that grows with every change, such as `updated_at`, so older writes never replace newer fields */
  version?: Exclude<keyof Row & string, KeyField>;
  /**
   * The columns and embedded resources to read, such as `"*,author:users(*)"`. Without it, PostgREST returns every
   * column of the table. The string is not checked against the schema, so a collection with a `select` validates the
   * rows the server returns. Writes leave embedded resources out, and send the other fields as columns, so a `select`
   * that renames columns or spreads an embedded resource (`...users(name)`) suits collections that only read.
   */
  select?: string;
  /**
   * How to order the values of a column the client would order differently from Postgres. Postgres orders text by the
   * database's collation, and the client by code point, so give text columns you sort or compare a `compare`, or
   * declare them `COLLATE "C"`.
   */
  compare?: FieldComparators<Row>;
  /** How long a loaded subset is kept after the last query stopped using it. Defaults to the db's `gcTime`. */
  gcTime?: number;
};

/** What the types know about a PostgREST collection's loaders: any condition and order, pages, and reads by key */
export type PostgrestLoaders<Row> =
  | ListLoaderDescriptor<never, `${keyof Row & string}:${ComparisonOperator}`, keyof Row & string, true>
  | KeyLoaderDescriptor;

export type PostgrestMutations<Input, Row> = { insert: Input; update: Partial<Row>; delete: true };

/** PostgREST answers a write with the rows it stored, as a list */
const firstRow = (response: unknown) => (Array.isArray(response) ? response[0] : undefined);

/**
 * A `@hyper-fetch/db` collection for a table served by PostgREST, declared in one call. It works with every PostgREST
 * server: Supabase, Neon's Data API and self-hosted PostgREST.
 *
 * - Every operator and order is sent to the server as a PostgREST filter, so lists load only the rows they show, and
 *   pages load with `limit`.
 * - Reads by key are batched into one `in.(...)` request, which joins and `findOne` use.
 * - Writes return the rows the server stored (`Prefer: return=representation`), so defaults, triggers and keys the
 *   database assigns reach the collection. Inserts without a key get the key the database generates.
 *
 * PostgREST has no change stream, so the collection stays current through its loads and its own writes, not through
 * changes other clients make.
 *
 * Rows are declared with a Standard Schema, or with `rowType<Row, Insert>()` from `@hyper-fetch/db` when their types
 * come from elsewhere, such as Drizzle's `$inferSelect` and `$inferInsert`. `insert` accepts the schema's input type or
 * `Insert`, so columns with defaults can be left out. A `rowType` collection validates nothing, even with `select`.
 *
 * Import it from `@hyper-fetch/postgrest/db`. The main entry never loads `@hyper-fetch/db`, so apps without the db do
 * not need it installed.
 *
 * @example
 * import { Client } from "@hyper-fetch/core";
 * import { createDb, rowType } from "@hyper-fetch/db";
 * import { PostgrestAdapter } from "@hyper-fetch/postgrest";
 * import { postgrestCollection } from "@hyper-fetch/postgrest/db";
 *
 * const client = new Client({ url: "http://localhost:3000" }).setAdapter(PostgrestAdapter());
 * const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id", version: "updated_at" });
 * const Team = postgrestCollection(rowType<TeamRow, TeamInsert>(), { client, table: "teams", key: "id" });
 * const db = createDb({ post: Post, team: Team });
 */
export const postgrestCollection = <Schema extends SchemaOrRowType, KeyField extends KeyFieldOf<InferRow<Schema>>>(
  schema: Schema,
  options: PostgrestCollectionOptions<InferRow<Schema>, KeyField>,
): Collection<
  InferRow<Schema>,
  InferInsert<Schema>,
  KeyField,
  PostgrestLoaders<InferRow<Schema>>,
  PostgrestMutations<InferInsert<Schema>, InferRow<Schema>>
> => {
  const { client, table, key, version, select, compare, gcTime } = options;
  if (!isPostgrestAdapter(client.adapter)) {
    throw new TypeError(
      `postgrestCollection("${table}") needs a client with PostgrestAdapter(), so filters reach PostgREST as written`,
    );
  }
  const endpoint = `/${table}`;
  const selected: PostgrestQueryParams = select ? [["select", select]] : [];
  const representation = { Prefer: "return=representation" };
  const byKey = (rowKey: RowKey) => filterParams(key, "eq", rowKey);
  // Embedded resources are rows of other tables, so writes never send them
  const notColumns = new Set(embeddedFields(select));
  const columnsOf = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).filter(([field]) => !notColumns.has(field)));
  const withoutKey = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(columnsOf(row)).filter(([field]) => field !== key));

  const read = client.createRequest<{ response: unknown[]; queryParams: PostgrestQueryParams }>()({
    endpoint,
    method: "GET",
  });
  const insert = client.createRequest<{ response: unknown[]; payload: unknown; queryParams: PostgrestQueryParams }>()({
    endpoint,
    method: "POST",
    headers: representation,
  });
  const update = client.createRequest<{ response: unknown[]; payload: unknown; queryParams: PostgrestQueryParams }>()({
    endpoint,
    method: "PATCH",
    headers: representation,
  });
  const remove = client.createRequest<{ response: unknown; queryParams: PostgrestQueryParams }>()({
    endpoint,
    method: "DELETE",
  });

  const config: CollectionConfig = {
    schema: schemaOf(schema),
    key,
    version,
    validate: select ? "all" : "client",
    gcTime,
    compare,
    ingests: [],
    syncs: [],
    loaders: [
      {
        kind: "list",
        request: read.setQueryParams(selected),
        notation: postgrestNotation,
        limit: (limit) => ({ queryParams: [["limit", String(limit)]] }),
      },
      {
        kind: "byKeys",
        request: read.setQueryParams(selected),
        byKeys: (keys) => ({ queryParams: [[key, formatIn(keys)]] }),
      },
    ],
    mutations: {
      insert: {
        request: insert.setQueryParams(selected),
        map: (row: Record<string, unknown>) => ({ payload: columnsOf(row) }),
        row: firstRow,
      },
      update: {
        request: update.setQueryParams(selected),
        map: (rowKey: RowKey, changes: Record<string, unknown>) => ({
          queryParams: byKey(rowKey),
          payload: withoutKey(changes),
        }),
        row: firstRow,
      },
      delete: {
        request: remove,
        map: (rowKey: RowKey) => ({ queryParams: byKey(rowKey) }),
      },
    },
  };
  return new Collection(config) as never;
};
