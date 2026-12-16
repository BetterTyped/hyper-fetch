import type { DefaultMapperType } from "@hyper-fetch/core";
import type { SocketAdapter } from "@hyper-fetch/sockets";
/** The statuses a Realtime channel reports to `subscribe()` */
export type SupabaseChannelStatus = "SUBSCRIBED" | "TIMED_OUT" | "CLOSED" | "CHANNEL_ERROR";

/**
 * The part of a supabase-js `RealtimeChannel` the adapter uses. Any object with these methods fits, such as a fake
 * Realtime in tests.
 */
export type SupabaseRealtimeChannel = {
  on(
    type: "postgres_changes",
    filter: { event: SupabaseChangeEvent; schema: string; table: string; filter?: string },
    callback: (payload: SupabaseChange) => void,
  ): unknown;
  subscribe(callback?: (status: SupabaseChannelStatus, error?: Error) => void): unknown;
};

/**
 * The part of a supabase-js client the adapter uses: a `SupabaseClient` from `createClient()`, or a `RealtimeClient`.
 * The app creates it, so its URL, key, signed-in user and connection stay the app's.
 */
export type SupabaseRealtimeClient = {
  channel(
    name: string,
    options?: { config?: { postgres_changes_options?: { wait?: boolean } } },
  ): SupabaseRealtimeChannel;
  removeChannel(channel: SupabaseRealtimeChannel): Promise<unknown>;
};

/** The database changes a listener hears: one kind, or `*` for all three */
export type SupabaseChangeEvent = "*" | "INSERT" | "UPDATE" | "DELETE";

/**
 * What a listener subscribes to, as its payload. Every field is optional: without a payload, a listener hears every
 * change of its table in the `public` schema.
 *
 * @example
 * onPost.setPayload({ event: "UPDATE", filter: "team_id=eq.1" });
 */
export type SupabaseChangesPayload = {
  /**
   * The changes to hear.
   * @default "*"
   */
  event?: SupabaseChangeEvent;
  /**
   * The table's schema.
   * @default "public"
   */
  schema?: string;
  /**
   * A Realtime filter, such as `team_id=eq.1` or `id=in.(1,2,3)`. Realtime checks it against the new row of an insert
   * or update, and against the old row of a delete, which holds only the primary key unless the table has
   * `REPLICA IDENTITY FULL`. So a filtered listener never hears an update that moves a row out of its filter, nor a
   * delete without `REPLICA IDENTITY FULL`.
   */
  filter?: string;
};

/** A row change, as Realtime sends it */
export type SupabaseChange<Row extends Record<string, unknown> = Record<string, unknown>> =
  | SupabaseInsert<Row>
  | SupabaseUpdate<Row>
  | SupabaseDelete<Row>;

type SupabaseChangeBase = {
  schema: string;
  table: string;
  /** When the transaction that made the change committed, as an ISO date */
  commit_timestamp: string;
  /**
   * Why the row is incomplete, or `null`. A row larger than Realtime's limit (1 MB by default) comes with
   * `"Error 413: Payload Too Large"` and only its small fields.
   */
  errors: string[] | null;
};

export type SupabaseInsert<Row extends Record<string, unknown> = Record<string, unknown>> = SupabaseChangeBase & {
  eventType: "INSERT";
  new: Row;
  old: Record<string, never>;
};

export type SupabaseUpdate<Row extends Record<string, unknown> = Record<string, unknown>> = SupabaseChangeBase & {
  eventType: "UPDATE";
  /** The new row, without the large values (TOAST) the update left unchanged */
  new: Partial<Row>;
  /** The primary key, or the whole old row when the table has `REPLICA IDENTITY FULL` */
  old: Partial<Row>;
};

export type SupabaseDelete<Row extends Record<string, unknown> = Record<string, unknown>> = SupabaseChangeBase & {
  eventType: "DELETE";
  new: Record<string, never>;
  /** The primary key, or the whole old row when the table has `REPLICA IDENTITY FULL` */
  old: Partial<Row>;
};

/** What a listener receives next to the change */
export type SupabaseEventExtraType = {
  /** The name of the Realtime channel the change came on */
  channel: string;
};

/** Options of the `SupabaseSocketAdapter`, set with the `adapterOptions` of the socket */
export type SupabaseSocketAdapterOptionsType = {
  /**
   * Subscribes when the socket is created. Without it, call `socket.connect()`.
   * @default true
   */
  autoConnect?: boolean;
};

export type SupabaseSocketAdapterType = SocketAdapter<
  SupabaseEventExtraType,
  SupabaseSocketAdapterOptionsType,
  undefined,
  undefined,
  undefined,
  DefaultMapperType,
  undefined
>;
