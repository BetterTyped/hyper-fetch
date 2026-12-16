---
name: hyper-fetch-postgrest
description:
  PostgREST for HyperFetch (`@hyper-fetch/postgrest`) - PostgrestAdapter, the fetch adapter with PostgREST query params
  written as `[name, value]` pairs (PostgrestQueryParams), and postgrestCollection from `@hyper-fetch/postgrest/db`, a
  `@hyper-fetch/db` collection for a Postgres table served by Supabase, Neon's Data API or self-hosted PostgREST. Use
  when the user talks to PostgREST, Supabase tables (`/rest/v1`), Neon's Data API, imports `@hyper-fetch/postgrest`,
  needs several filters on one column (`age=gte.18&age=lt.65`), wants a db collection, live queries or optimistic writes
  over Postgres tables, embedded resources (`select=*,author:users(*)`), or asks why PostgREST ignores a filter sent
  from HyperFetch.
---

# HyperFetch PostgREST

`@hyper-fetch/postgrest` connects HyperFetch to PostgREST, the REST API over Postgres used by Supabase and Neon's Data
API. It has two entries:

- `@hyper-fetch/postgrest`: `PostgrestAdapter()`, the fetch adapter whose query params can be PostgREST pairs.
- `@hyper-fetch/postgrest/db`: `postgrestCollection`, a whole `@hyper-fetch/db` collection for one table.

For requests and interceptors read the `hyper-fetch-core` skill. For collections, queries and writes read
`hyper-fetch-db`.

## Install and set up

```bash
npm install @hyper-fetch/core @hyper-fetch/postgrest
npm install @hyper-fetch/db # for postgrestCollection
```

```ts
import { createClient } from "@hyper-fetch/core";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";

// Supabase: https://<project>.supabase.co/rest/v1, Neon: the branch's Data API URL, self-hosted: PostgREST's URL
export const client = createClient({ url: "https://<project>.supabase.co/rest/v1" })
  .setAdapter(PostgrestAdapter())
  .onAuth((request) =>
    request.setHeaders({ ...request.headers, apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${getToken()}` }),
  );
```

`PostgrestAdapter` is a factory: call it. Authentication is the client's, through `onAuth` or `onRequest`. Spread
`request.headers`, because `setHeaders` replaces them.

## Requests with PostgREST pairs

```ts
import type { PostgrestQueryParams } from "@hyper-fetch/postgrest";

const getPosts = client.createRequest<{ response: Post[]; queryParams: PostgrestQueryParams }>()({
  endpoint: "/posts",
});

await getPosts.send({
  queryParams: [
    ["select", "id,title"],
    ["likes", "gte.3"],
    ["likes", "lt.8"],
    ["order", "likes.desc"],
  ],
});
// GET /posts?select=id%2Ctitle&likes=gte.3&likes=lt.8&order=likes.desc
```

- Pairs keep every repeated name, in order. All `order` pairs join into one `order` parameter with commas.
- Values are URL-encoded. Quoting inside `in.(...)` is PostgREST's syntax and stays yours: `in.("a,b","c")`.
- Query params that are not a list of pairs (an object or a string) are written as the fetch adapter writes them, so
  other endpoints on the same client keep working.
- Everything else (headers, timeouts, retries, `send()` resolving with `{ data, error, status }`) is the fetch
  adapter's.

## postgrestCollection

```ts
import { and, createDb, eq, gte } from "@hyper-fetch/db";
import { postgrestCollection } from "@hyper-fetch/postgrest/db";

const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id" });
export const db = createDb({ post: Post });

const query = db.post
  .where((post) => and(eq(post.team_id, 1), gte(post.likes, 3)))
  .orderBy((post) => post.likes, "desc")
  .limit(20);
```

Options: `client` (must use `PostgrestAdapter`, or the preset throws), `table`, `key` (primary key column), `version?`
(a column that grows with every change, such as `updated_at`), `select?`, `compare?`, `gcTime?`.

| db                       | Sent to PostgREST                                |
| ------------------------ | ------------------------------------------------ |
| `eq(field, value)`       | `field=eq.value`; `eq(field, null)` is `is.null` |
| `gt`, `gte`, `lt`, `lte` | `field=gt.value`, and so on (dates as ISO)       |
| `inArray(field, values)` | `field=in.(...)`, strings quoted; null via `or`  |
| `orderBy(field, dir)`    | `order=field.asc.nullsfirst` / `.desc.nullslast` |
| `limit(n)`, pages        | `limit=n`                                        |
| `findOne(key)`           | `key=in.(...)`, batched across reads             |

- Top-level `and` conditions go to the server; `or` and `not` run on the rows the db holds.
- Nulls are ordered as on the client, so locally answered queries keep the server's order. Text sorts by the database
  collation on the server and by code point on the client: use `COLLATE "C"` on sorted text columns, or `compare`.
- Writes: insert `POST`, update `PATCH ?key=eq.<key>`, delete `DELETE ?key=eq.<key>`. Inserts and updates send
  `Prefer: return=representation`, so the stored row (defaults, triggers, generated keys) replaces the optimistic one.
- Server-generated keys: let the schema's input leave out the key and columns with defaults, for example
  `PostSchema.partial({ id: true, likes: true })`. The insert gets a temporary key until the response arrives. Such
  inserts cannot be made offline.
- Without a schema, pass `rowType<Row, Insert>()` from `@hyper-fetch/db`: queries and updates use `Row`, `insert` takes
  `Insert`. With Drizzle: `postgrestCollection(rowType<typeof posts.$inferSelect, typeof posts.$inferInsert>(), {
  client, table: "posts", key: "id" })`. A `rowType` collection validates nothing, even with `select`.
- A write PostgREST rejects (duplicate key, row level security, constraint) rolls back and resolves with
  `{ success: false, error }`.
- PostgREST has no change stream: rows other clients change show on the next load (`query.refetch()`).

## Embedded resources

```ts
const User = collection(UserSchema, { key: "id" });
const Post = postgrestCollection(PostWithAuthorSchema, {
  client,
  table: "posts",
  key: "id",
  select: "*,author:users(*)",
}).normalize(User, (post) => (post.author ? [post.author] : []));
```

- `select` is sent as written and not parsed into types. The schema describes the row with its embedded fields, and a
  collection with a `select` validates every row from the server.
- Writes leave embedded fields (`author` above) out of the payload. Renamed columns (`name:full_name`) and spread embeds
  (`...users(name)`) only suit collections that read.
- Filters and orders on embedded resources are not supported. Without embedding, a db join loads related rows through
  their collection's key reads, one `in.(...)` request per list.

## Mistakes to avoid

- A client without `PostgrestAdapter()`: objects merge by key, so a second filter on the same column would replace the
  first. The preset refuses such a client.
- `createRequest` without `queryParams: PostgrestQueryParams` in its generic: pairs do not type-check.
- Forgetting `apikey` on Supabase: every request fails with 401.
