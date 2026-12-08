import { stringifyValue } from "@hyper-fetch/core";
import { useSyncExternalStore } from "react";

import type { DataListSort } from "@/components/module/data-list";
import type { FilterOption } from "@/components/module/module";
import type { StatusLook } from "@/components/module/status";
import type { DevtoolsCacheEvent } from "@/context/applications/types";

type CacheData = DevtoolsCacheEvent["cacheData"];

/** One row of the cache list: the entry and what Hyper Flow knows about it from other stores */
export type CacheRow = {
  cacheKey: string;
  data: CacheData;
  /** Components of the app reading the key */
  observers: number;
  /** Bytes of the data (or the error) held by the entry */
  size: number;
  /** The endpoint whose response wrote the entry, unknown for entries set by hand or hydrated */
  endpoint: { method: string; endpoint: string } | null;
  /** The last request for the key returned its mock */
  mocked: boolean;
};

/** What the navigator narrows the list to */
export type CacheScope =
  | { kind: "all" }
  | { kind: "unobserved" }
  | { kind: "hydrated" }
  | { kind: "endpoint"; value: string };

export enum CacheState {
  FRESH = "Fresh",
  STALE = "Stale",
  ERROR = "Error",
  MOCKED = "Mocked",
}

export const cacheStateLook: Record<CacheState, StatusLook> = {
  [CacheState.FRESH]: { tone: "ok", label: CacheState.FRESH },
  [CacheState.STALE]: { tone: "warn", label: CacheState.STALE },
  [CacheState.ERROR]: { tone: "err", label: CacheState.ERROR },
  [CacheState.MOCKED]: { tone: "violet", label: CacheState.MOCKED },
};

export const stateFilters: FilterOption<CacheState | null>[] = [
  { value: null, label: "All" },
  { value: CacheState.FRESH, label: "Fresh", tone: "ok" },
  { value: CacheState.STALE, label: "Stale", tone: "warn" },
  { value: CacheState.ERROR, label: "Errors", tone: "err" },
  { value: CacheState.MOCKED, label: "Mocked", tone: "violet" },
];

/* -------------------------------------------------------------------------------------------------
 * Time
 * -----------------------------------------------------------------------------------------------*/

// One shared clock for every part of the page that shows time left, instead of an interval per row
let tick = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const tickListeners = new Set<() => void>();

const subscribeTick = (listener: () => void) => {
  tickListeners.add(listener);
  if (!timer) {
    timer = setInterval(() => {
      tick += 1;
      tickListeners.forEach((notify) => notify());
    }, 1000);
  }
  return () => {
    tickListeners.delete(listener);
    if (tickListeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
};

/** Re-renders the component every second, so it can read `Date.now()` for countdowns */
export const useTick = () => useSyncExternalStore(subscribeTick, () => tick);

/** Times arrive as JSON, where `Infinity` becomes `null` */
const toDuration = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Infinity);

/** Where the entry is in its life: fresh until `staleAt`, then stale until the app removes it at `removeAt` */
export const getLifetime = (data: CacheData, now: number) => {
  const updatedAt = data.responseTimestamp;
  const staleTime = toDuration(data.staleTime);
  const cacheTime = toDuration(data.cacheTime);
  const staleAt = updatedAt + staleTime;
  const removeAt = updatedAt + cacheTime;
  return {
    updatedAt,
    age: Math.max(0, now - updatedAt),
    staleTime,
    cacheTime,
    staleAt,
    removeAt,
    isStale: now >= staleAt,
  };
};

export const getCacheState = (row: Pick<CacheRow, "data" | "mocked">, now: number): CacheState => {
  if (row.data.success === false) {
    return CacheState.ERROR;
  }
  if (row.mocked) {
    return CacheState.MOCKED;
  }
  return getLifetime(row.data, now).isStale ? CacheState.STALE : CacheState.FRESH;
};

/** A span of time in its two biggest units, e.g. `4m 30s` */
export const formatSpan = (ms: number, round: (value: number) => number = Math.floor) => {
  if (!Number.isFinite(ms)) {
    return "never";
  }
  const seconds = Math.max(0, round(ms / 1000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
};

/* -------------------------------------------------------------------------------------------------
 * Rows
 * -----------------------------------------------------------------------------------------------*/

const sizes = new WeakMap<CacheData, number>();

/** Bytes of what the entry holds. Entries are immutable, so each one is measured once. */
export const getEntrySize = (data: CacheData) => {
  const known = sizes.get(data);
  if (known !== undefined) {
    return known;
  }
  const value = data.data ?? data.error;
  let size = 0;
  if (value !== null && value !== undefined) {
    size = new Blob([typeof value === "string" ? value : stringifyValue(value)]).size;
  }
  sizes.set(data, size);
  return size;
};

export const getEndpointLabel = (endpoint: CacheRow["endpoint"]) =>
  endpoint ? `${endpoint.method} ${endpoint.endpoint}` : null;

export const matchesScope = (row: CacheRow, scope: CacheScope) => {
  if (scope.kind === "unobserved") {
    return row.observers === 0;
  }
  if (scope.kind === "hydrated") {
    return !!row.data.hydrated;
  }
  if (scope.kind === "endpoint") {
    return getEndpointLabel(row.endpoint) === scope.value;
  }
  return true;
};

export const matchesState = (row: CacheRow, filter: CacheState | null, now: number) => {
  return !filter || getCacheState(row, now) === filter;
};

/** Endpoints with the number of entries each one wrote, most entries first */
export const countEndpoints = (rows: CacheRow[]) => {
  const counts = new Map<string, { method: string; endpoint: string; count: number }>();
  rows.forEach((row) => {
    const label = getEndpointLabel(row.endpoint);
    if (!row.endpoint || !label) {
      return;
    }
    const current = counts.get(label);
    counts.set(label, { ...row.endpoint, count: (current?.count ?? 0) + 1 });
  });
  return [...counts.entries()].toSorted((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
};

const sortValues: Record<string, (row: CacheRow) => string | number> = {
  key: (row) => row.cacheKey,
  observers: (row) => row.observers,
  size: (row) => row.size,
  lifetime: (row) => getLifetime(row.data, 0).staleAt,
  updated: (row) => row.data.responseTimestamp,
};

export const sortRows = (rows: CacheRow[], sort: DataListSort) => {
  const getValue = sort && sortValues[sort.column];
  if (!sort || !getValue) {
    return rows;
  }
  const direction = sort.order === "asc" ? 1 : -1;
  return rows.toSorted((a, b) => {
    const valueA = getValue(a);
    const valueB = getValue(b);
    if (valueA === valueB) {
      return 0;
    }
    return valueA > valueB ? direction : -direction;
  });
};

/* -------------------------------------------------------------------------------------------------
 * Data editing
 * -----------------------------------------------------------------------------------------------*/

/** The entry split in what the response holds and how the cache keeps it, each edited on its own */
export const splitEntry = (data: CacheData) => {
  const {
    data: value,
    error,
    extra,
    responseTimestamp,
    requestTimestamp,
    success,
    status,
    retries,
    isCanceled,
    isOffline,
    ...settings
  } = data;
  return {
    response: {
      data: value,
      error,
      extra,
      status,
      responseTimestamp,
      requestTimestamp,
      success,
      retries,
      isCanceled,
      isOffline,
    },
    settings,
  };
};
