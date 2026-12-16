import type { DefaultMapperType } from "@hyper-fetch/core";
import { SocketAdapter } from "@hyper-fetch/sockets";
import type { ListenerCallbackType, SocketAdapterInstance } from "@hyper-fetch/sockets";
import type { ConvexClient } from "convex/browser";

import { getConvexFunctionName, toError, toFunctionReference } from "../adapter/adapter.utils";
import type { ConvexSocketAdapterType, ConvexSocketExtraType } from "./socket.types";

type CallbackType = ListenerCallbackType<SocketAdapterInstance, any>;

/** One `listen()`: a query function called with one set of arguments, delivered to one callback */
type SubscriptionType = {
  topic: string;
  name: string;
  args: Record<string, unknown>;
  callback: CallbackType;
  /** Stops the `onUpdate` subscription, set while it runs */
  stop?: () => void;
  /** Convex delivered a result since the subscription started */
  started: boolean;
};

/**
 * Socket adapter for live Convex queries, on a `ConvexClient` the app creates. A listener's topic is the query
 * function's path in the generated `api` object (`messages/list` runs `messages:list`), and its payload is the
 * function's arguments. Each listener is an `onUpdate` subscription: it receives the query's whole result first and
 * again every time the result changes.
 *
 * The socket is connected from the start, as `ConvexClient` is. A subscription counts as started when its first result
 * arrives. A query function that throws ends it with the error, and listening again starts it anew. `disconnect()`
 * stops every subscription and `connect()` starts them again,
 * each with a fresh first result. Convex reconnects its own WebSocket and catches its queries up on its own, so a
 * dropped connection is not reported. Convex has no events to send: mutations are requests of the `ConvexAdapter`, so
 * `emit` fails.
 *
 * @param convex - The app's `ConvexClient`, the same one the `ConvexAdapter` uses
 * @example
 * const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
 * const socket = new Socket({ url: import.meta.env.VITE_CONVEX_URL, adapter: ConvexSocketAdapter(convex) });
 * const sdk = createConvexSdk(api, { client, socket });
 *
 * sdk.messages.list.$listener.setPayload({ channelId }).listen(({ data }) => render(data));
 */
export const ConvexSocketAdapter = (convex: ConvexClient): ConvexSocketAdapterType =>
  new SocketAdapter<ConvexSocketExtraType, undefined, undefined, undefined, undefined, DefaultMapperType, undefined>({
    name: "convex",
    // `ConvexClient` opens its connection on its own, so listeners start right away
    defaultConnected: true,
    // The first result confirms a subscription
    confirmsSubscriptions: true,
  }).setConnector(
    ({
      adapter,
      onConnect,
      onConnected,
      onDisconnect,
      onDisconnected,
      onReconnect,
      onListen,
      onEvent,
      onEmitError,
      onError,
      onListenerStart,
      onListenerEnd,
    }) => {
      const subscriptions = new Set<SubscriptionType>();

      const stop = (subscription: SubscriptionType) => {
        subscription.stop?.();
        // oxlint-disable-next-line no-param-reassign -- the subscription is this module's own record
        subscription.stop = undefined;
      };

      const deliver = (subscription: SubscriptionType, result: unknown) => {
        const callbacks = new Set([subscription.callback]);
        if (!subscription.started) {
          // oxlint-disable-next-line no-param-reassign -- the subscription is this module's own record
          subscription.started = true;
          onListenerStart({ topic: subscription.topic, callbacks });
        }
        try {
          onEvent({
            topic: subscription.topic,
            data: result,
            extra: { args: subscription.args },
            callbacks,
          });
        } catch (error) {
          // A throwing callback must not reach Convex, which would stop calling the other callbacks of the query
          onError({ error: toError(error) });
        }
      };

      /** The query function threw: the subscription ends, and listening again starts it anew */
      const fail = (subscription: SubscriptionType, error: Error) => {
        stop(subscription);
        subscriptions.delete(subscription);
        onError({ error });
        onListenerEnd({
          topic: subscription.topic,
          callbacks: new Set([subscription.callback]),
          error,
        });
      };

      const start = (subscription: SubscriptionType) => {
        // oxlint-disable-next-line no-param-reassign -- the subscription is this module's own record
        subscription.started = false;
        // oxlint-disable-next-line no-param-reassign -- the subscription is this module's own record
        subscription.stop = convex.onUpdate(
          toFunctionReference<"query">(subscription.name),
          subscription.args,
          (result) => deliver(subscription, result),
          (error) => fail(subscription, toError(error)),
        );
      };

      const listen: ConvexSocketAdapterType["listen"] = (listener, callback) => {
        const subscription: SubscriptionType = {
          topic: listener.topic,
          name: getConvexFunctionName(listener.topic),
          args: (listener.payload as Record<string, unknown> | undefined) ?? {},
          callback,
          started: false,
        };
        subscriptions.add(subscription);
        const removeListener = onListen({
          listener,
          callback,
          onUnmount: () => {
            stop(subscription);
            subscriptions.delete(subscription);
          },
        });
        if (adapter.connected) {
          start(subscription);
        }
        return removeListener;
      };

      const connect = async () => {
        const connection = await onConnect();
        if (!connection) {
          return;
        }
        onConnected();
        subscriptions.forEach((subscription) => {
          if (!subscription.stop) {
            start(subscription);
          }
        });
      };

      const disconnect = async () => {
        subscriptions.forEach(stop);
        onDisconnect();
        onDisconnected();
      };

      const reconnect = () => {
        onReconnect({ disconnect, connect });
      };

      const emit: ConvexSocketAdapterType["emit"] = (emitter) => {
        onEmitError({
          emitter,
          error: new Error("Convex has no events to send. Call a mutation with the ConvexAdapter instead."),
        });
      };

      // The socket is destroyed or the adapter moves to another socket: no subscription may keep running
      const dispose = () => {
        subscriptions.forEach(stop);
        subscriptions.clear();
      };

      return { connect, disconnect, reconnect, listen, emit, dispose };
    },
  );
