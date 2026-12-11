import type { QueryState } from "@hyper-fetch/db";

import type { UseLiveQueryOptionsType } from "./use-live-query.types";

/**
 * Throws the error of a query that has nothing to show, once its load settled, when `throwOnError` allows it. A query
 * that shows rows keeps its error in the state.
 */
export const throwSettledError = (
  state: QueryState<unknown>,
  throwOnError: NonNullable<UseLiveQueryOptionsType["throwOnError"]>,
) => {
  if (!throwOnError || state.status !== "error" || state.isFetching) {
    return;
  }
  const { error } = state;
  if (typeof throwOnError === "function" ? throwOnError(error) : true) {
    throw error;
  }
};
