import type { SupabaseChange, SupabaseRealtimeChannel, SupabaseRealtimeClient } from "@hyper-fetch/supabase";

type Deliver = (change: SupabaseChange) => void;

/**
 * Supabase Realtime in the browser, so the example runs without a project. `server.ts` publishes each write as a
 * change, and a `BroadcastChannel` carries it to every open tab of this site. With a project you pass the supabase-js
 * client instead, and nothing else changes.
 */
const broadcast = new BroadcastChannel("hyper-fetch-db-supabase");
const channels = new Map<SupabaseRealtimeChannel, Deliver>();

broadcast.onmessage = ({ data }: MessageEvent<SupabaseChange>) => channels.forEach((deliver) => deliver(data));

/** Sends a change to the channels of every tab, this one included, as Realtime streams the database's changes */
export const publish = (change: SupabaseChange) => {
  broadcast.postMessage(change);
  channels.forEach((deliver) => deliver(change));
};

/** Realtime filters hold one condition: `column=eq.value` or `column=in.(a,b)` */
const matches = (row: Record<string, unknown>, filter: string | undefined) => {
  if (!filter) return true;
  const [column, condition] = filter.split("=");
  const value = String(row[column]);
  if (condition.startsWith("eq.")) return value === condition.slice("eq.".length);
  return condition.slice("in.(".length, -1).split(",").includes(value);
};

export const fakeRealtime: SupabaseRealtimeClient = {
  channel: () => {
    const bindings: Parameters<SupabaseRealtimeChannel["on"]>[] = [];
    const channel: SupabaseRealtimeChannel = {
      on: (...binding) => {
        bindings.push(binding);
        return channel;
      },
      subscribe: (callback) => {
        channels.set(channel, (change) =>
          bindings.forEach(([, { event, table, filter }, deliver]) => {
            // Realtime checks a filter against the new row, and against the old row of a delete, which is only its key
            const row = change.eventType === "DELETE" ? change.old : change.new;
            if ((event === "*" || event === change.eventType) && table === change.table && matches(row, filter)) {
              deliver(change);
            }
          }),
        );
        setTimeout(() => callback?.("SUBSCRIBED"));
        return channel;
      },
    };
    return channel;
  },
  removeChannel: (channel) => {
    channels.delete(channel);
    return Promise.resolve("ok");
  },
};
