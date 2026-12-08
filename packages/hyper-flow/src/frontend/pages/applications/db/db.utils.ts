import { format } from "date-fns";

import type { FilterOption } from "@/components/module/module";
import type { StatusLook, Tone } from "@/components/module/status";
import type { ApplicationDbs, DbInspection, InspectedDb } from "@/store/applications/db.store";

export type DbView = "collections" | "queries" | "outbox";

export type DbCollection = DbInspection["collections"][number];
export type DbSubset = DbCollection["subsets"][number];
export type DbQuery = DbInspection["queries"][number];
export type DbWrite = DbInspection["outbox"][number];

export type CollectionsFilter = "all" | "live" | "pending" | "loading" | "errors";
export type QueriesFilter = "all" | "local" | "loader" | "errors";
export type WritesFilter = "all" | "waiting" | "sent";

export const emptyDbs: ApplicationDbs = { dbs: {}, selectedDbId: null, selectedCollection: null };

export const formatClock = (timestamp: number) => format(new Date(timestamp), "HH:mm:ss.SSS");

export const formatDate = (timestamp: number) => format(new Date(timestamp), "yyyy-MM-dd HH:mm:ss.SSS");

export const formatCount = (count: number) => count.toLocaleString("en-US");

export const pluralize = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/* -------------------------------------------------------------------------------------------------
 * Conditions
 * -----------------------------------------------------------------------------------------------*/

const operators: Record<string, string> = { eq: "=", gt: ">", gte: "≥", lt: "<", lte: "≤", inArray: "in" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const formatValue = (value: unknown): string => {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (value === undefined) {
    return "undefined";
  }
  return JSON.stringify(value) ?? String(value);
};

/**
 * A condition of a query as it reads in code, e.g. `teamId = 1` or `likes > 5 or pinned = true`. Nodes the inspector
 * does not know are shown as JSON.
 */
export const describeCondition = (node: unknown, nested = false): string => {
  if (!isRecord(node) || typeof node.op !== "string") {
    return formatValue(node);
  }
  const { op } = node;
  if ((op === "and" || op === "or") && Array.isArray(node.items)) {
    const text = node.items.map((item) => describeCondition(item, true)).join(` ${op} `);
    return nested && node.items.length > 1 ? `(${text})` : text;
  }
  if (op === "not") {
    return `not ${describeCondition(node.item, true)}`;
  }
  if (op === "server" && typeof node.field === "string") {
    return `${String(node.name)}(${node.field}, ${formatValue(node.value)})`;
  }
  if (operators[op] && typeof node.field === "string") {
    return `${node.field} ${operators[op]} ${formatValue(node.value)}`;
  }
  return formatValue(node);
};

export const describeConditions = (nodes: unknown[]) =>
  nodes.map((node) => describeCondition(node, true)).join(" and ");

/** The definition a live query was built from. Its key is the definition as stable JSON. */
export type QueryDefinition = {
  where?: unknown;
  orderBy?: { field: string; direction: string }[];
  limit?: number;
  one?: { key: string | number };
  local?: boolean;
  joins?: { name: string; collection: string }[];
};

export const parseQueryKey = (key: string): QueryDefinition | null => {
  try {
    const parsed: unknown = JSON.parse(key);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** The filter of a query: its `where` when the key holds the definition, else what its plan sends and checks */
export const describeWhere = (query: DbQuery) => {
  const definition = parseQueryKey(query.key);
  if (definition?.one) {
    return `key = ${formatValue(definition.one.key)}`;
  }
  if (definition?.where) {
    return describeCondition(definition.where);
  }
  return describeConditions([...query.plan.sent, ...query.plan.local]);
};

export const describeOrder = (definition: QueryDefinition | null) => {
  const order = definition?.orderBy ?? [];
  return order.length > 0 ? order.map((item) => `${item.field} ${item.direction}`).join(", ") : null;
};

/* -------------------------------------------------------------------------------------------------
 * Looks
 * -----------------------------------------------------------------------------------------------*/

export const queryStatusLooks: Record<DbQuery["status"], StatusLook> = {
  loading: { tone: "info", kind: "spin", label: "Loading" },
  ready: { tone: "ok", label: "Ready" },
  error: { tone: "err", label: "Error" },
};

export const getWriteLook = (write: DbWrite): StatusLook =>
  write.sent ? { tone: "ok", label: "Sent" } : { tone: "warn", label: "Waiting" };

export const opTones: Record<string, Tone> = { insert: "ok", update: "info", delete: "err" };

export const subsetHasError = (subset: DbSubset) => subset.error !== null && subset.error !== undefined;

export const getCollectionLook = (collection: DbCollection): StatusLook => {
  if (collection.subsets.some(subsetHasError)) {
    return { tone: "err", label: "Failed to load" };
  }
  if (collection.subsets.some((subset) => subset.loading)) {
    return { tone: "info", kind: "spin", label: "Loading" };
  }
  if (collection.layers.length > 0) {
    return { tone: "warn", label: "Pending writes" };
  }
  if (collection.subsets.some((subset) => subset.live)) {
    return { tone: "ok", kind: "live", label: "Live" };
  }
  return collection.subsets.length > 0
    ? { tone: "ok", label: "Loaded" }
    : { tone: "muted", kind: "hollow", label: "Empty" };
};

export const getDbLook = (db: InspectedDb): StatusLook => {
  const { collections, queries, outbox } = db.inspection;
  if (
    queries.some((query) => query.status === "error") ||
    collections.some((item) => item.subsets.some(subsetHasError))
  ) {
    return { tone: "err", label: "Has errors" };
  }
  if (queries.some((query) => query.status === "loading")) {
    return { tone: "info", kind: "spin", label: "Loading" };
  }
  if (outbox.length > 0) {
    return { tone: "warn", label: `${pluralize(outbox.length, "write")} waiting` };
  }
  return { tone: "ok", label: "Ready" };
};

/** The states of a subset, each with its tone */
export const getSubsetStates = (subset: DbSubset): { label: string; tone: Tone }[] =>
  [
    subset.loading && { label: "loading", tone: "info" as const },
    subset.live && { label: "live", tone: "cyan" as const },
    subset.fresh ? { label: "fresh", tone: "ok" as const } : { label: "stale", tone: "warn" as const },
    subsetHasError(subset) && { label: "error", tone: "err" as const },
  ].filter((state) => !!state);

/* -------------------------------------------------------------------------------------------------
 * Filters
 * -----------------------------------------------------------------------------------------------*/

export const collectionFilters: FilterOption<CollectionsFilter>[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live", tone: "cyan" },
  { value: "pending", label: "Pending writes", tone: "warn" },
  { value: "loading", label: "Loading", tone: "info" },
  { value: "errors", label: "Errors", tone: "err" },
];

const collectionMatchers: Record<CollectionsFilter, (collection: DbCollection) => boolean> = {
  all: () => true,
  live: (collection) => collection.subsets.some((subset) => subset.live),
  pending: (collection) => collection.layers.length > 0,
  loading: (collection) => collection.subsets.some((subset) => subset.loading),
  errors: (collection) => collection.subsets.some(subsetHasError),
};

export const matchesCollectionFilter = (collection: DbCollection, filter: CollectionsFilter) =>
  collectionMatchers[filter](collection);

export const queryFilters: FilterOption<QueriesFilter>[] = [
  { value: "all", label: "All" },
  { value: "local", label: "Local", tone: "ok" },
  { value: "loader", label: "Loader", tone: "info" },
  { value: "errors", label: "Errors", tone: "err" },
];

const queryMatchers: Record<QueriesFilter, (query: DbQuery) => boolean> = {
  all: () => true,
  local: (query) => query.plan.answeredLocally,
  loader: (query) => !query.plan.answeredLocally,
  errors: (query) => query.status === "error",
};

export const matchesQueryFilter = (query: DbQuery, filter: QueriesFilter) => queryMatchers[filter](query);

export const writeFilters: FilterOption<WritesFilter>[] = [
  { value: "all", label: "All" },
  { value: "waiting", label: "Waiting", tone: "warn" },
  { value: "sent", label: "Sent", tone: "ok" },
];

export const matchesWriteFilter = (write: DbWrite, filter: WritesFilter) => {
  if (filter === "waiting") {
    return !write.sent;
  }
  if (filter === "sent") {
    return write.sent;
  }
  return true;
};

/** Counts of each collection, in the order the db declares its collections */
export const countByCollection = <T extends { collection: string }>(items: T[], collections: DbCollection[]) => {
  return collections
    .map((collection) => [collection.name, items.filter((item) => item.collection === collection.name).length] as const)
    .filter(([, count]) => count > 0);
};
