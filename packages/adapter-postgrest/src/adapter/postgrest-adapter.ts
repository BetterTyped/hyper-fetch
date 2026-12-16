import type {
  DeclareAdapterType,
  FetchAdapterOptionsType,
  HttpAdapterExtraType,
  HttpMethodsType,
  HttpStatusType,
} from "@hyper-fetch/core";
import { HttpAdapter } from "@hyper-fetch/core";

import type { PostgrestAdapterQueryParams } from "./query-params";
import { postgrestQueryParams } from "./query-params";

export type PostgrestAdapterType = DeclareAdapterType<{
  adapterOptions: FetchAdapterOptionsType;
  methodType: HttpMethodsType;
  statusType: HttpStatusType;
  extra: HttpAdapterExtraType;
  queryParams: PostgrestAdapterQueryParams;
  endpointType: string;
  queryParamsMapperType: typeof postgrestQueryParams;
}>;

/**
 * The fetch adapter, with query params that PostgREST reads. A request can pass its query params as `[name, value]`
 * pairs, so one column can carry several filters, as in `[["age", "gte.18"], ["age", "lt.65"]]`. Every other request
 * on the client works as on the fetch adapter.
 *
 * `postgrestCollection` from `@hyper-fetch/postgrest/db` needs a client with this adapter.
 *
 * @example
 * import { Client } from "@hyper-fetch/core";
 * import { PostgrestAdapter } from "@hyper-fetch/postgrest";
 *
 * const client = new Client({ url: "https://<project>.supabase.co/rest/v1" })
 *   .setAdapter(PostgrestAdapter())
 *   .onAuth((request) => request.setHeaders({ ...request.headers, apikey: ANON_KEY }));
 *
 * const getPosts = client.createRequest<{ response: Post[] }>()({ endpoint: "/posts" });
 * await getPosts.send({ queryParams: [["team_id", "eq.1"], ["order", "created_at.desc"]] });
 */
export const PostgrestAdapter = (): PostgrestAdapterType => {
  const adapter = HttpAdapter().setQueryParamsMapper(postgrestQueryParams) as unknown as PostgrestAdapterType;
  postgrestAdapters.add(adapter);
  return adapter;
};

const postgrestAdapters = new WeakSet<object>();

/** Whether an adapter was made by `PostgrestAdapter`, so it writes PostgREST query params */
export const isPostgrestAdapter = (adapter: object): boolean => postgrestAdapters.has(adapter);
