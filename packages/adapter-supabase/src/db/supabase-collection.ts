import type {
  ComparisonNode,
  InferInsert,
  InferRow,
  KeyFieldOf,
  RowKey,
  SchemaOrRowType,
  SyncConfig,
} from "@hyper-fetch/db";
import { Collection } from "@hyper-fetch/db";
import type { PostgrestCollectionOptions, PostgrestLoaders, PostgrestMutations } from "@hyper-fetch/postgrest/db";
import { postgrestCollection } from "@hyper-fetch/postgrest/db";
import type { SocketInstance } from "@hyper-fetch/sockets";

import type { SupabaseChange, SupabaseChangeEvent, SupabaseChangesPayload } from "../adapter";
import { getRealtimeFilter } from "./realtime-filter";

export type SupabaseCollectionOptions<Row, KeyField extends string> = PostgrestCollectionOptions<Row, KeyField> & {
  /** A socket whose adapter is `SupabaseSocketAdapter`, on the same Supabase project as the client */
  socket: SocketInstance;
  /**
   * Columns that never change after insert, such as `team_id`. A list whose query sets one of them with `eq` or
   * `inArray` hears only the changes of those rows, through a filtered Realtime channel. Every other list hears every
   * change of the table, and so does every list when none is declared.
   *
   * Realtime checks a channel's filter against the new row only, so it never tells a channel that a row left its
   * filter. Declare a column that can change, and an update that moves a row out of a list never reaches it.
   */
  stable?: readonly (keyof Row & string)[];
};

/** The event a `changes` sync reads: the change as the listener delivers it */
type ChangeEvent = { data: SupabaseChange };

const noChanges = { upsert: [], delete: [] } as const;

/**
 * A `@hyper-fetch/db` collection for a Supabase table, kept live by Realtime. It is `postgrestCollection` from
 * `@hyper-fetch/postgrest/db`, which loads and writes through PostgREST, plus syncs on Realtime's database changes
 * (`postgres_changes`):
 *
 * - Inserts write the new row. Updates change the fields they carry, because Realtime leaves out large values an
 *   update did not change. An update of a row the collection does not hold, such as a row that moved into a list,
 *   loads that row by key.
 * - Deletes arrive on one channel for the whole table, because Realtime checks a filter against the old row, which
 *   holds only the primary key unless the table has `REPLICA IDENTITY FULL`.
 * - A list whose query sets a `stable` column with `eq` or `inArray` listens through a channel filtered on it. Every
 *   other condition runs on the client, which sees every change of the rows the channel covers, so a row that stops
 *   matching leaves the list.
 * - A row larger than Realtime's limit arrives without its large fields, and with `select` the row Realtime sends is
 *   not the row the collection reads. Both are loaded by key instead.
 * - Realtime keeps no history, so after a reconnect the collection reloads the lists it keeps live.
 *
 * The table must be in the `supabase_realtime` publication, and row level security limits each user to the rows they
 * may read, as for any Realtime subscription. Rows read by key alone, such as with `findOne`, stay current through the
 * lists that hold them, not through a channel of their own.
 *
 * Rows are declared with a Standard Schema, or with `rowType<Row, Insert>()` from `@hyper-fetch/db` for the types
 * `supabase gen types` writes: `Database["public"]["Tables"]["posts"]["Row"]` and `["Insert"]`. A `rowType` collection
 * validates nothing.
 *
 * Import it from `@hyper-fetch/supabase/db`. The main entry never loads `@hyper-fetch/db`, so apps without the db do
 * not need it installed.
 *
 * @example
 * import { createClient } from "@supabase/supabase-js";
 * import { Client } from "@hyper-fetch/core";
 * import { Socket } from "@hyper-fetch/sockets";
 * import { createDb } from "@hyper-fetch/db";
 * import { PostgrestAdapter } from "@hyper-fetch/postgrest";
 * import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";
 * import { supabaseCollection } from "@hyper-fetch/supabase/db";
 *
 * const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
 * const client = new Client({ url: `${SUPABASE_URL}/rest/v1` })
 *   .setAdapter(PostgrestAdapter())
 *   .onAuth((request) => request.setHeaders({ ...request.headers, apikey: SUPABASE_PUBLISHABLE_KEY }));
 * const socket = new Socket({ url: SUPABASE_URL, adapter: SupabaseSocketAdapter(supabase) });
 *
 * const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
 * const db = createDb({ post: Post });
 */
export const supabaseCollection = <Schema extends SchemaOrRowType, KeyField extends KeyFieldOf<InferRow<Schema>>>(
  schema: Schema,
  options: SupabaseCollectionOptions<InferRow<Schema>, KeyField>,
): Collection<
  InferRow<Schema>,
  InferInsert<Schema>,
  KeyField,
  PostgrestLoaders<InferRow<Schema>>,
  PostgrestMutations<InferInsert<Schema>, InferRow<Schema>>
> => {
  const { socket, stable = [], ...postgrest } = options;
  const { table, key, select } = postgrest;
  if (socket.adapter.name !== "supabase") {
    throw new TypeError(
      `supabaseCollection("${table}") needs a socket with SupabaseSocketAdapter(), to hear the table's changes`,
    );
  }
  const base = postgrestCollection(schema, postgrest);
  const stableFields = new Set<string>(stable);
  // With `select`, the collection's row is not the table's row, so every written row is loaded by key
  const loadsWrites = Boolean(select);

  const onChange = socket.createListener<SupabaseChange, SupabaseChangesPayload>()({ topic: table });
  const listenTo = (event: SupabaseChangeEvent) => onChange.setPayload({ event });
  const keyOf = (row: Record<string, unknown>) => row[key] as RowKey;
  const isComplete = (change: SupabaseChange) => !loadsWrites && !change.errors?.length;
  const filtered = (conditions: readonly ComparisonNode[]) => {
    const filter = getRealtimeFilter(conditions, stableFields);
    return { payload: filter ? { filter } : {} };
  };

  const syncs: SyncConfig[] = [
    {
      listener: listenTo("INSERT"),
      type: "changes",
      notation: filtered,
      changes: (event) => {
        const change = (event as ChangeEvent).data;
        return isComplete(change)
          ? { upsert: [change.new], delete: [] }
          : { ...noChanges, refetch: [keyOf(change.new)] };
      },
    },
    {
      // Shares the update channel with the update sync, and loads the rows that sync cannot complete
      listener: listenTo("UPDATE"),
      type: "changes",
      notation: filtered,
      changes: (event) => {
        const change = (event as ChangeEvent).data;
        return isComplete(change) ? noChanges : { ...noChanges, refetch: [keyOf(change.new)] };
      },
    },
    {
      // A filter would never match a delete without `REPLICA IDENTITY FULL`, so deletes come on one channel per table
      listener: listenTo("DELETE"),
      type: "changes",
      notation: () => ({}),
      changes: (event) => ({ upsert: [], delete: [keyOf((event as ChangeEvent).data.old)] }),
    },
  ];
  if (!loadsWrites) {
    syncs.push({
      listener: listenTo("UPDATE"),
      type: "update",
      notation: filtered,
      row: (message) => (message as SupabaseChange).new,
      incomplete: "refetch",
    });
  }

  return new Collection({ ...base.config, syncs: [...base.config.syncs, ...syncs] }) as never;
};
