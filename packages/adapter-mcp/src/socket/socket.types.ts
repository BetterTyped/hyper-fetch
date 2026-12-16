import type { QueryParamsType, stringifyQueryParams } from "@hyper-fetch/core";
import type { SocketAdapter } from "@hyper-fetch/sockets";

import type { McpTopics } from "./socket.constants";

/** A topic of the `McpSocketAdapter` */
export type McpTopicType = (typeof McpTopics)[keyof typeof McpTopics];

/** Options of the `McpSocketAdapter`, set with the `adapterOptions` of the socket or per connection in `onConnect` */
export type McpSocketAdapterOptionsType = {
  /**
   * Connects when the socket is created. Without it, call `socket.connect()`.
   * @default true
   */
  autoConnect?: boolean;
  /** Headers of every `subscriptions/listen` request, e.g. the `Authorization` header */
  headers?: Record<string, string>;
  /** The `fetch` used for the streams, e.g. one with a proxy agent. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Options passed to `fetch`, e.g. `credentials: "include"` for cookies on another origin */
  fetchOptions?: Omit<RequestInit, "method" | "headers" | "body" | "signal">;
};

/** Passed to the listeners as `extra` */
export type McpSocketExtraType = {
  /** The id of the `subscriptions/listen` request that delivered the notification */
  subscriptionId: string;
};

/** Payload of a `resources/updated` listener: the URI of the resource to watch */
export type McpResourceUpdatedPayloadType = {
  uri: string;
};

/** Data of a `resources/updated` notification */
export type McpResourceUpdatedType = Record<string, unknown> & {
  uri: string;
  _meta?: Record<string, unknown>;
};

/** Data of a `tools/list_changed`, `prompts/list_changed` or `resources/list_changed` notification */
export type McpListChangedType = Record<string, unknown> & {
  _meta?: Record<string, unknown>;
};

/** The `notifications` filter of a `subscriptions/listen` request */
export type McpListenFilterType = {
  toolsListChanged?: boolean;
  promptsListChanged?: boolean;
  resourcesListChanged?: boolean;
  resourceSubscriptions?: string[];
};

export type McpSocketAdapterType = SocketAdapter<
  McpSocketExtraType,
  McpSocketAdapterOptionsType,
  undefined,
  undefined,
  QueryParamsType | string,
  typeof stringifyQueryParams
>;
