import type { SupabaseChangeEvent, SupabaseChangesPayload } from "./supabase-socket-adapter.types";

/** The server refused a subscription, or it failed and cannot recover on its own */
export class SupabaseSubscriptionError extends Error {
  readonly table: string;

  constructor({ table, message, cause }: { table: string; message: string; cause?: unknown }) {
    super(`Realtime subscription to "${table}" failed: ${message}`, { cause });
    this.name = "SupabaseSubscriptionError";
    this.table = table;
  }
}

/** What one Realtime channel listens to. Listeners with the same one share the channel. */
export type ChannelTargetType = {
  table: string;
  schema: string;
  event: SupabaseChangeEvent;
  filter: string | undefined;
};

export const getChannelTarget = (table: string, payload: SupabaseChangesPayload | undefined): ChannelTargetType => ({
  table,
  schema: payload?.schema ?? "public",
  event: payload?.event ?? "*",
  filter: payload?.filter || undefined,
});

export const getChannelKey = ({ schema, table, event, filter }: ChannelTargetType) =>
  JSON.stringify([schema, table, event, filter ?? ""]);
