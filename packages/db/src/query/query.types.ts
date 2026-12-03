import type { ListLoaderDescriptor, RowKey, SortDirection } from "../collection/collection.types";
import type { ComparisonOperator, ExpressionNode, LocalToken, SendableNode } from "../operators/operators.types";

/** A query as data. Two queries with the same definition are the same query. */
export type QueryDefinition = {
  collection: string;
  where?: ExpressionNode;
  orderBy: { field: string; direction: SortDirection }[];
  /** Output name to row field */
  select?: Record<string, string>;
  limit?: number;
  one?: { key: RowKey };
  local: boolean;
  /** Left joins on another collection's key: each result carries the joined row under `name` */
  joins?: { name: string; collection: string; field: string; type?: "inner"; on?: string }[];
};

export type QueryStatus = "loading" | "ready" | "error";

export type QueryState<Data> = {
  /** `undefined` until the query has loaded, then the selected fields of every row */
  data: Data | undefined;
  /** `error` only when a first load failed and there is nothing to show */
  status: QueryStatus;
  /** The last failure, also when a refresh failed and the rows stay */
  error: unknown;
  /** Whether the rows may be out of date: their subset is stale or its syncs are disconnected */
  stale: boolean;
  /** Whether a request for the query is in flight */
  isFetching: boolean;
  /** Whether a paginated query has another page */
  hasNextPage: boolean;
};

/** How the db serves a query, from `query.explain()` */
export type QueryExplanation = {
  kind: "list" | "one" | "local" | "error";
  /**
   * Index of what loads the query's rows, among the collection's loaders and snapshot syncs in the order the chain
   * declares them
   */
  loader?: number;
  /** Conditions sent to the backend */
  sent: SendableNode[];
  /** Conditions evaluated on the rows the db holds */
  local: ExpressionNode[];
  /** Whether rows the db already holds answer the query, with no request and no wait for a snapshot */
  answeredLocally: boolean;
  /** The syncs that keep the result live, or load it with their snapshots */
  syncs: { type: "insert" | "update" | "delete" | "changes" | "snapshot"; topic: string }[];
  /**
   * The loads of a query that sets a required filter with `inArray` on a loader that takes one value at a time: one
   * for each value, with the conditions it sends. Such a query sends nothing as a whole, so its `sent` is empty.
   */
  parts?: { sent: SendableNode[]; answeredLocally: boolean }[];
  error?: Error;
};

/**
 * Whether some loader can serve a query: the query sets its required filters, with `eq` or `inArray`, and a paginated
 * loader can send every condition and order.
 */
export type IsServable<
  Loaders,
  Tokens extends string,
  Eq extends string,
  Order extends string,
  Mode extends "list" | "one",
  Local extends boolean,
> = Local extends true
  ? true
  : Mode extends "one"
    ? [Extract<Loaders, { kind: "key" }>] extends [never]
      ? false
      : true
    : true extends ServableBy<Loaders, Tokens, Eq, Order>
      ? true
      : false;

/** Tokens of server-only operators, which the loader must send because the client cannot evaluate them */
type ServerTokens<Tokens extends string> = Tokens extends `${string}:${ComparisonOperator}` | LocalToken
  ? never
  : Tokens;

/**
 * The fields a query sets with a top-level `inArray`. Such a field fills a required filter: the loader sends the
 * `inArray`, or each value is loaded as its own `eq`.
 */
type InFields<Tokens extends string> = Tokens extends `${infer Field}:inArray` ? Field : never;

type ServableBy<Loaders, Tokens extends string, Eq extends string, Order extends string> =
  Loaders extends ListLoaderDescriptor<infer Required, infer LoaderTokens, infer LoaderOrder, infer Paginated>
    ? [Required] extends [Eq | InFields<Tokens>]
      ? [ServerTokens<Tokens>] extends [LoaderTokens]
        ? Paginated extends true
          ? [Tokens] extends [LoaderTokens]
            ? [Order] extends [LoaderOrder]
              ? true
              : false
            : false
          : true
        : false
      : false
    : false;

/**
 * What a query that no loader can serve lacks, as an object with that one property. A method that needs a servable
 * query asks for it, so the compile error names the property:
 *
 * - `requiredFilters`: the query sets the required filters of no loader. Set them with `eq` or `inArray`.
 * - `serverOperator`: no loader whose required filters are set declares the query's server-only operator.
 * - `paginatedLoader`: the loaders whose required filters are set are paginated, and a paginated loader has to send
 *   every condition and order of the query.
 * - `keyLoader`: the query is a `findOne`, and no loader or snapshot sync reads a row by key.
 *
 * `.local()` reads the rows the db holds and needs none of them.
 */
export type UnservableReason<
  Loaders,
  Tokens extends string,
  Eq extends string,
  Mode extends "list" | "one",
> = Mode extends "one"
  ? { keyLoader: never }
  : true extends ServableBy<Loaders, never, Eq | InFields<Tokens>, never>
    ? true extends ServableBy<Loaders, ServerTokens<Tokens>, Eq | InFields<Tokens>, never>
      ? { paginatedLoader: never }
      : { serverOperator: never }
    : { requiredFilters: never };
