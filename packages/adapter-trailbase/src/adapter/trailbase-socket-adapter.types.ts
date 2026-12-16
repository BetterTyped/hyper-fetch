import type { DefaultMapperType, QueryParamsType } from "@hyper-fetch/core";
import type { SocketAdapter } from "@hyper-fetch/sockets";

/** Options of the `TrailBaseSocketAdapter`, set with the `adapterOptions` of the socket or per connection in `onConnect` */
export type TrailBaseSocketAdapterOptionsType = {
  /**
   * Connects when the socket is created. Without it, call `socket.connect()`.
   * @default true
   */
  autoConnect?: boolean;
  /** Headers of every subscription request, such as `authorization: Bearer <auth token>` for a signed-in user */
  headers?: Record<string, string>;
  /**
   * The `fetch` used for the subscription streams, such as one with a proxy agent. Defaults to the global `fetch` of
   * browsers, Node.js 18+, Bun and Deno.
   */
  fetch?: typeof fetch;
  /** Options passed to `fetch`, such as `credentials: "include"` for the auth cookie on another origin */
  fetchOptions?: Omit<RequestInit, "method" | "headers" | "body" | "signal">;
};

/** What a listener receives next to the event: its sequence number in the subscription */
export type TrailBaseEventExtraType = {
  /** Counts the events of one subscription from 1. TrailBase servers before sequence numbers leave it out. */
  seq: number | undefined;
};

/**
 * A change to a record, as TrailBase streams it. Every kind carries the whole record: the new one for `Insert` and
 * `Update`, the removed one for `Delete`.
 */
export type TrailBaseChangeEvent<Row = Record<string, unknown>> =
  | { Insert: Row; seq?: number }
  | { Update: Row; seq?: number }
  | { Delete: Row; seq?: number };

/** The status of an error event: `0` unknown, `1` forbidden, `2` events lost on the server, `3` not serializable */
export type TrailBaseEventErrorStatus = 0 | 1 | 2 | 3;

/** An error event of a subscription. The adapter handles it and never delivers it to listeners. */
export type TrailBaseErrorEvent = {
  Error: { status: TrailBaseEventErrorStatus; message?: string | null };
  seq?: number;
};

export type TrailBaseSocketAdapterType = SocketAdapter<
  TrailBaseEventExtraType,
  TrailBaseSocketAdapterOptionsType,
  undefined,
  undefined,
  undefined,
  DefaultMapperType,
  QueryParamsType | string
>;
