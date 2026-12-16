import type { EmptyTypes, QueryParamsType, QueryStringifyOptionsType } from "@hyper-fetch/core";
import { stringifyQueryParams } from "@hyper-fetch/core";

/**
 * One parameter of a PostgREST query string, as `[name, value]`, such as `["age", "gte.18"]` or `["order", "age.desc"]`.
 */
export type PostgrestQueryParam = readonly [name: string, value: string];

/**
 * The parameters of a PostgREST query string, in order. A name can repeat, because PostgREST applies every filter on a
 * column (`age=gte.18&age=lt.65`). The `order` entries join into one `order` parameter, in the order they were given.
 *
 * @example
 * const params: PostgrestQueryParams = [["team_id", "eq.1"], ["order", "likes.desc"], ["limit", "20"]];
 */
export type PostgrestQueryParams = readonly PostgrestQueryParam[];

/** The query params a request on `PostgrestAdapter` accepts: PostgREST pairs, or anything the fetch adapter takes */
export type PostgrestAdapterQueryParams = PostgrestQueryParams | QueryParamsType | string | null;

const isPostgrestQueryParams = (queryParams: unknown): queryParams is PostgrestQueryParams => {
  return Array.isArray(queryParams);
};

/**
 * Writes query params as a query string. PostgREST pairs keep every repeated name and join the `order` entries, and
 * any other value is written as the fetch adapter writes it.
 */
export const postgrestQueryParams = (
  queryParams: PostgrestAdapterQueryParams | EmptyTypes,
  options?: QueryStringifyOptionsType,
): string => {
  if (!isPostgrestQueryParams(queryParams)) {
    return stringifyQueryParams(queryParams, options);
  }
  const orders: string[] = [];
  const parts: string[] = [];
  queryParams.forEach(([name, value]) => {
    if (name === "order") {
      orders.push(value);
      return;
    }
    parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  });
  if (orders.length > 0) {
    parts.push(`order=${encodeURIComponent(orders.join(","))}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
};
