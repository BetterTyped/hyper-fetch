/* eslint-disable @typescript-eslint/no-use-before-define */
import type { DefaultMapperType } from "@hyper-fetch/core";
import type { ListenerCallbackType, ListenerOfAdapter } from "@hyper-fetch/sockets";
import { createReconnectingConnection, SocketAdapter } from "@hyper-fetch/sockets";

import type {
  SupabaseChangesPayload,
  SupabaseEventExtraType,
  SupabaseRealtimeChannel,
  SupabaseRealtimeClient,
  SupabaseSocketAdapterOptionsType,
  SupabaseSocketAdapterType,
} from "./supabase-socket-adapter.types";
import type { ChannelTargetType } from "./supabase-socket-adapter.utils";
import { getChannelKey, getChannelTarget, SupabaseSubscriptionError } from "./supabase-socket-adapter.utils";

type CallbackType = ListenerCallbackType<SupabaseSocketAdapterType, any>;

/** One Realtime channel, shared by every listener with the same table, schema, event and filter */
type ChannelEntryType = {
  key: string;
  target: ChannelTargetType;
  callbacks: Set<CallbackType>;
  /** The running channel. It is missing while the adapter is not connected. */
  channel: SupabaseRealtimeChannel | undefined;
  /** Realtime confirmed the subscription */
  started: boolean;
};

/** The connection the channels are opened in, set while the adapter is connected */
type ConnectionType = {
  lost: (loss: { error: Error }) => void;
  isCurrent: () => boolean;
};

/**
 * Socket adapter for Supabase Realtime's database changes (`postgres_changes`). It opens channels on a supabase-js
 * client the app creates, so the project URL, the key, the signed-in user and the WebSocket stay the app's.
 *
 * - The topic is the table, `"posts"`. The payload says what to hear: `{ event, schema, filter }`, such as
 *   `{ event: "UPDATE", filter: "team_id=eq.1" }`. Without a payload, a listener hears every change of the table in
 *   the `public` schema. Listeners with the same table, schema, event and filter share one channel.
 * - Listeners receive each change as Realtime sends it: `eventType`, `new`, `old` and `errors`. Realtime checks a
 *   filter against the new row, so a filtered listener never hears an update that moves a row out of its filter.
 * - A subscription starts (`onStart`) when Realtime confirms it. The server refusing it, for example for a table that
 *   is not in the `supabase_realtime` publication, ends it (`onEnd`) with a `SupabaseSubscriptionError`.
 * - Realtime keeps no history, so changes made while a channel is down are gone. A channel that fails, times out or
 *   closes after it started counts as a lost connection: the adapter closes its channels, reconnects with the
 *   socket's reconnection settings and opens them again. A `@hyper-fetch/db` collection reloads the subsets of its
 *   syncs on that reconnect.
 *
 * `socket.disconnect()` closes only the adapter's channels. The supabase-js client and its other channels stay open.
 *
 * @param client - A supabase-js client from `createClient()`, a `RealtimeClient`, or any object with their `channel`
 *   and `removeChannel` methods
 * @example
 * import { createClient } from "@supabase/supabase-js";
 * import { Socket } from "@hyper-fetch/sockets";
 * import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";
 *
 * const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
 * const socket = new Socket({ url: SUPABASE_URL, adapter: SupabaseSocketAdapter(supabase) });
 *
 * const onPost = socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload>()({ topic: "posts" });
 * const stop = onPost.setPayload({ filter: "team_id=eq.1" }).listen(({ data }) => console.log(data.eventType, data.new));
 */
export const SupabaseSocketAdapter = (client: SupabaseRealtimeClient): SupabaseSocketAdapterType =>
  new SocketAdapter<
    SupabaseEventExtraType,
    SupabaseSocketAdapterOptionsType,
    undefined,
    undefined,
    undefined,
    DefaultMapperType,
    undefined
  >({ name: "supabase", confirmsSubscriptions: true }).setConnector((bindings) => {
    const { adapter, onListen, onEvent, onError, onListenerStart, onListenerEnd } = bindings;
    const entries = new Map<string, ChannelEntryType>();
    let connection: ConnectionType | undefined;
    let channelCount = 0;

    const stopChannel = (entry: ChannelEntryType) => {
      const { channel } = entry;
      entry.channel = undefined;
      entry.started = false;
      if (channel) {
        // The channel is detached already, so a failure to leave it changes nothing
        client.removeChannel(channel).catch(() => null);
      }
    };

    /** The server refused the subscription. Its listeners end, and a later `listen()` subscribes again. */
    const endSubscription = (entry: ChannelEntryType, error: Error) => {
      stopChannel(entry);
      entries.delete(entry.key);
      onError({ error });
      onListenerEnd({ topic: entry.target.table, callbacks: new Set(entry.callbacks), error });
    };

    /** Changes may be missing: the whole connection is lost, so it reconnects and every channel starts again */
    const loseConnection = (error: Error) => {
      const current = connection;
      if (current?.isCurrent()) {
        onError({ error });
        current.lost({ error });
      }
    };

    const startChannel = (entry: ChannelEntryType) => {
      if (!connection) {
        // Not connected: the channel starts on connect
        return;
      }
      const { table, schema, event, filter } = entry.target;
      channelCount += 1;
      const name = `hyper-fetch:${schema}:${table}:${channelCount}`;
      // `wait` holds `SUBSCRIBED` until the server streams the changes, so no change after it is missed
      const channel = client.channel(name, { config: { postgres_changes_options: { wait: true } } });
      entry.channel = channel;
      const isCurrent = () => entry.channel === channel;

      channel.on("postgres_changes", { event, schema, table, ...(filter ? { filter } : {}) }, (payload) => {
        if (!isCurrent()) {
          return;
        }
        try {
          onEvent({ topic: table, data: payload, extra: { channel: name }, callbacks: entry.callbacks });
        } catch (error) {
          // A failing listener callback must not stop the channel of the others
          onError({ error: error instanceof Error ? error : new Error(String(error)) });
        }
      });

      channel.subscribe((status, error) => {
        if (!isCurrent()) {
          return;
        }
        if (status === "SUBSCRIBED") {
          if (!entry.started) {
            entry.started = true;
            onListenerStart({ topic: table, callbacks: entry.callbacks });
          }
          return;
        }
        const message = error?.message || `the channel reported ${status}`;
        // A join the server answered with an error carries its reply as the cause. Errors of the WebSocket do not.
        if (!entry.started && status === "CHANNEL_ERROR" && error?.cause !== undefined) {
          endSubscription(entry, new SupabaseSubscriptionError({ table, message, cause: error }));
          return;
        }
        loseConnection(new SupabaseSubscriptionError({ table, message, cause: error }));
      });
    };

    const connectionLifecycle = createReconnectingConnection({
      bindings,
      autoConnect: adapter.adapterOptions?.autoConnect ?? true,
      open: (attempt) => {
        connection = { lost: attempt.lost, isCurrent: attempt.isCurrent };
        // The channels start before the socket reports the connection, so a reload it starts comes after them
        entries.forEach((entry) => {
          if (!entry.channel) {
            startChannel(entry);
          }
        });
        attempt.ready();
        return {
          close: () => {
            connection = undefined;
            entries.forEach(stopChannel);
          },
        };
      },
    });

    const listen = (listener: ListenerOfAdapter<SupabaseSocketAdapterType>, callback: CallbackType) => {
      const target = getChannelTarget(listener.topic, listener.payload as SupabaseChangesPayload | undefined);
      const key = getChannelKey(target);
      const entry: ChannelEntryType = entries.get(key) ?? {
        key,
        target,
        callbacks: new Set(),
        channel: undefined,
        started: false,
      };
      entries.set(key, entry);
      entry.callbacks.add(callback);

      const removeListener = onListen({
        listener,
        callback,
        onUnmount: () => {
          entry.callbacks.delete(callback);
          // An ended subscription is gone already
          if (entry.callbacks.size === 0 && entries.get(key) === entry) {
            entries.delete(key);
            stopChannel(entry);
          }
        },
      });

      if (entry.started) {
        // Joined a channel Realtime confirmed already
        onListenerStart({ topic: target.table, callbacks: new Set([callback]) });
      } else if (!entry.channel) {
        startChannel(entry);
      }
      return removeListener;
    };

    // Database changes only arrive. Throwing synchronously makes `emitter.emit()` fail at the call site.
    const emit = () => {
      throw new Error("Cannot emit events with the Supabase socket adapter, it only receives database changes");
    };

    return {
      connect: connectionLifecycle.connect,
      reconnect: connectionLifecycle.reconnect,
      disconnect: connectionLifecycle.disconnect,
      drop: connectionLifecycle.drop,
      listen,
      emit,
      dispose: () => {
        connectionLifecycle.disconnect();
        entries.forEach(stopChannel);
      },
    };
  });
