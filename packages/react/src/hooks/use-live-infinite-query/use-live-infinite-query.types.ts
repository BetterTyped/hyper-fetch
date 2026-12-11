import type { ExtractQueryResult, InfiniteQueryOptions, InfiniteQueryState } from "@hyper-fetch/db";

import type { UseLiveQueryOptionsType } from "../use-live-query/use-live-query.types";

/**
 * The page size of the window, and `throwOnError`, which throws the error of a first load that failed to the nearest
 * error boundary. Set `throwOnError` for every infinite live query with `useLiveInfiniteQueryConfig` on the `Provider`.
 */
export type UseLiveInfiniteQueryOptionsType = InfiniteQueryOptions & UseLiveQueryOptionsType;

/** The options of `useLiveInfiniteQuery` that can be set for every hook: the page size belongs to one query */
export type UseLiveInfiniteQueryConfigType = Omit<UseLiveInfiniteQueryOptionsType, "pageSize">;

export type UseLiveInfiniteQueryReturnType<Query> = InfiniteQueryState<ExtractQueryResult<Query>> & {
  /** Widens the window by one page, loading from the backend only when the db holds too few rows */
  fetchNextPage: () => Promise<void>;
  /** Loads the query again from its first page */
  refetch: () => Promise<void>;
};
