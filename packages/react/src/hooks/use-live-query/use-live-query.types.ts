import type { ExtractQueryData, QueryState } from "@hyper-fetch/db";

export type UseLiveQueryOptionsType = {
  /**
   * Throws the error of a query that has nothing to show to the nearest error boundary: a first load that failed, once
   * no request for the query is in flight. A function decides per error. An error shown next to rows, such as a failed
   * refetch or a sync the server ended, is never thrown. Set it for every live query with `useLiveQueryConfig` on the
   * `Provider`.
   *
   * @default false
   */
  throwOnError?: boolean | ((error: unknown) => boolean);
};

export type UseLiveQueryReturnType<Query> = QueryState<ExtractQueryData<Query>> & {
  /** Loads the query's subset again */
  refetch: () => Promise<void>;
  /** Loads the next page of a paginated query */
  fetchNextPage: () => Promise<void>;
};
