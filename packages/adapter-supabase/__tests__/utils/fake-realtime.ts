import type { FakeWrite } from "../../../adapter-postgrest/__tests__/utils/fake-postgrest";
import type { SupabaseChange, SupabaseChannelStatus, SupabaseRealtimeChannel } from "../../src";

type Row = Record<string, unknown>;
type Status = SupabaseChannelStatus;
type Binding = {
  filter: { event: string; schema: string; table?: string; filter?: string };
  callback: (payload: SupabaseChange) => void;
};

/** Every row's primary key is `id`, as in the seed */
const primaryKey = "id";

/** Realtime reads a filter value as text and compares it with the column cast to text */
const matchesFilter = (row: Row, filter: string | undefined) => {
  if (!filter) {
    return true;
  }
  const [column, condition] = filter.split("=");
  const dot = condition.indexOf(".");
  const op = condition.slice(0, dot);
  const operand = condition.slice(dot + 1);
  if (!(column in row) || row[column] === null) {
    return false;
  }
  const value = String(row[column]);
  if (op === "eq") {
    return value === operand;
  }
  if (op === "in") {
    return operand.slice(1, -1).split(",").includes(value);
  }
  throw new Error(`The fake Realtime does not know the filter "${filter}"`);
};

/**
 * A channel of the fake Realtime. It joins on `subscribe`, a tick later, and receives the changes the fake PostgREST
 * makes with Realtime's rules (see `createFakeRealtime`).
 */
class FakeChannel implements SupabaseRealtimeChannel {
  bindings: Binding[] = [];
  status: Status | "joining" | "removed" = "joining";
  private onStatus: ((status: Status, error?: Error) => void) | undefined;

  constructor(
    readonly name: string,
    readonly options: unknown,
    private readonly realtime: FakeRealtime,
  ) {}

  get topic() {
    return `realtime:${this.name}`;
  }

  on(_type: string, filter: Binding["filter"], callback: Binding["callback"]) {
    this.bindings.push({ filter, callback });
    return this;
  }

  subscribe(callback?: (status: Status, error?: Error) => void) {
    this.onStatus = callback;
    setTimeout(() => {
      if (this.status !== "joining") {
        return;
      }
      const refusal = this.bindings
        .map((binding) => this.realtime.refusals.get(binding.filter.table ?? ""))
        .find(Boolean);
      if (refusal) {
        this.status = "CHANNEL_ERROR";
        this.onStatus?.("CHANNEL_ERROR", new Error(refusal, { cause: { reason: refusal } }));
        return;
      }
      this.report("SUBSCRIBED");
    }, 0);
    return this;
  }

  /** Reports a status as Realtime would, such as `CHANNEL_ERROR` when the WebSocket fails */
  report(status: Status, error?: Error) {
    this.status = status;
    this.onStatus?.(status, error);
  }

  deliver(write: FakeWrite, committedAt = new Date().toISOString()) {
    if (this.status !== "SUBSCRIBED") {
      return;
    }
    const row = write.type === "DELETE" ? write.old! : write.new!;
    // Without `REPLICA IDENTITY FULL`, the old row of an update or delete holds only the primary key
    const old = this.realtime.replicaIdentityFull ? { ...write.old } : { [primaryKey]: write.old?.[primaryKey] };
    const checked = write.type === "DELETE" ? old : row;
    this.bindings.forEach(({ filter, callback }) => {
      const sameEvent = filter.event === "*" || filter.event === write.type;
      if (!sameEvent || filter.table !== write.table || !matchesFilter(checked, filter.filter)) {
        return;
      }
      callback({
        schema: filter.schema,
        table: write.table,
        commit_timestamp: committedAt,
        errors: null,
        eventType: write.type,
        new: write.type === "DELETE" ? {} : { ...row },
        old: write.type === "INSERT" ? {} : old,
      } as SupabaseChange);
    });
  }
}

export type FakeRealtime = {
  channel: (name: string, options?: unknown) => FakeChannel;
  removeChannel: (channel: FakeChannel) => Promise<unknown>;
  channels: FakeChannel[];
  /** Tables whose subscriptions the server refuses, with the reason */
  refusals: Map<string, string>;
  replicaIdentityFull: boolean;
  /** Sends a write of the fake PostgREST to the channels that hear it, a tick later, as Realtime streams the WAL */
  receive: (write: FakeWrite) => void;
  /** The channels that are not removed */
  open: () => FakeChannel[];
};

/**
 * Supabase Realtime in memory, for the specs that run without Docker. It follows what Realtime does, as the specs
 * against the local Supabase stack pin it:
 *
 * - A filter is checked against the new row of an insert or update, so a row that leaves a filter sends nothing.
 * - A delete is checked against the old row, which holds only the primary key unless the table has
 *   `REPLICA IDENTITY FULL`. So a filtered channel hears no delete by default.
 */
export const createFakeRealtime = (): FakeRealtime => {
  const realtime: FakeRealtime = {
    channels: [],
    refusals: new Map(),
    replicaIdentityFull: false,
    channel: (name, options) => {
      const channel = new FakeChannel(name, options, realtime);
      realtime.channels.push(channel);
      return channel;
    },
    removeChannel: (channel) => {
      channel.status = "removed";
      return Promise.resolve("ok");
    },
    receive: (write) => {
      // Every channel gets the same commit, so the same timestamp
      const committedAt = new Date().toISOString();
      setTimeout(() => realtime.channels.forEach((channel) => channel.deliver(write, committedAt)), 0);
    },
    open: () => realtime.channels.filter((channel) => channel.status !== "removed"),
  };
  return realtime;
};
