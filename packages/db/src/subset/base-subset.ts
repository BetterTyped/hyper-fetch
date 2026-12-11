import type { LoaderConfig, RowKey } from "../collection/collection.types";
import type { CollectionRuntime } from "../db/collection.runtime";
import type { SyncSubscription } from "../sync/sync";
import { SnapshotEndedError, SnapshotTimeoutError } from "../sync/sync.errors";
import { startTimer } from "../utils/timer.utils";

/** A query attached to a subset, told when the subset's status or rows change */
export type SubsetObserver = { onSubsetChange: () => void };

/** What every loaded subset shares: who uses it, its load status, freshness and garbage collection */
export type LoadOptions = {
  /**
   * Whether the load waits for the collection's writes in flight, so its response is never older than them. A write's
   * own `onSuccess: "refetch"` does not wait, because the writes queued behind it wait for that refetch.
   */
  waitForWrites?: boolean;
};

export abstract class BaseSubset {
  hasLoaded = false;
  isLoading = false;
  error: unknown = null;
  /**
   * The error a server ended one of the subset's sync subscriptions with, until it starts again. The rows stay, and a
   * query shows it next to them. Kept up to date when a subscription starts or ends, so reading it costs nothing.
   */
  syncError: Error | null = null;
  loadedAt = 0;
  /** Set when events may have been missed, so only a load makes the subset fresh again */
  invalidated = false;
  subscriptions: SyncSubscription[] = [];
  protected observers = new Set<SubsetObserver>();
  protected pending: Promise<void> | undefined;
  /** Stops the release that waits for `gcTime`, set while no query uses the subset */
  private cancelRelease: (() => void) | undefined;
  /** Ends the wait for a snapshot, set while a subset that loads from a snapshot sync waits for one */
  private endWait: (() => void) | undefined;
  private snapshotTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly collection: CollectionRuntime,
    readonly loader: LoaderConfig,
  ) {}

  /** Whether a query is attached */
  isUsed = () => this.observers.size > 0;

  /** How many queries read the subset */
  get observerCount() {
    return this.observers.size;
  }

  attach = (observer: SubsetObserver) => {
    this.cancelRelease?.();
    this.cancelRelease = undefined;
    this.observers.add(observer);
    if (this.observers.size === 1 && this.subscriptions.length === 0) {
      this.subscriptions = this.collection.subscribeSyncs(this);
      this.readSyncError();
    }
  };

  detach = (observer: SubsetObserver) => {
    // A query can read a subset twice, as its source and as the source of a join onto its own collection
    if (!this.observers.delete(observer) || this.observers.size > 0) {
      return;
    }
    this.cancelRelease = startTimer(() => this.dispose(), this.collection.gcTime);
  };

  /** The values that pick a sync's subscription for the subset, by field */
  abstract getEqValues: () => Record<string, unknown>;

  /**
   * Moves the subset to the sync subscriptions its values pick now, for example when the row a key subset holds moved
   * to another team, and leaves the ones it no longer needs.
   */
  refreshSyncs = () => {
    if (!this.isUsed()) {
      return;
    }
    const next = this.collection.subscribeSyncs(this);
    this.subscriptions.filter((subscription) => !next.includes(subscription)).forEach((item) => item.removeUser(this));
    this.subscriptions = next;
    this.readSyncError();
  };

  private readSyncError = () => {
    this.syncError = this.subscriptions.find((subscription) => subscription.error)?.error ?? null;
  };

  /** Stops the subset's timers and ends its wait for a snapshot, for `destroy` */
  stop = () => {
    this.cancelRelease?.();
    this.cancelRelease = undefined;
    this.endWait?.();
  };

  /** Releases the subset: stops its syncs and removes the rows nothing else holds */
  dispose = () => {
    this.stop();
    this.subscriptions.forEach((subscription) => subscription.removeUser(this));
    this.subscriptions = [];
    this.syncError = null;
    this.collection.removeSubset(this);
  };

  /**
   * Whether syncs deliver every insert, update and delete for the subset. A subset that loads from a snapshot sync is
   * live while that sync is, because every snapshot is the whole state.
   */
  isLive = (): boolean => {
    const live = this.subscriptions.filter((subscription) => subscription.isLive());
    const { sync } = this.loader;
    if (sync) {
      return live.some((subscription) => subscription.sync === sync);
    }
    const types = new Set(live.map((item) => item.sync.type));
    return types.has("changes") || (types.has("insert") && types.has("update") && types.has("delete"));
  };

  isFresh = (): boolean => {
    if (!this.hasLoaded || this.invalidated) {
      return false;
    }
    if (this.isLive()) {
      return true;
    }
    const { request } = this.loader;
    // A sync that is down may be missing events right now, however recent the load. A subset that loads from a
    // snapshot sync has no request to compare a stale time with, so it is fresh only while that sync is live.
    if (!request || this.subscriptions.some((subscription) => !subscription.isLive())) {
      return false;
    }
    return this.loadedAt > 0 && Date.now() - this.loadedAt < request.staleTime;
  };

  /** Marks the subset stale, for example after a reconnect that may have missed events */
  invalidate = () => {
    this.invalidated = true;
    this.notify();
  };

  notify = () => {
    this.observers.forEach((observer) => observer.onSubsetChange());
  };

  /** A sync of the subset started or ended, or its socket connected or disconnected */
  onLiveChange = () => {
    this.readSyncError();
    this.watchSnapshotWait();
    this.notify();
  };

  /**
   * Waits for the next snapshot of the sync the subset loads from. There is nothing to fetch, so a fresh subset
   * resolves at once. Otherwise it listens again, in case the server ended the listener, and stays loading until a
   * snapshot is written, the wait fails or the subset is released. Like a load, it never rejects.
   */
  protected waitForSnapshot = (): Promise<void> => {
    if (this.isFresh()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const networkTimer = this.startNetworkTimeout();
      this.isLoading = true;
      this.endWait = () => {
        clearTimeout(networkTimer);
        clearTimeout(this.snapshotTimer);
        this.snapshotTimer = undefined;
        this.endWait = undefined;
        this.isLoading = false;
        resolve();
      };
      this.refreshSyncs();
      this.watchSnapshotWait();
      this.notify();
    });
  };

  /**
   * Runs the snapshot timeout while the subset waits and the sync it loads from is live. A socket that is down sends
   * nothing, so the time counts from when the listener is live again.
   */
  private watchSnapshotWait = () => {
    const { sync } = this.loader;
    if (!sync || !this.endWait || !this.isLive()) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = undefined;
      return;
    }
    if (this.snapshotTimer) {
      return;
    }
    const { syncTimeout } = this.collection.db;
    this.snapshotTimer = setTimeout(() => {
      this.failSnapshot(new SnapshotTimeoutError(sync.listener.topic, syncTimeout, sync.listen ?? "mounted"));
    }, syncTimeout);
  };

  /** A snapshot was written: the subset is loaded and fresh, and the wait for it ends */
  protected completeSnapshot = () => {
    this.hasLoaded = true;
    this.loadedAt = Date.now();
    this.invalidated = false;
    this.error = null;
    this.endWait?.();
  };

  /** A snapshot could not be read or did not arrive: the wait for it ends with the error, and the rows stay */
  failSnapshot = (error: unknown) => {
    this.collection.db.batch(() => {
      this.error = error;
      this.endWait?.();
      this.collection.markSubsetChanged(this);
    });
  };

  /** The server ended the listener the subset loads from. A subset that waits for a snapshot fails with its error. */
  onListenerEnd = (topic: string, error: Error | null) => {
    if (this.endWait) {
      this.failSnapshot(error ?? new SnapshotEndedError(topic));
    }
  };

  /** With persistence, a subset that restored no rows shows an empty result once the network took too long */
  protected startNetworkTimeout = () => {
    const { persistence } = this.collection.db;
    if (!persistence || this.hasLoaded) {
      return;
    }
    return setTimeout(() => {
      if (this.hasLoaded) {
        return;
      }
      this.hasLoaded = true;
      this.loadedAt = 0;
      this.invalidated = true;
      this.notify();
    }, persistence.networkTimeout);
  };

  /** Whether the load in flight loads the whole subset, rather than its next page */
  protected pendingIsFull = true;

  /** Loads the subset unless a load of the whole subset is in flight. One asked during a next page runs after it. */
  load = (options: LoadOptions = {}): Promise<void> => {
    if (this.pending && !this.pendingIsFull) {
      return this.pending.then(() => this.load(options));
    }
    if (!this.pending) {
      this.pendingIsFull = true;
      const pending: Promise<void> = this.run(options).finally(() => {
        // A next page may have started meanwhile, and it is the load in flight now
        if (this.pending === pending) {
          this.pending = undefined;
        }
      });
      this.pending = pending;
    }
    return this.pending;
  };

  /** Loads again after the load in flight, so the result is newer than anything sent before */
  reload = async (options: LoadOptions = {}): Promise<void> => {
    await this.pending;
    return this.load(options);
  };

  /** Refetches when the subset is stale and no load is in flight */
  revalidate = () => {
    if (!this.isLoading && !this.isFresh()) {
      this.load();
    }
  };

  abstract holds: (key: RowKey) => boolean;

  protected abstract run: (options: LoadOptions) => Promise<void>;

  /** Starts a load. It listens again to the syncs the server ended, so a refetch also brings back their events. */
  protected beginLoad = () => {
    this.isLoading = true;
    this.subscriptions.forEach((subscription) => {
      subscription.resume();
      subscription.beginLoad(this);
    });
    this.notify();
  };

  protected endLoad = () => {
    this.isLoading = false;
    this.subscriptions.forEach((subscription) => subscription.endLoad(this));
  };

  /**
   * Holds the events of the subset's syncs while a snapshot is validated, so they apply after it. Unlike a load, the
   * subset's loading state does not change: a subset that only waits for a snapshot holds nothing, so the subsets that
   * share its syncs keep receiving events.
   */
  protected holdSyncs = () => {
    this.subscriptions.forEach((subscription) => subscription.beginLoad(this));
  };

  protected releaseSyncs = () => {
    this.subscriptions.forEach((subscription) => subscription.endLoad(this));
  };
}
