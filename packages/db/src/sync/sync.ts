import type { ListenerInstance } from "@hyper-fetch/sockets";

import type { SyncConfig } from "../collection/collection.types";
import type { Stamp } from "../store/store.types";

export type SyncHost = {
  tick: () => number;
  /**
   * Reads a message as a snapshot and gives it to the subsets that load from the subscription. `taken` says they
   * replaced their rows with it. Otherwise `rows` holds the rows of a snapshot that no subset loads from.
   */
  readSnapshot: (
    subscription: SyncSubscription,
    message: unknown,
    stamp: Stamp,
  ) => { taken: boolean; rows?: readonly unknown[] };
  applySyncMessage: (sync: SyncConfig, message: unknown, stamp: Stamp) => void;
  /** Writes the complete rows of a snapshot that no subset loads from, like inserts */
  applyRows: (rows: readonly unknown[], stamp: Stamp) => void;
  onLiveChange: () => void;
  /** The server ended the subscription, with its error when it failed */
  onEnd: (subscription: SyncSubscription, error: Error | null) => void;
  onRemove: (subscription: SyncSubscription) => void;
};

/**
 * One server-side subscription of a sync, for one set of filter values. Subsets that need the same subscription
 * share it, and it stops when the last one releases it.
 *
 * While a subset that uses it is loading, events are buffered and applied after the response, so an `update` for a row
 * that only the response brings is not lost.
 *
 * A snapshot is never buffered: it is the state at the point it arrives, so it replaces the events buffered before it.
 */
export class SyncSubscription {
  started = false;
  /** The error the server ended the subscription with, until it starts again */
  error: Error | null = null;
  private users = new Set<object>();
  private loading = new Set<object>();
  private buffer: (() => void)[] = [];
  /**
   * Set before the listener is asked to listen. A connected socket starts the listener inside that call, and what the
   * start notifies can add a user again, which must not listen a second time.
   */
  private listening = false;
  private unsubscribe: (() => void) | undefined;

  readonly id: string;
  readonly sync: SyncConfig;
  readonly listener: ListenerInstance;
  /** The values of the sync's `where` fields that picked this subscription, by field */
  readonly where: Record<string, unknown>;
  private readonly host: SyncHost;

  constructor(options: {
    id: string;
    sync: SyncConfig;
    listener: ListenerInstance;
    where: Record<string, unknown>;
    host: SyncHost;
  }) {
    this.id = options.id;
    this.sync = options.sync;
    this.listener = options.listener;
    this.where = options.where;
    this.host = options.host;
  }

  /** Whether the server has started the subscription and the socket is connected */
  isLive = () => this.started && this.listener.socket.adapter.connected;

  addUser = (user: object) => {
    this.users.add(user);
    this.listen();
  };

  /** Listens again after the server ended the subscription, for example on a refetch */
  resume = () => {
    if (this.users.size > 0) {
      this.listen();
    }
  };

  private listen = () => {
    if (this.listening) {
      return;
    }
    this.listening = true;
    // A `changes` sync reads the whole event, such as a Firestore snapshot with its grouped changes
    const toMessage = (event: { data: unknown }) => (this.sync.type === "changes" ? event : event.data);
    this.unsubscribe = this.listener.listen((event: { data: unknown }) => this.receive(toMessage(event)), {
      onStart: () => {
        this.started = true;
        this.error = null;
        this.host.onLiveChange();
      },
      onEnd: ({ error }) => {
        this.started = false;
        this.error = error;
        this.listening = false;
        this.unsubscribe = undefined;
        this.host.onEnd(this, error);
        this.host.onLiveChange();
      },
    });
  };

  removeUser = (user: object) => {
    this.users.delete(user);
    this.endLoad(user);
    if (this.users.size > 0) {
      return;
    }
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.listening = false;
    this.started = false;
    this.host.onRemove(this);
  };

  getUsers = () => [...this.users];

  beginLoad = (user: object) => {
    this.loading.add(user);
  };

  endLoad = (user: object) => {
    this.loading.delete(user);
    if (this.loading.size > 0) {
      return;
    }
    const buffered = this.buffer;
    this.buffer = [];
    buffered.forEach((apply) => apply());
  };

  private receive = (message: unknown) => {
    const seq = this.host.tick();
    const stamp: Stamp = { kind: "now", seq, wall: Date.now() };
    const { taken, rows } = this.host.readSnapshot(this, message, stamp);
    if (taken) {
      // The events before a snapshot are part of it already, and one of them could bring back a row it left out
      this.buffer = [];
      return;
    }
    const apply = rows
      ? () => this.host.applyRows(rows, stamp)
      : () => this.host.applySyncMessage(this.sync, message, stamp);
    if (this.loading.size > 0) {
      this.buffer.push(apply);
      return;
    }
    apply();
  };
}
