/* eslint-disable @typescript-eslint/no-use-before-define */
import type { DefaultMapperType, QueryParamsType } from "@hyper-fetch/core";
import { stringifyQueryParams } from "@hyper-fetch/core";
import type { ListenerCallbackType, ListenerOfAdapter, SocketConnectionType } from "@hyper-fetch/sockets";
import { createReconnectingConnection, SocketAdapter } from "@hyper-fetch/sockets";

import type {
  TrailBaseChangeEvent,
  TrailBaseErrorEvent,
  TrailBaseEventExtraType,
  TrailBaseSocketAdapterOptionsType,
  TrailBaseSocketAdapterType,
} from "./trailbase-socket-adapter.types";
import {
  createEventStreamDecoder,
  getSubscriptionUrl,
  isErrorEvent,
  TrailBaseSubscriptionError,
} from "./trailbase-socket-adapter.utils";

type CallbackType = ListenerCallbackType<TrailBaseSocketAdapterType, any>;

/** One subscription stream, shared by every listener of the same topic and query params */
type SubscriptionType = {
  key: string;
  topic: string;
  queryParams: QueryParamsType | string | undefined;
  callbacks: Set<CallbackType>;
  /** Aborts the running stream. It is missing while the subscription waits for a connection. */
  controller: AbortController | undefined;
  /** The server accepted the subscription and its stream is open */
  started: boolean;
};

/** How a stream stopped: the server refused or ended the subscription, or events may be missing */
type StreamOutcomeType = { ended: Error } | { lost: Error };

/** The connection the streams are opened with, set while the adapter is connected */
type ConnectionType = {
  details: SocketConnectionType<TrailBaseSocketAdapterType>;
  lost: (loss: { error: Error }) => void;
  isCurrent: () => boolean;
};

/** The status of an error event that reports a subscription the user may not read */
const forbiddenStatus = 1;

/**
 * Socket adapter for TrailBase's realtime subscriptions. Every listener subscribes to the changes of a record API
 * over `GET /api/records/v1/<api>/subscribe/*`, a streamed HTTP response, and receives each change as TrailBase sends
 * it: `{ Insert: record }`, `{ Update: record }` or `{ Delete: record }`, with the event's sequence number as
 * `extra.seq`.
 *
 * - The topic is the name of the record API, `"todos"`, or the name and a record id, `"todos/12"`, for changes to one
 *   record. Listener query params are TrailBase's filters, such as `{ "filter[done][$eq]": 0 }`. Listeners with the
 *   same topic and query params share one stream.
 * - A subscription starts (`onStart`) when the server answers with the stream. The server refusing it, for example
 *   with `403`, or sending a forbidden error event ends it (`onEnd`) with a `TrailBaseSubscriptionError`.
 * - TrailBase keeps no history, so a missed event is gone. A gap in the sequence numbers, a loss reported by the
 *   server, or a stream that breaks or closes means events may be missing, so the adapter treats it as a lost
 *   connection: it closes every stream, reconnects with the socket's reconnection settings and opens them again. A
 *   `@hyper-fetch/db` collection refetches the subsets of its syncs on that reconnect.
 *
 * Signed-in users send their auth token in the `headers` adapter option, or per connection from `socket.onConnect`.
 *
 * @example
 * const socket = new Socket({ url: "http://localhost:4000", adapter: TrailBaseSocketAdapter() });
 * const onTodo = socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" });
 * const stop = onTodo.listen(({ data, extra }) => console.log(extra.seq, data));
 */
export const TrailBaseSocketAdapter = (): TrailBaseSocketAdapterType =>
  new SocketAdapter<
    TrailBaseEventExtraType,
    TrailBaseSocketAdapterOptionsType,
    undefined,
    undefined,
    undefined,
    DefaultMapperType,
    QueryParamsType | string
  >({ name: "trailbase", confirmsSubscriptions: true }).setConnector((bindings) => {
    const { adapter, onListen, onEvent, onError, onListenerStart, onListenerEnd, onConnectFailed } = bindings;
    const subscriptions = new Map<string, SubscriptionType>();
    let connection: ConnectionType | undefined;

    const stopStream = (subscription: SubscriptionType) => {
      subscription.controller?.abort();
      subscription.controller = undefined;
      subscription.started = false;
    };

    /** The server refused or ended the subscription. Its listeners end, and a later `listen()` subscribes again. */
    const endSubscription = (subscription: SubscriptionType, error: Error) => {
      stopStream(subscription);
      subscriptions.delete(subscription.key);
      onError({ error });
      onListenerEnd({ topic: subscription.topic, callbacks: new Set(subscription.callbacks), error });
    };

    /** Events may be missing: the whole connection is lost, so it reconnects and every stream starts again */
    const loseConnection = (error: Error) => {
      const current = connection;
      if (current?.isCurrent()) {
        onError({ error });
        current.lost({ error });
      }
    };

    /**
     * Reads the stream until the subscription ends or events may be missing. Rejects when the request or the stream
     * fails, which also means events may be missing.
     */
    const readStream = async (
      subscription: SubscriptionType,
      controller: AbortController,
      details: ConnectionType["details"],
    ): Promise<StreamOutcomeType> => {
      const { topic } = subscription;
      const { headers, fetch: customFetch, fetchOptions } = details.adapterOptions ?? {};
      const fetchStream = customFetch ?? globalThis.fetch;
      const response = await fetchStream(getSubscriptionUrl(details.url, topic, subscription.queryParams), {
        ...fetchOptions,
        method: "GET",
        headers: { accept: "text/event-stream", ...headers },
        signal: controller.signal,
      });

      if (!response.ok) {
        const error = new TrailBaseSubscriptionError({
          topic,
          status: response.status,
          message: (await response.text()) || `the server answered with status ${response.status}`,
        });
        // A server error may pass, a refusal such as a missing permission does not
        return response.status >= 500 ? { lost: error } : { ended: error };
      }

      subscription.started = true;
      onListenerStart({ topic, callbacks: subscription.callbacks });

      let outcome: StreamOutcomeType | undefined;
      let lastSeq: number | undefined;
      const receive = (data: string) => {
        if (outcome) {
          return;
        }
        const event = JSON.parse(data) as TrailBaseChangeEvent | TrailBaseErrorEvent;
        const { seq } = event;
        // Every stream counts its events from 1
        const expected = (lastSeq ?? 0) + 1;
        if (seq !== undefined && seq !== expected) {
          outcome = {
            lost: new TrailBaseSubscriptionError({ topic, message: `missed events ${expected} to ${seq - 1}` }),
          };
          return;
        }
        lastSeq = seq;
        if (isErrorEvent(event)) {
          const error = new TrailBaseSubscriptionError({
            topic,
            message: event.Error.message || `the server sent an error event with status ${event.Error.status}`,
          });
          // A forbidden record ends its subscription on the server. Any other error event means a lost event.
          outcome = event.Error.status === forbiddenStatus ? { ended: error } : { lost: error };
          return;
        }
        const extra: TrailBaseEventExtraType = { seq };
        try {
          onEvent({ topic, data: event, extra, callbacks: subscription.callbacks });
        } catch (error) {
          // A failing listener callback must not stop the stream of the others
          onError({ error: error instanceof Error ? error : new Error(String(error)) });
        }
      };

      const decoder = createEventStreamDecoder(receive);
      const reader = response.body!.getReader();
      const textDecoder = new TextDecoder();
      // `receive` sets the outcome while a chunk is decoded. The caller then stops the stream, which aborts the response.
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk after another
        const chunk = await reader.read();
        if (chunk.done) {
          // TrailBase never ends a subscription on its own, so a stream that closes went down with the server
          return { lost: new TrailBaseSubscriptionError({ topic, message: "the server closed the stream" }) };
        }
        decoder.feed(textDecoder.decode(chunk.value, { stream: true }));
        if (outcome) {
          return outcome;
        }
      }
    };

    const startStream = (subscription: SubscriptionType) => {
      const current = connection;
      if (!current) {
        // Not connected: the stream starts on connect
        return;
      }
      const controller = new AbortController();
      subscription.controller = controller;
      const isCurrent = () => subscription.controller === controller;

      readStream(subscription, controller, current.details).then(
        (outcome) => {
          if (!isCurrent()) {
            return;
          }
          if ("ended" in outcome) {
            endSubscription(subscription, outcome.ended);
          } else {
            loseConnection(outcome.lost);
          }
        },
        (error: Error) => {
          // A stream the adapter aborted rejects too, and that is not a loss
          if (isCurrent()) {
            loseConnection(error);
          }
        },
      );
    };

    const connectionLifecycle = createReconnectingConnection({
      bindings,
      autoConnect: adapter.adapterOptions?.autoConnect ?? true,
      open: (attempt) => {
        const details = attempt.connection;
        if (typeof (details.adapterOptions?.fetch ?? globalThis.fetch) !== "function") {
          onConnectFailed({ error: new Error("fetch is not available in this environment") });
          return null;
        }
        connection = { details, lost: attempt.lost, isCurrent: attempt.isCurrent };
        // The streams are requested before the socket reports the connection, so a refetch it starts comes after them
        subscriptions.forEach((subscription) => {
          if (!subscription.controller) {
            startStream(subscription);
          }
        });
        attempt.ready();
        return {
          close: () => {
            connection = undefined;
            subscriptions.forEach(stopStream);
          },
        };
      },
    });

    const listen = (listener: ListenerOfAdapter<TrailBaseSocketAdapterType>, callback: CallbackType) => {
      const { topic, queryParams } = listener;
      const key = `${topic}${stringifyQueryParams(queryParams)}`;
      const subscription: SubscriptionType = subscriptions.get(key) ?? {
        key,
        topic,
        queryParams,
        callbacks: new Set(),
        controller: undefined,
        started: false,
      };
      subscriptions.set(key, subscription);
      subscription.callbacks.add(callback);

      const removeListener = onListen({
        listener,
        callback,
        onUnmount: () => {
          subscription.callbacks.delete(callback);
          // An ended subscription is gone already
          if (subscription.callbacks.size === 0 && subscriptions.get(key) === subscription) {
            subscriptions.delete(key);
            stopStream(subscription);
          }
        },
      });

      if (subscription.started) {
        // Joined a stream the server accepted already
        onListenerStart({ topic, callbacks: new Set([callback]) });
      } else if (!subscription.controller) {
        startStream(subscription);
      }
      return removeListener;
    };

    // Subscriptions only receive. Throwing synchronously makes `emitter.emit()` fail at the call site.
    const emit = () => {
      throw new Error("Cannot emit events with the TrailBase socket adapter, it only receives record changes");
    };

    return {
      connect: connectionLifecycle.connect,
      reconnect: connectionLifecycle.reconnect,
      disconnect: connectionLifecycle.disconnect,
      drop: connectionLifecycle.drop,
      listen,
      emit,
      dispose: () => {
        connectionLifecycle.dispose();
        connection = undefined;
        subscriptions.forEach(stopStream);
      },
    };
  });
