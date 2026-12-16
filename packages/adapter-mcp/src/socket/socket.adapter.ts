/* eslint-disable @typescript-eslint/no-use-before-define */
import type { QueryParamsType } from "@hyper-fetch/core";
import { stringifyQueryParams } from "@hyper-fetch/core";
import type {
  ConnectionAttemptType,
  ListenerCallbackType,
  ListenerOfAdapter,
  SocketConnectionType,
} from "@hyper-fetch/sockets";
import { createReconnectingConnection, getSocketUrl, SocketAdapter } from "@hyper-fetch/sockets";

import type { McpAdapterOptionsType } from "../adapter/adapter.types";
import { createEventStreamDecoder, isRecord } from "../adapter/adapter.utils";
import { McpTopics, mcpAcknowledgedMethod, mcpTopicMethods } from "./socket.constants";
import { McpSubscriptionError } from "./socket.error";
import type {
  McpListenFilterType,
  McpSocketAdapterOptionsType,
  McpSocketAdapterType,
  McpSocketExtraType,
} from "./socket.types";
import type { McpListenEndType, McpSubscriptionTargetType } from "./socket.utils";
import {
  getMcpAcknowledgedFilter,
  getMcpListenBody,
  getMcpListenEnd,
  getMcpListenFilter,
  getMcpListenHeaders,
  getMcpNotificationTopic,
  getMcpSubscriptionId,
  getMcpSubscriptionKey,
  getMcpSubscriptionTarget,
  isMcpListenFilterEmpty,
  isMcpTargetInFilter,
  isSameMcpListenFilter,
} from "./socket.utils";

type AttemptType = ConnectionAttemptType<McpSocketAdapterType>;

/** One `subscriptions/listen` request and its event stream */
type ListenStreamType = {
  /** The JSON-RPC id of the request. The server stamps it on every notification as the subscription id. */
  id: string;
  /** The requested filter */
  filter: McpListenFilterType;
  attempt: AttemptType;
  controller: AbortController;
  /** Waits for the acknowledgement */
  timer: ReturnType<typeof setTimeout> | undefined;
  timedOut: boolean;
  acknowledged: boolean;
};

/** One server subscription - a topic, and one URI for `resources/updated` - shared by its listeners */
type SubscriptionType = {
  key: string;
  target: McpSubscriptionTargetType;
  callbacks: Set<ListenerCallbackType<McpSocketAdapterType, any>>;
  /** `true` once a stream acknowledged it, reset when the connection closes */
  started: boolean;
};

const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

let listenCounter = 0;
const createListenId = () => {
  listenCounter += 1;
  return `listen-${Date.now().toString(36)}-${listenCounter.toString(36)}`;
};

/**
 * Socket adapter for the notifications of an MCP server, over `subscriptions/listen` of the `2026-07-28` revision.
 * Listen to `McpTopics`: the list changes of tools, prompts and resources, and `resources/updated` with the URI of
 * one resource as the payload.
 *
 * All listeners share one listen request, a `POST` answered with an event stream. When the listeners ask for other
 * notifications, a new request with the new filter starts, and the old one is closed once the server acknowledged the
 * new one, so no notification is missed in between. Without listeners no request runs.
 *
 * A lost stream is a lost connection: the socket reconnects with backoff and sends a new listen request, as the spec
 * has no resumption. A request the server refuses, like a `401`, ends its listeners with an `McpSubscriptionError`.
 *
 * @example
 * const socket = new Socket({ url: "https://mcp.example.com/mcp", adapter: McpSocketAdapter() });
 *
 * socket
 *   .createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({ topic: McpTopics.resourceUpdated })
 *   .setPayload({ uri: "docs://pages/intro" })
 *   .listen(({ data }) => console.log(`${data.uri} changed`));
 */
export const McpSocketAdapter = (options: McpAdapterOptionsType = {}): McpSocketAdapterType =>
  new SocketAdapter<
    McpSocketExtraType,
    McpSocketAdapterOptionsType,
    undefined,
    undefined,
    QueryParamsType | string,
    typeof stringifyQueryParams
  >({ name: "mcp", confirmsSubscriptions: true })
    .setQueryParamsMapper(stringifyQueryParams)
    .setConnector((bindings) => {
      const { socket, adapter, getQueryParams, onConnectFailed, onError, onEvent, onListen } = bindings;
      const { onListenerStart, onListenerEnd } = bindings;

      // Connection details and the attempt of the open connection, set only while it is open
      let details: SocketConnectionType<McpSocketAdapterType> | undefined;
      let currentAttempt: AttemptType | undefined;
      // The acknowledged stream that delivers notifications, and the one that waits to replace it
      let active: ListenStreamType | undefined;
      let pending: ListenStreamType | undefined;
      let refreshScheduled = false;
      const subscriptions = new Map<string, SubscriptionType>();

      const isLive = (stream: ListenStreamType) => stream === active || stream === pending;

      const abortStream = (stream: ListenStreamType | undefined) => {
        if (stream) {
          clearTimeout(stream.timer);
          stream.controller.abort();
        }
      };

      /** Ends a subscription for good - its listeners get `onEnd` and a later `listen()` starts it again */
      const end = (subscription: SubscriptionType, error: McpSubscriptionError) => {
        // A callback of an ended subscription may have removed the last listener of this one
        if (subscriptions.get(subscription.key) !== subscription) {
          return;
        }
        subscriptions.delete(subscription.key);
        subscription.started = false;
        onError({ error });
        onListenerEnd({ topic: subscription.target.topic, callbacks: new Set(subscription.callbacks), error });
        scheduleRefresh();
      };

      /** Listeners often come and go together, e.g. in one React render - they share one new request */
      const scheduleRefresh = () => {
        if (refreshScheduled) {
          return;
        }
        refreshScheduled = true;
        queueMicrotask(() => {
          refreshScheduled = false;
          refresh();
        });
      };

      /** Starts the request that covers the subscriptions, unless the running or waiting one does */
      const refresh = () => {
        const attempt = currentAttempt;
        if (!attempt) {
          return;
        }
        const filter = getMcpListenFilter([...subscriptions.values()].map(({ target }) => target));
        const running = pending ?? active;
        if (running && isSameMcpListenFilter(running.filter, filter)) {
          return;
        }

        const replaced = pending;
        pending = undefined;
        abortStream(replaced);

        if (isMcpListenFilterEmpty(filter)) {
          // Nothing to listen to - the connection is ready, no request runs
          const stopped = active;
          active = undefined;
          abortStream(stopped);
          attempt.ready();
          return;
        }
        pending = openStream(filter, attempt);
      };

      const openStream = (filter: McpListenFilterType, attempt: AttemptType) => {
        const stream: ListenStreamType = {
          id: createListenId(),
          filter,
          attempt,
          controller: new AbortController(),
          timer: undefined,
          timedOut: false,
          acknowledged: false,
        };
        stream.timer = setTimeout(() => {
          stream.timedOut = true;
          stream.controller.abort();
        }, socket.connectionTimeout);

        readStream(stream).then(
          (result) => finish(stream, result),
          (error) => fail(stream, error),
        );
        return stream;
      };

      /** The server acknowledged the request - it replaces the running one and starts what the server honored */
      const acknowledge = (stream: ListenStreamType, params: unknown) => {
        if (stream !== pending) {
          return;
        }
        clearTimeout(stream.timer);
        stream.acknowledged = true;
        const replaced = active;
        active = stream;
        pending = undefined;
        abortStream(replaced);
        stream.attempt.ready();

        const honored = getMcpAcknowledgedFilter(params);
        [...subscriptions.values()].forEach((subscription) => {
          // Added after the request started - the next request covers it
          if (!isMcpTargetInFilter(subscription.target, stream.filter)) {
            return;
          }
          const { topic, uri } = subscription.target;
          if (!isMcpTargetInFilter(subscription.target, honored)) {
            const what = uri === undefined ? "" : ` for ${uri}`;
            end(
              subscription,
              new McpSubscriptionError({
                message: `The server does not send ${mcpTopicMethods[topic]} notifications${what}`,
                topic,
                uri,
              }),
            );
            return;
          }
          if (!subscription.started) {
            subscription.started = true;
            onListenerStart({ topic, callbacks: subscription.callbacks });
          }
        });
      };

      /** Delivers a notification of the active stream to the listeners of its topic, and URI */
      const receive = (stream: ListenStreamType, message: Record<string, unknown>) => {
        const topic = getMcpNotificationTopic(message.method);
        if (stream !== active || !topic) {
          return;
        }
        const params = isRecord(message.params) ? message.params : {};
        const subscriptionId = getMcpSubscriptionId(params);
        if (subscriptionId !== undefined && subscriptionId !== stream.id) {
          return;
        }

        let target: McpSubscriptionTargetType | null = null;
        if (topic !== McpTopics.resourceUpdated) {
          target = { topic };
        } else if (typeof params.uri === "string") {
          target = { topic, uri: params.uri };
        }
        const subscription = target ? subscriptions.get(getMcpSubscriptionKey(target)) : undefined;
        if (!subscription) {
          return;
        }
        try {
          onEvent({ topic, data: params, extra: { subscriptionId: stream.id }, callbacks: subscription.callbacks });
        } catch (error) {
          onError({ error: toError(error) });
        }
      };

      /**
       * Sends the request and reads its stream until the result. Resolves how the server ended it, rejects when the
       * transport failed - the network, the timeout, or a stream cut before the result.
       */
      const readStream = async (stream: ListenStreamType): Promise<McpListenEndType> => {
        // Set while the stream is live, the engine closes every stream before it forgets the details
        const { url, queryParams, adapterOptions } = details as SocketConnectionType<McpSocketAdapterType>;
        // Checked to be a function when connecting
        const fetchStream = adapterOptions?.fetch ?? globalThis.fetch;
        const response = await fetchStream(getSocketUrl(url, getQueryParams(queryParams)), {
          ...adapterOptions?.fetchOptions,
          method: "POST",
          headers: getMcpListenHeaders(adapterOptions?.headers),
          body: JSON.stringify(getMcpListenBody({ id: stream.id, filter: stream.filter, options })),
          signal: stream.controller.signal,
        });

        if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
          clearTimeout(stream.timer);
          const text = await response.text();
          let message: unknown = null;
          try {
            message = JSON.parse(text);
          } catch {
            // Not JSON - the status decides
          }
          const result = getMcpListenEnd({ status: response.status, message });
          if (!result) {
            throw new Error(`The server answered the subscription with HTTP ${response.status}`);
          }
          return result;
        }

        let result: McpListenEndType | null = null;
        const decode = createEventStreamDecoder((data) => {
          if (result || !isLive(stream)) {
            return;
          }
          let message: unknown;
          try {
            message = JSON.parse(data);
          } catch {
            onError({ error: new Error(`The server sent a notification that is not JSON: ${data}`) });
            return;
          }
          if (!isRecord(message)) {
            return;
          }
          // The answer of the request ends it, it is the last message of the stream
          if ("result" in message || "error" in message) {
            if (message.id === stream.id) {
              result = getMcpListenEnd({ status: response.status, message });
            }
            return;
          }
          if (message.method === mcpAcknowledgedMethod) {
            acknowledge(stream, message.params);
            return;
          }
          receive(stream, message);
        });

        const reader = response.body.getReader();
        const textDecoder = new TextDecoder();
        let chunk = await reader.read();
        while (!chunk.done) {
          decode(textDecoder.decode(chunk.value, { stream: true }));
          if (result) {
            // `finish` aborts the request, which releases the stream
            return result;
          }
          // eslint-disable-next-line no-await-in-loop
          chunk = await reader.read();
        }
        throw new Error("The subscription stream ended before its result");
      };

      /** The server ended the request with its result, or refused it */
      const finish = (stream: ListenStreamType, result: McpListenEndType) => {
        if (!isLive(stream)) {
          return;
        }
        // Releases the connection, also when the server keeps the stream open after the result
        abortStream(stream);
        if (stream === active) {
          active = undefined;
        } else {
          pending = undefined;
        }

        if (result.kind === "rejected") {
          const covered = [...subscriptions.values()].filter(({ target }) =>
            isMcpTargetInFilter(target, stream.filter),
          );
          covered.forEach((subscription) => {
            const { topic, uri } = subscription.target;
            end(
              subscription,
              new McpSubscriptionError({ message: result.message, topic, uri, code: result.code, data: result.data }),
            );
          });
          scheduleRefresh();
          return;
        }

        // The server closed the subscriptions, e.g. while shutting down - a new connection starts them again.
        // A stream whose subscriptions all ended is closed by the refresh before the server's result arrives.
        const error = new Error("The server ended the subscription stream");
        onError({ error });
        stream.attempt.lost({ error });
      };

      /** The transport failed - the connection is lost, the engine reconnects with backoff */
      const fail = (stream: ListenStreamType, cause: unknown) => {
        if (!isLive(stream)) {
          return;
        }
        const error = stream.timedOut
          ? new Error(`The server did not acknowledge the subscription in ${socket.connectionTimeout}ms`)
          : toError(cause);
        onError({ error });
        stream.attempt.lost({ error });
      };

      const closeStreams = () => {
        const streams = [active, pending];
        active = undefined;
        pending = undefined;
        streams.forEach(abortStream);
        subscriptions.forEach((subscription) => {
          subscription.started = false;
        });
      };

      const connection = createReconnectingConnection({
        bindings,
        autoConnect: adapter.adapterOptions?.autoConnect ?? true,
        open: (attempt) => {
          if (typeof (attempt.connection.adapterOptions?.fetch ?? globalThis.fetch) !== "function") {
            onConnectFailed({ error: new Error("fetch is not available in this environment") });
            return null;
          }
          details = attempt.connection;
          currentAttempt = attempt;
          refresh();

          return {
            close: () => {
              details = undefined;
              currentAttempt = undefined;
              closeStreams();
            },
          };
        },
      });

      const listen = (
        listener: ListenerOfAdapter<McpSocketAdapterType>,
        callback: ListenerCallbackType<McpSocketAdapterType, any>,
      ) => {
        const target = getMcpSubscriptionTarget(listener.topic, listener.payload);
        if (typeof target === "string") {
          const removeListener = onListen({ listener, callback });
          const error = new McpSubscriptionError({ message: target, topic: listener.topic });
          onError({ error });
          onListenerEnd({ topic: listener.topic, callbacks: new Set([callback]), error });
          return removeListener;
        }

        const key = getMcpSubscriptionKey(target);
        const subscription = subscriptions.get(key) ?? { key, target, callbacks: new Set(), started: false };
        subscriptions.set(key, subscription);
        subscription.callbacks.add(callback);

        const removeListener = onListen({
          listener,
          callback,
          onUnmount: () => {
            subscription.callbacks.delete(callback);
            if (subscription.callbacks.size === 0 && subscriptions.get(key) === subscription) {
              subscriptions.delete(key);
              scheduleRefresh();
            }
          },
        });

        if (subscription.started) {
          // Joined a subscription the server acknowledged already
          onListenerStart({ topic: listener.topic, callbacks: new Set([callback]) });
        } else {
          scheduleRefresh();
        }
        return removeListener;
      };

      // Notifications only come from the server. Throwing synchronously makes `emitter.emit()` fail at the call site.
      const emit = () => {
        throw new Error("Cannot emit events in the MCP socket adapter, it only receives notifications");
      };

      return {
        connect: connection.connect,
        reconnect: connection.reconnect,
        disconnect: connection.disconnect,
        drop: connection.drop,
        listen,
        emit,
        dispose: () => {
          connection.dispose();
          details = undefined;
          currentAttempt = undefined;
          closeStreams();
        },
      };
    });
