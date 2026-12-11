import type { AnyRequestPatch, LoaderConfig, RowKey } from "../collection/collection.types";
import type { CollectionRuntime } from "../db/collection.runtime";
import { evaluate } from "../operators/operators.utils";
import type { ListPlan } from "../query/planner";
import { getOrderMapping, getWhereMapping } from "../query/planner";
import type { QueryDefinition } from "../query/query.types";
import type { Row, Stamp } from "../store/store.types";
import { applyRequestPatches } from "../utils/request.utils";
import type { LoadOptions } from "./base-subset";
import { BaseSubset } from "./base-subset";

/**
 * The rows one list loader returned for one set of sent conditions, order and range. It owns those rows until it is
 * released, and records which rows a refetch no longer returned.
 */
export class ListSubset extends BaseSubset {
  owned = new Set<RowKey>();
  /** Rows that inserts added inside a paginated subset's range */
  inserted = new Set<RowKey>();
  /** Rows a refetch no longer returned, which another subset still holds */
  excluded = new Set<RowKey>();
  orderIndex = new Map<RowKey, number>();
  cursor: unknown = undefined;
  hasMore = false;
  /** How many pages a paginated subset has loaded, so a refetch reloads all of them */
  pages = 0;
  /** When the newest snapshot arrived, so one that finishes validating after a newer one is not written */
  private snapshotSeq = 0;
  /** How many snapshots are being validated, which hold the events of the subset's syncs */
  private snapshotsPending = 0;

  readonly listLoader: LoaderConfig;
  readonly plan: ListPlan;
  readonly definition: Pick<QueryDefinition, "orderBy" | "limit">;

  constructor(
    collection: CollectionRuntime,
    options: { loader: LoaderConfig; plan: ListPlan; definition: Pick<QueryDefinition, "orderBy" | "limit"> },
  ) {
    super(collection, options.loader);
    this.listLoader = options.loader;
    this.plan = options.plan;
    this.definition = options.definition;
  }

  get id() {
    return this.plan.subsetId;
  }

  /** The values of the subset's sent `eq` conditions, which syncs use to pick their subscription */
  getEqValues = (): Record<string, unknown> => {
    return Object.fromEntries(
      this.plan.sent.filter((node) => node.op === "eq").map((node) => [node.field, node.value]),
    );
  };

  /** The values of the `inArray` conditions the loader sends as they are, by field */
  getInArrayValues = (): Record<string, readonly unknown[]> => {
    return Object.fromEntries(
      this.plan.sent
        .filter((node) => node.op === "inArray")
        .map((node) => [node.field, node.value as readonly unknown[]]),
    );
  };

  /** Whether a row matches what the backend was asked for, including the loader's fixed filters */
  matchesSent = (row: Row) => {
    const fixed = this.listLoader.fixed ?? {};
    const fixedMatch = Object.keys(fixed).every((field) => evaluate({ op: "eq", field, value: fixed[field] }, row));
    return fixedMatch && this.plan.sent.every((node) => evaluate(node, row, this.collection.config.compare));
  };

  /** Whether the backend decides membership alone: pages, or a server-only operator the client cannot evaluate */
  get ownsOnly() {
    return this.plan.paginated || this.plan.sent.some((node) => node.op === "server");
  }

  holds = (key: RowKey) => {
    if (this.ownsOnly) {
      return this.owned.has(key) || this.inserted.has(key);
    }
    if (this.excluded.has(key)) {
      return false;
    }
    const row = this.collection.store.getServerRow(key);
    return this.owned.has(key) || Boolean(row && this.matchesSent(row));
  };

  /** Adds an inserted row to a paginated subset when it sorts inside the loaded range */
  noteInsert = (key: RowKey) => {
    this.excluded.delete(key);
    if (!this.plan.paginated) {
      // A new row may match a server-only operator, which only a refetch can tell
      if (this.ownsOnly && this.hasLoaded) {
        this.invalidate();
      }
      return;
    }
    if (this.fitsLoadedRange(key)) {
      this.inserted.add(key);
    }
  };

  /**
   * Whether a paginated subset shows a row only a pending write created. It does when the row matches what was sent
   * and sorts inside the loaded range, so an optimistic insert shows at once, like in lists that are not paginated.
   * Once the server confirms it, `noteInsert` keeps it.
   */
  holdsPendingInsert = (key: RowKey) => {
    const { store } = this.collection;
    return this.plan.paginated && store.hasLayer(key) && !store.getServerRow(key) && this.fitsLoadedRange(key);
  };

  /** Whether a row belongs between the loaded pages, rather than in a page not loaded yet */
  private fitsLoadedRange = (key: RowKey) => {
    const row = this.collection.store.get(key);
    if (!row || !this.matchesSent(row)) {
      return false;
    }
    if (!this.hasMore) {
      return true;
    }
    const compare = this.collection.createComparator(this.definition.orderBy, [this]);
    const last = [...this.owned].toSorted(compare).pop();
    return last !== undefined && compare(key, last) < 0;
  };

  /** Loads the page after the last loaded one */
  loadNext = (): Promise<void> => {
    if (!this.hasMore || this.isLoading) {
      return this.pending ?? Promise.resolve();
    }
    this.pendingIsFull = false;
    const pending: Promise<void> = this.loadPages(false).finally(() => {
      if (this.pending === pending) {
        this.pending = undefined;
      }
    });
    this.pending = pending;
    return pending;
  };

  /** A subset that loads from a snapshot sync has no request: it waits for the sync's next snapshot */
  protected run = (options: LoadOptions) => {
    return this.listLoader.sync ? this.waitForSnapshot() : this.loadPages(true, options.waitForWrites !== false);
  };

  /**
   * Replaces the subset's rows with a snapshot, the way a complete reload does. A snapshot is the state at the point
   * it arrived: while the db is restoring or the rows are validated, the events of the subset's syncs wait and apply
   * after it, and a newer snapshot takes its place.
   */
  applySnapshot = (items: unknown[], stamp: Stamp) => {
    const { db } = this.collection;
    this.snapshotSeq = stamp.seq;
    const prepared = db.isReady ? this.collection.prepareServerRows(items) : undefined;
    if (prepared && !(prepared instanceof Promise)) {
      this.writeSnapshot(prepared, stamp);
      return;
    }
    this.applySnapshotLater(items, stamp, prepared);
  };

  private applySnapshotLater = async (items: unknown[], stamp: Stamp, prepared: Promise<Row[]> | undefined) => {
    const { db } = this.collection;
    const { generation } = db;
    this.snapshotsPending += 1;
    this.holdSyncs();
    try {
      await db.ready;
      const rows = await (prepared ?? this.collection.prepareServerRows(items));
      // After `clear` the snapshot belongs to the previous user, and a released subset has no rows to replace
      const current = db.generation === generation && this.collection.listSubsets.get(this.id) === this;
      if (current && !db.isDestroyed && this.snapshotSeq === stamp.seq) {
        this.writeSnapshot(rows, stamp);
      }
    } catch (error) {
      db.emitError({ type: "sync", error, collection: this.collection.name });
      this.failSnapshot(error);
    } finally {
      this.snapshotsPending -= 1;
      if (this.snapshotsPending === 0) {
        this.releaseSyncs();
      }
    }
  };

  private writeSnapshot = (rows: Row[], stamp: Stamp) => {
    const { db, store, name } = this.collection;
    db.batch(() => {
      const keyField = this.collection.config.key;
      const before = new Map(rows.map((row) => [row[keyField] as RowKey, store.getServerRow(row[keyField] as RowKey)]));
      const keys = this.collection.writeServerRows(rows, true, stamp);
      // A write that changes a row replaces it, so a row that is the same object was left as it was
      const changed = keys.filter((key) => store.getServerRow(key) !== before.get(key));
      const created = changed.filter((key) => !before.get(key));
      this.orderIndex.clear();
      keys.forEach((key, index) => {
        this.owned.add(key);
        this.excluded.delete(key);
        this.orderIndex.set(key, index);
      });
      created.forEach((key) => this.collection.noteInsert(key));
      const released = this.plan.sent.length === 0 ? this.removeMissing(keys, stamp) : this.release(keys, stamp.seq);
      // Only a row the snapshot changed or took away confirms a write that waits for the server's event
      new Set([...changed, ...released]).forEach((key) => db.notifySyncWrite(name, key));
      if (created.length > 0) {
        db.notifySyncInsert(name);
      }
      this.completeSnapshot();
      this.collection.markSubsetChanged(this);
    });
  };

  /**
   * Removes the rows a snapshot of the whole collection left out. The server sent every row, so a row it left out is
   * gone, whoever else holds it, and an older response cannot bring it back. A row written after the snapshot arrived
   * stays.
   */
  private removeMissing = (returned: RowKey[], stamp: Stamp): RowKey[] => {
    const returnedKeys = new Set(returned);
    const { store } = this.collection;
    const missing = store.getServerKeys().filter((key) => !returnedKeys.has(key));
    return missing.filter((key) => {
      const removed = store.remove(key, stamp);
      if (removed) {
        this.owned.delete(key);
      }
      return removed;
    });
  };

  private buildRequest = (cursor: { value: unknown } | undefined) => {
    const loader = this.listLoader;
    const { notation } = this.collection.db;
    // The planner only sends conditions and orders that have a mapping
    const patches: AnyRequestPatch[] = this.plan.sent.map((node) =>
      getWhereMapping(loader, node, notation)!(node.value),
    );
    if (this.plan.sendOrder) {
      this.definition.orderBy.forEach(({ field, direction }) => {
        patches.push(getOrderMapping(loader, field, notation)!(direction));
      });
    }
    if (this.plan.sendLimit) {
      patches.push(loader.limit!(this.definition.limit!));
    }
    if (cursor && loader.page) {
      patches.push(loader.page(cursor.value));
    }
    // Only a subset with a request loads pages: one that loads from a snapshot sync waits for its snapshots
    return applyRequestPatches(loader.request!.setCache(false), patches);
  };

  /**
   * Loads from the first page, or the page after the last loaded one. A paginated subset is a prefix of its result, so
   * loading from the first page reloads every page loaded so far, in order, and then releases the rows none of them
   * returned. The rows stay until the last page is back, so the list does not jump while it reloads.
   */
  private loadPages = async (fromStart: boolean, waitForWrites = true) => {
    const { db } = this.collection;
    const { generation } = db;
    this.beginLoad();
    const timeout = this.startNetworkTimeout();
    const returned: RowKey[] = fromStart ? [] : [...this.orderIndex.keys()];
    let loadSeq = 0;
    let result: Awaited<ReturnType<typeof this.fetchPages>>;
    try {
      await db.ready;
      if (waitForWrites) {
        await this.collection.mutationsSettled();
      }
      // Rows written after this point are newer than what the load can return, so a reload never releases them
      loadSeq = db.tick();
      result = await this.fetchPages({
        cursor: fromStart ? undefined : { value: this.cursor },
        remaining: fromStart ? Math.max(1, this.pages) : 1,
        returned,
        timeout,
        generation,
      });
    } catch (error) {
      // A mapping that throws, such as `rows` on an unexpected response, fails the load instead of leaving it pending
      clearTimeout(timeout);
      result = { success: false, error };
      db.emitError({ type: "load", error, collection: this.collection.name });
    }
    // After `clear`, the response belongs to the previous user
    if (db.generation !== generation) {
      db.batch(() => {
        this.endLoad();
        this.collection.markSubsetChanged(this);
      });
      return;
    }
    if (!result.success) {
      // Read before the callback: TypeScript before 5.4 drops the narrowing of a `let` inside closures
      const { error } = result;
      db.batch(() => {
        this.error = error;
        this.endLoad();
        this.collection.markSubsetChanged(this);
      });
      return;
    }
    const { cursor, loaded } = result;
    db.batch(() => {
      if (fromStart) {
        this.release(returned, loadSeq);
      }
      this.orderIndex.clear();
      returned.forEach((key, index) => this.orderIndex.set(key, index));
      this.cursor = cursor;
      this.hasMore = cursor !== undefined && cursor !== null;
      this.pages = (fromStart ? 0 : this.pages) + loaded;
      this.hasLoaded = true;
      this.loadedAt = Date.now();
      this.invalidated = false;
      this.error = null;
      this.endLoad();
      this.collection.markSubsetChanged(this);
    });
  };

  /** Loads pages one after another, each with the cursor the previous one returned, until `remaining` are loaded */
  private fetchPages = async (options: {
    cursor: { value: unknown } | undefined;
    remaining: number;
    returned: RowKey[];
    timeout: ReturnType<typeof setTimeout> | undefined;
    generation: number;
  }): Promise<{ success: true; cursor: unknown; loaded: number } | { success: false; error: unknown }> => {
    const result = await this.fetchPage(options.cursor, options.returned, options.generation);
    clearTimeout(options.timeout);
    if (!result.success) {
      return result;
    }
    const more = result.next !== undefined && result.next !== null;
    if (!more || options.remaining <= 1) {
      return { success: true, cursor: result.next, loaded: 1 };
    }
    const rest = await this.fetchPages({
      ...options,
      cursor: { value: result.next },
      remaining: options.remaining - 1,
    });
    return rest.success ? { ...rest, loaded: rest.loaded + 1 } : rest;
  };

  /** Sends one page's request and writes its rows, adding their keys to `returned` in order */
  private fetchPage = async (
    cursor: { value: unknown } | undefined,
    returned: RowKey[],
    generation: number,
  ): Promise<{ success: true; next: unknown } | { success: false; error: unknown }> => {
    const { db } = this.collection;
    const seq = db.tick();
    const wall = Date.now();
    db.trackRequest(seq);
    try {
      const response = await this.buildRequest(cursor).send();
      if (!response.success) {
        return { success: false, error: response.error ?? response };
      }
      const items = this.collection.readItems(this.listLoader, response.data, this.getEqValues());
      const next = this.listLoader.cursor?.(response.data);
      const rows = await this.collection.prepareServerRows(items);
      if (db.generation !== generation) {
        return { success: false, error: new Error("Cleared") };
      }
      db.batch(() => {
        const keys = this.collection.writeServerRows(rows, true, { kind: "sent", seq, wall });
        keys.forEach((key) => {
          this.owned.add(key);
          this.excluded.delete(key);
          if (!this.orderIndex.has(key)) {
            this.orderIndex.set(key, this.orderIndex.size);
          }
        });
        returned.push(...keys);
        this.collection.markSubsetChanged(this);
      });
      return { success: true, next };
    } finally {
      db.settleRequest(seq);
    }
  };

  /**
   * Releases rows a complete reload no longer returned: rows it owned, rows inserts had added to its pages, and rows
   * nothing else holds that match what it sent, such as a confirmed insert someone else deleted since. The server
   * answered for its conditions, so such a row is not in them.
   */
  private release = (returned: RowKey[], loadSeq: number): RowKey[] => {
    const returnedKeys = new Set(returned);
    const released: RowKey[] = [];
    const { store } = this.collection;
    // A row written after the load was sent, by a write, an event or another response, is newer than the load knows
    const isNewer = (key: RowKey) => store.getLastSeq(key) > loadSeq;
    this.inserted.forEach((key) => {
      this.inserted.delete(key);
      if (!returnedKeys.has(key)) {
        this.owned.add(key);
      }
    });
    if (!this.ownsOnly) {
      // Rows another subset or a pending write holds still show, as every matching row the db holds does
      this.collection.store.getServerKeys().forEach((key) => {
        const row = this.collection.store.getServerRow(key)!;
        const unheld = !this.collection.isHeldByOthers(key, this);
        if (!returnedKeys.has(key) && !isNewer(key) && this.matchesSent(row) && unheld) {
          this.collection.store.drop(key);
          released.push(key);
        }
      });
    }
    this.owned.forEach((key) => {
      if (returnedKeys.has(key) || isNewer(key)) {
        return;
      }
      this.owned.delete(key);
      released.push(key);
      if (this.collection.isHeldByOthers(key, this)) {
        this.excluded.add(key);
      } else {
        this.collection.store.drop(key);
      }
    });
    return released;
  };
}
