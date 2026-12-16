import type { ClientInstance, RequestInstance } from "@hyper-fetch/core";
import type {
  CollectionConfig,
  ComparisonOperator,
  InferInsert,
  InferRow,
  KeyFieldOf,
  KeyLoaderDescriptor,
  ListLoaderDescriptor,
  MutationSuccessMode,
  Notation,
  SchemaOrRowType,
} from "@hyper-fetch/db";
import { Collection, schemaOf } from "@hyper-fetch/db";
import type { SocketInstance } from "@hyper-fetch/sockets";

import type { TrailBaseChangeEvent } from "../adapter/trailbase-socket-adapter.types";
import { recordApiPath } from "../adapter/trailbase-socket-adapter.utils";
import type { TrailBaseQueryPart } from "./trailbase-query";
import { toTrailBaseQuery } from "./trailbase-query";

/** A page of records, as TrailBase's list endpoint returns it */
export type TrailBaseListResponse<Row = Record<string, unknown>> = {
  records: Row[];
  /** TrailBase's own cursor, sent for lists in key order. The collection pages with its own, from the last record. */
  cursor?: string;
  /** How many records match the filters, sent for `count=true` */
  total_count?: number;
};

export type TrailBaseCollectionOptions<Row, KeyField extends string> = {
  /** A client whose `url` is the TrailBase server, such as `http://localhost:4000`, on the default fetch adapter */
  client: ClientInstance;
  /**
   * A socket whose adapter is `TrailBaseSocketAdapter`, on the same server. With it, a subscription to the record
   * API keeps every loaded subset live, and writes are confirmed by the change events it receives. Without it, the
   * collection loads and refetches only, and writes are confirmed by reading the record again.
   */
  socket?: SocketInstance;
  /** The name of the record API, as in `record_apis` of TrailBase's config, such as `"todos"` */
  api: string;
  /** The primary key column: an `INTEGER` or a UUID */
  key: KeyField;
  /** A field that grows with every change, so older writes never replace newer fields */
  version?: Exclude<keyof Row & string, KeyField>;
  /**
   * How many records a page loads. TrailBase sends at most 1024.
   * @default 50
   */
  pageSize?: number;
};

/**
 * What the types know about a TrailBase collection's loaders: any condition and order sent to the record API, pages,
 * and reads by key
 */
export type TrailBaseLoaders<Row> =
  | ListLoaderDescriptor<never, `${keyof Row & string}:${ComparisonOperator}`, keyof Row & string, true>
  | KeyLoaderDescriptor;

export type TrailBaseMutations<Input, Row> = { insert: Input; update: Partial<Row>; delete: true };

const defaultPageSize = 50;

const comparisonOperators: ComparisonOperator[] = ["eq", "gt", "gte", "lt", "lte", "inArray"];

/** A part, or the parts, of a list query, for the request's query params. The db joins arrays. */
const toQueryParams = (...parts: TrailBaseQueryPart[]) => ({ queryParams: parts });

/**
 * A `@hyper-fetch/db` collection for a TrailBase record API, declared in one call.
 *
 * - Every condition and order is sent to the record API as TrailBase's `filter[...]` and `order` params, so queries are
 *   served by the server. `inArray` is sent as `$or` of `$eq`, since TrailBase has no `in`.
 * - Lists are paginated. A page holds `pageSize` records, or a query's `limit`, and `fetchNextPage` loads the records
 *   after the last one in the query's order (keyset pagination), so every order pages. A page with fewer records than
 *   `pageSize` ends the list. A query with `limit` asks TrailBase to count the records from the page on (`count=true`),
 *   which costs a `COUNT` on the server, to know whether more follow.
 * - With a socket, one subscription to the record API keeps every loaded subset live. It is not filtered, because
 *   TrailBase checks a subscription's filter against the new record only, so a record that stops matching would
 *   never leave the subset. A gap in the event sequence reconnects the socket, and the subsets load again.
 * - TrailBase has no offline queue and answers writes with ids, not records, so writes use the db's optimistic layer
 *   and outbox, and are confirmed by the change event of the record (`onSuccess: "sync"`), or without a socket by
 *   reading it again (`onSuccess: "refetch"`).
 * - An insert without the key leaves it to the server. Give the key to insert offline: an integer for an `INTEGER`
 *   key, or for a UUID key the URL-safe base64 of its 16 bytes, which is how TrailBase writes UUIDs in JSON.
 *
 * Records are declared with a Standard Schema, or with `rowType<Row, Insert>()` from `@hyper-fetch/db` when their
 * types come from elsewhere. `insert` accepts the schema's input type or `Insert`, so the key and columns with defaults
 * can be left out. A `rowType` collection validates nothing.
 *
 * Import it from `@hyper-fetch/trailbase/db`. The main entry never loads `@hyper-fetch/db`, so apps without the db do
 * not need it installed.
 *
 * @example
 * import { trailbaseCollection } from "@hyper-fetch/trailbase/db";
 *
 * const client = new Client({ url: "http://localhost:4000" });
 * const socket = new Socket({ url: "http://localhost:4000", adapter: TrailBaseSocketAdapter() });
 * const Todo = trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id" });
 * const db = createDb({ todo: Todo });
 */
export const trailbaseCollection = <Schema extends SchemaOrRowType, KeyField extends KeyFieldOf<InferRow<Schema>>>(
  schema: Schema,
  options: TrailBaseCollectionOptions<InferRow<Schema>, KeyField>,
): Collection<
  InferRow<Schema>,
  InferInsert<Schema>,
  KeyField,
  TrailBaseLoaders<InferRow<Schema>>,
  TrailBaseMutations<InferInsert<Schema>, InferRow<Schema>>
> => {
  const { client, socket, api, key, version, pageSize = defaultPageSize } = options;
  const listEndpoint = `${recordApiPath}/${encodeURIComponent(api)}`;
  const recordEndpoint = `${listEndpoint}/:id`;

  const list = client
    .createRequest<{ response: TrailBaseListResponse; queryParams: TrailBaseQueryPart[] }>()({ endpoint: listEndpoint })
    // The parts become TrailBase's query string only when the request is sent, so every part a loader adds counts
    .setRequestMapper((request) =>
      request.setQueryParams(toTrailBaseQuery(request.queryParams ?? [], { key, pageSize }) as never),
    ) as RequestInstance;
  const read = client
    .createRequest<{ response: Record<string, unknown> | null }>()({ endpoint: recordEndpoint })
    // A record that does not exist, or that the user may not read, is a read that found nothing
    .setResponseMapper((response) =>
      response.status === 404 ? { ...response, data: null, error: null, success: true as const } : response,
    ) as RequestInstance;
  const create = client.createRequest<{ response: { ids: string[] }; payload: unknown }>()({
    endpoint: listEndpoint,
    method: "POST",
  });
  const update = client.createRequest<{ response: unknown; payload: unknown }>()({
    endpoint: recordEndpoint,
    method: "PATCH",
  });
  const remove = client.createRequest<{ response: unknown }>()({ endpoint: recordEndpoint, method: "DELETE" });

  const toRecord = (id: unknown) => ({ params: { id } });
  const withoutKey = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).filter(([field]) => field !== key));
  // The change event of the written record confirms a write. Without a subscription, reading the record does.
  const onSuccess: MutationSuccessMode = socket ? "sync" : "refetch";

  const notation: Notation = {
    where: Object.fromEntries(
      comparisonOperators.map((op) => [
        op,
        (field: string, value: unknown) => toQueryParams({ where: { field, op, value } }),
      ]),
    ),
    orderBy: (field, direction) => toQueryParams({ order: { field, direction } }),
  };

  const config: CollectionConfig = {
    schema: schemaOf(schema),
    key,
    version,
    validate: "client",
    ingests: [],
    loaders: [
      {
        kind: "list",
        request: list,
        rows: (response) => (response as TrailBaseListResponse).records,
        notation,
        limit: (limit) => toQueryParams({ limit }),
        // A page of a query with a limit comes with the count of the records from it on. Without, a page with fewer
        // records than `pageSize` is the last.
        cursor: (response) => {
          const { records, total_count: count } = response as TrailBaseListResponse;
          const more = count === undefined ? records.length >= pageSize : records.length < count;
          return more ? records.at(-1) : null;
        },
        page: (after) => toQueryParams({ after: after as Record<string, unknown> }),
      },
      {
        kind: "byKey",
        request: read,
        byKey: toRecord,
        rows: (response) => (response ? [response] : []),
      },
    ],
    syncs: socket
      ? [
          {
            listener: socket.createListener<TrailBaseChangeEvent>()({ topic: api }),
            type: "changes",
            changes: (event) => {
              const { data } = event as { data: TrailBaseChangeEvent };
              if ("Delete" in data) {
                return { upsert: [], delete: [data.Delete[key] as never] };
              }
              // An update carries the whole record, so it is written like an insert
              return { upsert: ["Insert" in data ? data.Insert : data.Update], delete: [] };
            },
          },
        ]
      : [],
    mutations: {
      insert: { request: create, map: (row) => ({ payload: row }), onSuccess },
      update: { request: update, map: (id, changes) => ({ ...toRecord(id), payload: withoutKey(changes) }), onSuccess },
      delete: { request: remove, map: toRecord, onSuccess },
    },
  };
  return new Collection(config) as never;
};
