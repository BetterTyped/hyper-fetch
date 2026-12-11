import type { RowKey } from "../collection/collection.types";
import type { CollectionRuntime } from "../db/collection.runtime";
import { evaluate } from "../operators/operators.utils";
import type { Row } from "../store/store.types";
import type { BaseSubset, SubsetObserver } from "../subset/base-subset";
import type { KeySubset } from "../subset/key-subset";
import type { ListSubset } from "../subset/list-subset";
import type { ListPlan, QueryPlan } from "./planner";
import { SOURCE_DEFINITION, canWindow, getSnapshotPlan, planQuery } from "./planner";
import type { QueryDefinition, QueryExplanation, QueryState } from "./query.types";
import type { SortedIndex } from "./sorted-index";
import { upperBound } from "./sorted-index";

const isSameState = (left: QueryState<unknown>, right: QueryState<unknown>) => {
  return (
    left.data === right.data &&
    left.status === right.status &&
    left.error === right.error &&
    left.stale === right.stale &&
    left.isFetching === right.isFetching &&
    left.hasNextPage === right.hasNextPage
  );
};

type JoinDefinition = NonNullable<QueryDefinition["joins"]>[number];

const EMPTY_ROWS: Row[] = [];
const NO_JOINS: readonly unknown[] = [];

/** Joined values are the same row, or arrays of the same rows */
const sameJoined = (left: unknown, right: unknown) => {
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
  return left === right;
};

const sameItems = (left: unknown, right: unknown[]) => {
  return (
    Array.isArray(left) && left.length === right.length && left.every((item, index) => Object.is(item, right[index]))
  );
};

/**
 * The running form of a query: it attaches to the loaded subset that serves it, keeps its result current as rows
 * change and tells its subscribers. Queries with the same definition share one live query.
 */
export class LiveQuery implements SubsetObserver {
  readonly plan: QueryPlan;
  private listeners = new Set<() => void>();
  /**
   * The list subsets the query reads, one for each of `getPartPlans`: the subset that loads a list, one subset per
   * value of a query split by `inArray`, or the snapshot sync's subset that loads the row of a `findOne`
   */
  private sources: ListSubset[] = [];
  private keySubset: KeySubset | undefined;
  /** The subsets a query that nothing subscribes to reads, see `getSources` */
  private peeked: ListSubset[] = [];
  /**
   * The member keys in the query's order. A windowed query, one that shows the first `limit` rows of an order without
   * joins or pages, holds just those, and takes the next ones from its collection's index when a row leaves.
   */
  private sorted: RowKey[] = [];
  /** The index of a windowed query's order, while it is subscribed */
  private index: SortedIndex | undefined;
  /** Whether `sorted` holds every member, or only the first `limit` of them */
  private complete = true;
  /**
   * The selected values of the first rows of `sorted`, in the same order: the first `limit` of them, or all. A change
   * patches the rows it moves, so it costs those rows rather than the whole result. `null` until the result is built
   * from `sorted` again, and always for a query with inner joins, which leave rows out before the limit.
   */
  private items: unknown[] | null = null;
  /** Whether `items` changed since the result was last read from it */
  private itemsChanged = false;
  private members = new Set<RowKey>();
  private selections = new Map<RowKey, { row: Row; joined: readonly unknown[]; value: unknown }>();
  /**
   * The subsets that load the joined rows: key subsets by `collection:key`, and for collections without a key loader
   * the subsets of their snapshot sync, by subset id
   */
  private joinSubsets = new Map<string, BaseSubset>();
  /** Live queries that load the rows of one-to-many joins, by join name */
  private joinQueries = new Map<string, { key: string; unsubscribe: () => void }>();
  /** The rows of each one-to-many join by the value of its `on` field, built when first read */
  private childIndex = new Map<string, Map<unknown, Row[]>>();
  private state: QueryState<unknown> = {
    data: undefined,
    status: "loading",
    error: null,
    stale: false,
    isFetching: false,
    hasNextPage: false,
  };

  constructor(
    readonly collection: CollectionRuntime,
    readonly definition: QueryDefinition,
    readonly key: string,
  ) {
    this.plan = planQuery({
      collectionName: collection.name,
      config: collection.config,
      definition,
      notation: collection.db.notation,
    });
    this.state = this.computeState();
  }

  /** The current state. A query nobody subscribes to is computed from the rows the db holds right now. */
  getState = () => {
    if (!this.isActive()) {
      this.rebuild();
    }
    return this.state;
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.attach();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.detach();
      }
    };
  };

  /** Whether anything subscribes to the query */
  isActive = () => this.listeners.size > 0;

  /** How many listeners subscribe to the query */
  get subscriberCount() {
    return this.listeners.size;
  }

  refetch = async (): Promise<void> => {
    await Promise.all(this.getSubsets().map((subset) => subset.load()));
  };

  /** How the query's loader pages: by cursor, by a growing `limit`, or not at all */
  getPaging = (): "cursor" | "limit" | "none" => {
    if (this.plan.kind !== "list") {
      return "none";
    }
    const loader = this.collection.config.loaders[this.plan.loaderIndex];
    if (loader.cursor) {
      return "cursor";
    }
    return loader.limit ? "limit" : "none";
  };

  fetchNextPage = (): Promise<void> => {
    // Only a list served by one paginated loader has pages
    const source = this.plan.kind === "list" ? this.sources.at(0) : undefined;
    return source?.loadNext() ?? Promise.resolve();
  };

  /** Refetches the query's subsets that are stale, after focus or reconnect */
  revalidate = () => {
    this.getSubsets().forEach((subset) => subset.revalidate());
  };

  explain = (): QueryExplanation => {
    const { plan } = this;
    const subscriptions = new Set(this.getSubsets().flatMap((subset) => subset.subscriptions));
    const syncs = [...subscriptions].map((subscription) => ({
      type: subscription.sync.type,
      topic: subscription.listener.topic,
    }));
    if (plan.kind === "error") {
      return { kind: "error", sent: [], local: [], answeredLocally: false, syncs, error: plan.error };
    }
    if (plan.kind === "local") {
      return {
        kind: "local",
        sent: [],
        local: this.definition.where ? [this.definition.where] : [],
        answeredLocally: true,
        syncs,
      };
    }
    if (plan.kind === "one") {
      return {
        kind: "one",
        loader: plan.loaderIndex ?? plan.source?.loaderIndex,
        sent: plan.source?.sent ?? [],
        local: [],
        answeredLocally: plan.loaderIndex === undefined && !plan.source,
        syncs,
      };
    }
    if (plan.kind === "union") {
      const parts = plan.parts.map((part, index) => ({
        sent: part.sent,
        answeredLocally: this.isAnsweredLocally(part, index),
      }));
      const answeredLocally = parts.every((part) => part.answeredLocally);
      return { kind: "list", loader: plan.loaderIndex, sent: [], local: plan.local, answeredLocally, syncs, parts };
    }
    const answeredLocally = this.isAnsweredLocally(plan, 0);
    return { kind: "list", loader: plan.loaderIndex, sent: plan.sent, local: plan.local, answeredLocally, syncs };
  };

  /** Whether a fresh subset that contains a part's rows answers it, rather than the part's own subset */
  private isAnsweredLocally = (part: ListPlan, index: number) => {
    const subset = this.isActive() ? this.sources[index] : this.collection.findContainingSubset(part);
    return Boolean(subset && subset.id !== part.subsetId);
  };

  /** The list plans the query reads, each served by one subset */
  private getPartPlans = (): ListPlan[] => {
    const { plan } = this;
    if (plan.kind === "list") {
      return [plan];
    }
    if (plan.kind === "union") {
      return plan.parts;
    }
    return plan.kind === "one" && plan.source ? [plan.source] : [];
  };

  /** The subsets the query attached to */
  private getSubsets = (): BaseSubset[] => (this.keySubset ? [this.keySubset] : this.sources);

  /**
   * Rows changed: update membership and order of just those rows.
   * @param joinedChanged rows of a collection the query joins changed in the same flush, so the result is built
   * whole, with the new joined rows, and listeners are told once
   */
  onRowsChanged = (keys: Iterable<RowKey>, joinedChanged = false) => {
    if (this.plan.kind === "error" || !this.isActive()) {
      return;
    }
    if (joinedChanged) {
      this.childIndex.clear();
      this.items = null;
    }
    // Most writes touch rows a query does not show, so those queries do no further work
    const touched = [...keys].filter((key) => this.members.has(key) || this.isMember(key));
    if (touched.length === 0) {
      if (joinedChanged) {
        this.emit();
      }
      return;
    }
    const compare = this.getComparator();
    const single = touched.length === 1;
    let removed: { index: number; value: unknown } | undefined;
    // Every touched row leaves first, so each one is then placed among rows whose values are settled. `items` stays
    // the first rows of `sorted` through both loops.
    touched.forEach((key) => {
      if (!this.members.has(key)) {
        return;
      }
      const index = this.sorted.indexOf(key);
      this.sorted.splice(index, 1);
      this.members.delete(key);
      if (this.items && index < this.items.length) {
        const value = this.items.splice(index, 1)[0];
        if (single) {
          removed = { index, value };
        } else {
          this.itemsChanged = true;
        }
      }
    });
    touched.forEach((key) => {
      // A row that sorts past a window that holds only some members is taken in by `refill`, when it comes next
      if (!this.isMember(key) || !this.fitsWindow(key)) {
        this.selections.delete(key);
        return;
      }
      const index = this.insertSorted(key, compare);
      const { items } = this;
      // A row placed past the rows `items` holds is taken in by `fillItems`, when it falls inside the window
      if (items && (index < items.length || (index === items.length && index < this.getWindowSize()))) {
        const value = this.select(key);
        items.splice(index, 0, value);
        // A row back in its place with the same selected value, such as after a change to a field the query does
        // not select, leaves the result as it was
        this.itemsChanged ||= !single || removed?.index !== index || !Object.is(removed.value, value);
        removed = undefined;
      }
    });
    this.itemsChanged ||= removed !== undefined;
    this.refill();
    this.fillItems();
    this.syncJoins();
    this.emit();
  };

  /** The subset's rows or status changed */
  onSubsetChange = () => {
    this.collection.db.markQueryDirty(this);
  };

  /** Recomputes the whole result */
  rebuild = () => {
    this.childIndex.clear();
    this.items = null;
    this.peeked = this.peekSources();
    // A list query without its subsets to read shows nothing yet
    const lists = this.plan.kind === "list" || this.plan.kind === "union";
    const readable = !lists || this.getSources().length === this.getPartPlans().length;
    if (this.plan.kind !== "error") {
      this.members = new Set();
      this.sorted = [];
      this.complete = true;
      if (readable && this.index) {
        this.walkIndex(0);
      } else if (readable) {
        this.members = new Set(this.collection.store.keys().filter((key) => this.isMember(key)));
        this.sorted = [...this.members].toSorted(this.getComparator());
      }
    }
    if (this.isActive()) {
      this.syncJoins();
    }
    this.emit();
  };

  private attach = () => {
    const { plan, collection } = this;
    if (plan.kind === "one") {
      if (plan.loaderIndex !== undefined) {
        this.keySubset = collection.getKeySubset(collection.resolveKey(plan.key), plan.loaderIndex);
        this.keySubset.attach(this);
        if (!collection.store.get(collection.resolveKey(plan.key)) || !this.keySubset.isFresh()) {
          this.keySubset.revalidate();
        }
      } else if (plan.source) {
        // No loader reads by key, so the row comes with the snapshot sync that loads it
        this.sources = [collection.getListSubset(plan.source, SOURCE_DEFINITION)];
        this.sources[0].attach(this);
        this.sources[0].revalidate();
      }
    } else if (plan.kind === "list" || plan.kind === "union") {
      const definition = plan.kind === "list" ? this.definition : SOURCE_DEFINITION;
      const attached = this.getPartPlans().map((part) => {
        const container = collection.findContainingSubset(part);
        const answeredLocally = Boolean(container && container.id !== part.subsetId);
        return { subset: answeredLocally ? container! : collection.getListSubset(part, definition), answeredLocally };
      });
      // Recorded first: attaching can start a sync, which notifies the query and reads its subsets
      this.sources = attached.map(({ subset }) => subset);
      attached.forEach(({ subset, answeredLocally }) => {
        subset.attach(this);
        if (!answeredLocally) {
          subset.revalidate();
        }
      });
    }
    if (canWindow(plan, this.definition)) {
      this.index = collection.acquireIndex(this.definition.orderBy);
    }
    this.rebuild();
  };

  private detach = () => {
    this.collection.db.releaseLater(this);
    this.sources.forEach((subset) => subset.detach(this));
    this.keySubset?.detach(this);
    this.joinSubsets.forEach((subset) => subset.detach(this));
    this.joinSubsets.clear();
    this.joinQueries.forEach((entry) => entry.unsubscribe());
    this.joinQueries.clear();
    if (this.index) {
      this.collection.releaseIndex(this.definition.orderBy);
      this.index = undefined;
    }
    this.sources = [];
    this.keySubset = undefined;
    this.members.clear();
    this.sorted = [];
    this.items = null;
    this.selections.clear();
  };

  private getComparator = () =>
    this.index?.compare ?? this.collection.createComparator(this.definition.orderBy, this.getSources());

  /** Whether a member belongs in `sorted`: always when it holds every member, otherwise when it sorts before the last */
  private fitsWindow = (key: RowKey) => {
    const last = this.sorted.at(-1);
    return this.complete || (last !== undefined && this.index!.compare(key, last) < 0);
  };

  /** Takes the members of the index from a position on, until the query holds `limit` of them */
  private walkIndex = (from: number) => {
    const { keys, complete } = this.index!.collect(from, this.definition.limit! - this.sorted.length, this.isMember);
    keys.forEach((key) => this.members.add(key));
    this.sorted.push(...keys);
    this.complete = complete;
  };

  /** Keeps a windowed query at `limit` members: lets go of the ones pushed past it and takes in the next ones */
  private refill = () => {
    if (!this.index) {
      return;
    }
    const limit = this.definition.limit!;
    if (this.sorted.length > limit) {
      this.sorted.splice(limit).forEach((key) => {
        this.members.delete(key);
        this.selections.delete(key);
      });
      this.complete = false;
    }
    if (!this.complete && this.sorted.length < limit) {
      this.walkIndex(this.index!.positionAfter(this.sorted.at(-1)));
    }
  };

  /** Places a member in `sorted` and returns where it went */
  private insertSorted = (key: RowKey, compare: (left: RowKey, right: RowKey) => number) => {
    const index = upperBound(this.sorted, key, compare);
    this.sorted.splice(index, 0, key);
    this.members.add(key);
    return index;
  };

  /** How many rows of `sorted` the result shows before inner joins: the first `limit`, or all, also when paginated */
  private getWindowSize = () => {
    const { plan, definition } = this;
    const paginated = plan.kind === "list" && plan.paginated;
    const { length } = this.sorted;
    return definition.limit !== undefined && !paginated ? Math.min(definition.limit, length) : length;
  };

  /** Takes in the rows that moved into the window, and lets go of the ones pushed out of it */
  private fillItems = () => {
    const { items } = this;
    if (!items) {
      return;
    }
    const size = this.getWindowSize();
    if (items.length > size) {
      items.length = size;
      this.itemsChanged = true;
    }
    while (items.length < size) {
      items.push(this.select(this.sorted[items.length]));
      this.itemsChanged = true;
    }
  };

  private isMember = (key: RowKey): boolean => {
    const { plan, collection, definition } = this;
    const row = collection.store.get(key);
    if (!row) {
      return false;
    }
    if (plan.kind === "one") {
      return key === collection.resolveKey(plan.key);
    }
    if (definition.where && !evaluate(definition.where, row, collection.config.compare)) {
      return false;
    }
    if (plan.kind === "local") {
      return true;
    }
    const sources = this.getSources();
    const plannedLoader =
      collection.config.loaders[(plan as Extract<QueryPlan, { kind: "list" | "union" }>).loaderIndex];
    const fixed = plannedLoader.fixed ?? {};
    if (!Object.keys(fixed).every((field) => evaluate({ op: "eq", field, value: fixed[field] }, row))) {
      return false;
    }
    return sources.some((source) => {
      // A query split by `inArray` reads each row from the subset of the row's value
      if (sources.length > 1 && !source.matchesSent(row)) {
        return false;
      }
      // Pages and server-only operators hold exactly what the backend returned, plus pending inserts inside the pages
      if (source.ownsOnly) {
        return source.holds(key) || source.holdsPendingInsert(key);
      }
      return !source.excluded.has(key);
    });
  };

  /** The joined value of a row: the row with that key, or every row whose `on` field holds the value */
  private resolveJoin = (join: JoinDefinition, row: Row) => {
    const value = row[join.field];
    if (!join.on) {
      return this.collection.db.collections.get(join.collection)!.store.get(value as RowKey);
    }
    return this.getChildren(join).get(value) ?? EMPTY_ROWS;
  };

  private getChildren = (join: JoinDefinition) => {
    const existing = this.childIndex.get(join.name);
    if (existing) {
      return existing;
    }
    const { store } = this.collection.db.collections.get(join.collection)!;
    const index = new Map<unknown, Row[]>();
    store.keys().forEach((childKey) => {
      const child = store.get(childKey)!;
      const value = child[join.on!];
      index.set(value, [...(index.get(value) ?? []), child]);
    });
    this.childIndex.set(join.name, index);
    return index;
  };

  private hasInnerJoins = () => (this.definition.joins ?? []).some((join) => join.type === "inner");

  /** Whether a row has every row its inner joins need */
  private passesInnerJoins = (key: RowKey) => {
    const row = this.collection.store.get(key)!;
    return (this.definition.joins ?? []).every((join) => {
      if (join.type !== "inner") {
        return true;
      }
      const joined = this.resolveJoin(join, row);
      return Array.isArray(joined) ? joined.length > 0 : joined !== undefined;
    });
  };

  private select = (key: RowKey) => {
    const row = this.collection.store.get(key)!;
    const joins = this.definition.joins ?? [];
    // Every selection of a query without joins shares one empty list, so a large result keeps no list per row
    const joined = joins.length > 0 ? joins.map((join) => this.resolveJoin(join, row)) : NO_JOINS;
    const cached = this.selections.get(key);
    const sameJoins = Boolean(cached?.joined.every((item, index) => sameJoined(item, joined[index])));
    if (cached && cached.row === row && sameJoins) {
      return cached.value;
    }
    const { select } = this.definition;
    // A change to a field the query does not select keeps the result, so components that read it do not render
    if (
      cached &&
      select &&
      sameJoins &&
      Object.values(select).every((field) => Object.is(cached.row[field], row[field]))
    ) {
      this.selections.set(key, { ...cached, row });
      return cached.value;
    }
    const selected = select
      ? Object.fromEntries(Object.entries(select).map(([output, field]) => [output, row[field]]))
      : row;
    const value =
      joins.length > 0
        ? { ...selected, ...Object.fromEntries(joins.map(({ name }, index) => [name, joined[index]])) }
        : selected;
    this.selections.set(key, { row, joined, value });
    return value;
  };

  /** Whether the query reads rows of a collection, its own or a joined one */
  dependsOn = (collection: CollectionRuntime) => {
    return (this.definition.joins ?? []).some((join) => join.collection === collection.name);
  };

  /**
   * Rows of a joined collection changed: results that point at them select again. The joined rows to load follow the
   * query's own rows, which did not change, so the joins stay as they are.
   */
  onJoinedRowsChanged = () => {
    this.childIndex.clear();
    this.items = null;
    this.emit();
  };

  /** Attaches the subsets that load the joined rows of the current result and releases the others */
  private syncJoins = () => {
    const needed = new Map<string, () => BaseSubset>();
    // Local queries never load, so they read the joined rows the db holds
    const joins = this.definition.local ? [] : (this.definition.joins ?? []);
    this.syncChildQueries(joins.filter((join) => join.on));
    joins
      .filter((join) => !join.on)
      .forEach(({ collection: name, field }) => {
        const collection = this.collection.db.collections.get(name)!;
        const loaderIndex = collection.config.loaders.findIndex((loader) => loader.kind !== "list");
        this.members.forEach((member) => {
          const key = this.collection.store.get(member)![field] as RowKey | null | undefined;
          if (key === null || key === undefined) {
            return;
          }
          if (loaderIndex !== -1) {
            needed.set(`${name}:${String(key)}`, () => collection.getKeySubset(key, loaderIndex));
            return;
          }
          // No loader reads by key, so the row comes with the snapshot sync that loads it. One that holds every row
          // has one subset for every key.
          const plan = getSnapshotPlan(name, collection.config, key);
          if (plan) {
            needed.set(plan.subsetId, () => collection.getListSubset(plan, SOURCE_DEFINITION));
          }
        });
      });
    this.joinSubsets.forEach((subset, id) => {
      if (!needed.has(id)) {
        subset.detach(this);
        this.joinSubsets.delete(id);
      }
    });
    needed.forEach((getSubset, id) => {
      if (this.joinSubsets.has(id)) {
        return;
      }
      const subset = getSubset();
      // Recorded first: attaching can start a sync, which notifies the query and runs this again
      this.joinSubsets.set(id, subset);
      subset.attach(this);
      subset.revalidate();
    });
  };

  /**
   * Loads the rows of one-to-many joins: one query of the joined collection for the values of the whole result, when
   * one of its list loaders can send `inArray` on the joined field or takes one value of it at a time, or when a
   * snapshot sync holds every row. Otherwise the join reads the rows the db holds.
   */
  private syncChildQueries = (joins: JoinDefinition[]) => {
    // A query's joins never change, so `detach` releases these queries
    joins.forEach((join) => {
      const values = [
        ...new Set(
          [...this.members]
            .map((member) => this.collection.store.get(member)![join.field])
            .filter((value) => value !== null && value !== undefined),
        ),
      ].toSorted();
      const definition: QueryDefinition = {
        collection: join.collection,
        where: { op: "inArray", field: join.on!, value: values },
        orderBy: [],
        local: false,
      };
      const query = this.collection.db.getLiveQuery(definition);
      const current = this.joinQueries.get(join.name);
      if (current?.key === query.key) {
        return;
      }
      current?.unsubscribe();
      this.joinQueries.delete(join.name);
      const joined = this.collection.db.collections.get(join.collection)!;
      // The rows load when a loader sends `inArray` on the field, takes one value of it at a time, or is a snapshot
      // sync that holds every row
      const loads =
        query.plan.kind === "union" ||
        (query.plan.kind === "list" &&
          (query.plan.sent.some((node) => node.op === "inArray" && node.field === join.on) ||
            Boolean(joined.config.loaders[query.plan.loaderIndex].sync)));
      if (values.length > 0 && loads) {
        this.joinQueries.set(join.name, { key: query.key, unsubscribe: query.subscribe(() => {}) });
      }
    });
  };

  private buildList = () => {
    if (this.items) {
      // Changes patched `items`, so only a result whose rows changed is a new array
      if (!this.itemsChanged && Array.isArray(this.state.data)) {
        return this.state.data;
      }
      this.itemsChanged = false;
      return [...this.items];
    }
    const { plan, definition } = this;
    const paginated = plan.kind === "list" && plan.paginated;
    const innerJoins = this.hasInnerJoins();
    const included = innerJoins ? this.sorted.filter(this.passesInnerJoins) : this.sorted;
    const keys = definition.limit !== undefined && !paginated ? included.slice(0, definition.limit) : included;
    const items = keys.map((key) => this.select(key));
    [...this.selections.keys()].forEach((key) => {
      if (!this.members.has(key)) {
        this.selections.delete(key);
      }
    });
    // An inner join can drop a row the window shows when a joined row changes, which only a full build sees
    this.items = innerJoins ? null : [...items];
    this.itemsChanged = false;
    return sameItems(this.state.data, items) ? this.state.data : items;
  };

  private computeState = (): QueryState<unknown> => {
    const { plan, collection } = this;
    const { db } = collection;
    const base = { error: null as unknown, stale: false, isFetching: false, hasNextPage: false };

    if (plan.kind === "error") {
      return { ...base, data: undefined, status: "error", error: plan.error };
    }
    const sources = this.getSources();
    const sourcesLoaded = sources.length > 0 && sources.every((source) => source.hasLoaded);
    // While persisted rows are restored, a query has nothing reliable to show, unless a server rendered it: hydrated
    // subsets are loaded, so the first render matches the server's
    if (!db.isReady && !sourcesLoaded && !(plan.kind === "one" && this.members.size > 0)) {
      return { ...base, data: undefined, status: "loading" };
    }
    if (plan.kind === "local") {
      return { ...base, data: this.buildList(), status: "ready" };
    }
    if (plan.kind === "one") {
      const subset = this.getKeySubset() ?? sources.at(0);
      const key = collection.resolveKey(plan.key);
      const row = this.members.has(key) && this.passesInnerJoins(key) ? this.select(key) : undefined;
      // A row that something loads is not known to be missing until that load is back. A local read knows at once.
      const loads = plan.loaderIndex !== undefined || Boolean(plan.source);
      let status: QueryState<unknown>["status"] = "loading";
      if (row || !loads || subset?.hasLoaded) {
        status = "ready";
      } else if (subset?.error) {
        status = "error";
      }
      return {
        data: row,
        status,
        // A load error first, then the error a sync ended with, next to the row it no longer keeps live
        error: subset?.error ?? subset?.syncError ?? null,
        stale: subset ? !subset.isFresh() : false,
        isFetching: subset?.isLoading ?? false,
        hasNextPage: false,
      };
    }
    // A subset is missing while nothing subscribes and the db holds no loaded subset to read
    if (sources.length < this.getPartPlans().length) {
      return { ...base, data: undefined, status: "loading" };
    }
    // A query split by `inArray` is ready once every value has loaded, so it never shows a part of its rows
    const failed = sources.find((source) => source.error);
    let status: QueryState<unknown>["status"] = "loading";
    if (sources.every((source) => source.hasLoaded)) {
      status = "ready";
    } else if (failed) {
      status = "error";
    }
    return {
      data: status === "ready" ? this.buildList() : undefined,
      status,
      // A load error first, then the error a sync ended with, next to the rows it no longer keeps live
      error: failed ? failed.error : (sources.find((source) => source.syncError)?.syncError ?? null),
      stale: sources.some((source) => !source.isFresh()),
      isFetching: sources.some((source) => source.isLoading),
      hasNextPage: plan.kind === "list" && plan.paginated && sources[0].hasMore,
    };
  };

  /**
   * The subsets that serve the query. Before anything subscribes, such as on a component's first render, they are the
   * loaded subsets that would serve it, read without attaching to them or loading them.
   */
  private getSources = () => (this.isActive() ? this.sources : this.peeked);

  /** The key subset of a `findOne`, also before anything subscribes, when an earlier query already loaded the key */
  private getKeySubset = () => {
    const { plan, collection } = this;
    if (this.keySubset || plan.kind !== "one" || plan.loaderIndex === undefined) {
      return this.keySubset;
    }
    return collection.keySubsets.get(collection.resolveKey(plan.key));
  };

  private peekSources = (): ListSubset[] => {
    const { collection, plan } = this;
    if (this.isActive()) {
      return [];
    }
    const parts = this.getPartPlans();
    const found = parts.flatMap((part) => {
      // The row of a `findOne` comes from the subset of its snapshot sync, and from no other
      const container = plan.kind === "one" ? undefined : collection.findContainingSubset(part);
      const subset = container ?? collection.listSubsets.get(part.subsetId);
      return subset ? [subset] : [];
    });
    // A query reads every one of its subsets or none, so it never shows a part of its rows
    return found.length === parts.length ? found : [];
  };

  private emit = () => {
    const next = this.computeState();
    if (isSameState(this.state, next)) {
      return;
    }
    this.state = next;
    this.listeners.forEach((listener) => {
      // A listener that throws, such as a broken component, is reported and never stops the others
      try {
        listener();
      } catch (error) {
        this.collection.db.emitError({ type: "subscriber", error, collection: this.collection.name });
      }
    });
  };
}
