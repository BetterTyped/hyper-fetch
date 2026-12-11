import { isEqual } from "utils";

/**
 * The hooks of one request get the same cache event, and mostly they hold the same previous values. The built-in
 * comparison depends on the two values only, so in one event it runs once for a pair and the hooks share its answer.
 * The dates of the event are created once for the same reason. A selector or a custom comparison of a hook still
 * gives the hook its own values and calls. The memo is dropped once the listeners of the event have run.
 */
export type CacheEventMemo = {
  event: object;
  /** Compared pairs as [previous, next, result] - an event brings a few of them, so a list is faster than a map */
  comparisons: unknown[];
  /** Created dates as [timestamp, date] */
  dates: unknown[];
};
let cacheEventMemo: CacheEventMemo | null = null;
/** Hooks with their own previous values are not shared - past this many of them they compare on their own */
const maxMemoEntries = 8;

export const getCacheEventMemo = (event: object): CacheEventMemo => {
  if (cacheEventMemo?.event === event) {
    return cacheEventMemo;
  }
  const memo: CacheEventMemo = { event, comparisons: [], dates: [] };
  cacheEventMemo = memo;
  queueMicrotask(() => {
    if (cacheEventMemo === memo) {
      cacheEventMemo = null;
    }
  });
  return memo;
};

export const isEqualInEvent = (memo: CacheEventMemo, previous: unknown, next: unknown) => {
  const { comparisons } = memo;
  for (let index = 0; index < comparisons.length; index += 3) {
    if (comparisons[index] === previous && comparisons[index + 1] === next) {
      return comparisons[index + 2] as boolean;
    }
  }
  const result = isEqual(previous, next);
  if (comparisons.length < maxMemoEntries * 3) {
    comparisons.push(previous, next, result);
  }
  return result;
};

export const getDateInEvent = (memo: CacheEventMemo, timestamp: number) => {
  const { dates } = memo;
  for (let index = 0; index < dates.length; index += 2) {
    if (dates[index] === timestamp) {
      return dates[index + 1] as Date;
    }
  }
  const date = new Date(timestamp);
  if (dates.length < maxMemoEntries * 2) {
    dates.push(timestamp, date);
  }
  return date;
};

/** Fields of the state a cache event brings, in the order they are compared */
export const cacheStateKeys = [
  "data",
  "error",
  "status",
  "success",
  "extra",
  "retries",
  "responseTimestamp",
  "requestTimestamp",
  "loading",
] as const;
