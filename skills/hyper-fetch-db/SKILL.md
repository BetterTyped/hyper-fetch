---
name: hyper-fetch-db
description:
  Collections and live queries for HyperFetch (@hyper-fetch/db) - collection() with a Standard Schema or rowType(),
  loaders (load with rows, where, orderBy, cursor, page, limit, fixed, serverOnly, byKey, byKeys), resource() from an
  SDK, syncs from socket listeners (insert, update, delete, snapshot, syncChanges), ingest of other responses, normalize of nested
  rows, createDb with links, queries (where/orderBy/select/limit/join/findOne/local/infinite,
  eq/gt/gte/lt/lte/inArray/and/or/not, op server-only operators), explain(), optimistic writes with mutate
  (insert/update/delete, onSuccess keep/refetch/sync), db.transaction with named mutationFn, dependsOn, offline outbox,
  persistence with codecs, tabs, dehydrate/state for server rendering, inspect/onChange for devtools, relayConnection
  for GraphQL, firestoreCollection from @hyper-fetch/firebase/db, postgrestCollection from @hyper-fetch/postgrest/db for
  Supabase, Neon and PostgREST, supabaseCollection from @hyper-fetch/supabase/db for live Supabase tables,
  convexQueryCollection from @hyper-fetch/convex/db, trailbaseCollection from @hyper-fetch/trailbase/db, and
  useLiveQuery, useLiveInfiniteQuery, DbProvider and useDb from @hyper-fetch/react. Use when code imports
  @hyper-fetch/db or calls collection, createDb, useLiveQuery, or when the task is normalized or shared client data, a
  list and detail that must stay in step, related records or joins, live updates from sockets, Firestore, Supabase,
  Convex or TrailBase into lists, a collection loaded from WebSocket snapshots with no REST endpoint, optimistic updates
  without rollback code, or offline writes.
---

# HyperFetch DB

`@hyper-fetch/db` keeps data in typed **collections** of complete rows, fed by HyperFetch requests (**loaders**), socket
listeners (**syncs**) and other responses (**ingest**). Components query collections, never endpoints. The db picks a
loader per query, sends what the backend can serve, runs the rest on the rows it holds and keeps the result live.

## Install and minimal setup

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/db
# React hook
npm install @hyper-fetch/react
```

```ts
import { collection, createDb, eq } from "@hyper-fetch/db";

const Post = collection(PostSchema, { key: "id", version: "updatedAt" })
  .load(getTeamPosts, { where: { teamId: { eq: (teamId) => ({ params: { teamId } }), required: true } } })
  .load(getPost, { byKey: (id) => ({ params: { postId: id } }) })
  .sync(onPostChanged, { type: "update" })
  .mutate({
    update: { request: updatePost, map: (key, changes) => ({ params: { postId: key }, payload: changes }) },
  });

export const db = createDb({ post: Post });
```

## Golden rules

- **Rows are complete.** A loader's rows must be exactly the schema's row. A list that returns summaries is its own
  collection (`postSummary`), never a partial `post`.
- **Mismatches show at `createDb`.** A loader, sync, ingest or mutate whose rows do not fit returns a `RowMismatch`, so
  chaining on it or passing it to `createDb` does not compile.
- **No schema?** Use `collection(rowType<Post>(), { key: "id" })`, not `collection<Post>(...)`: the key must be
  inferred. `rowType<Row, Insert>()` types `insert` with `Insert` (default `Row`), so columns the backend fills in can
  be optional: `rowType<typeof posts.$inferSelect, typeof posts.$inferInsert>()` for Drizzle,
  `rowType<Doc<"messages">>()` for Convex. Every preset (`postgrestCollection`, `supabaseCollection`,
  `trailbaseCollection`, `convexQueryCollection`, `firestoreCollection`) takes a `rowType` in place of its schema. A
  `rowType` collection validates nothing.
- **Queries start at a collection**: `db.post.where(...)`, `db.post.findOne(id)`, `db.post.local()`.
- **Required filters** of a loader must be set at the top level, with `eq` or `inArray`, or the query does not compile.
  With `inArray`, a loader that takes one value at a time loads one subset per value, shared with the queries of that
  value alone, and the query is `ready` once every value has loaded. A paginated loader is never split.
- **Paginated loaders** (with `cursor` or `limit`) must be able to send every condition and order of a query.
- **Writes never reject.** `await db.post.update(...)` resolves with `{ success, data, error }`.

## Core patterns

### Loaders

```ts
collection(PostSummarySchema, { key: "id" }).load(getTeamPosts, {
  rows: (response) => response.data.items,
  where: {
    teamId: { eq: (teamId) => ({ params: { teamId } }), required: true },
    likes: { gt: (likes) => ({ queryParams: { likes_gt: likes } }) },
    title: { eq: true }, // uses the db-wide notation from createDb options
  },
  orderBy: { createdAt: (direction) => ({ queryParams: { sort: `createdAt:${direction}` } }) },
  fixed: { archived: false },
  serverOnly: ["title"],
});

// Rows that come without what the request sent take it from `where`, the load's `eq` values (a partial row)
collection(PostSummarySchema, { key: "id" }).load(getTeamPosts, {
  rows: (response, { where }) => response.data.items.map((post) => ({ ...post, teamId: where.teamId! })),
  where: { teamId: { eq: (teamId) => ({ params: { teamId } }), required: true } },
});

// Collection options: its own gcTime, and how to order values the client would order differently from the backend
collection(PlayerSchema, {
  key: "id",
  gcTime: 30_000, // default: the db's gcTime (5 minutes); Infinity keeps subsets until db.destroy()
  compare: { score: (left, right) => Number(left) - Number(right) }, // gt/gte/lt/lte, orderBy and version use it
});
```

- `compare` only sees present values (`null` and `undefined` sort first). `eq` and `inArray` always match exact values.

### Queries

```ts
import { and, eq, gt, or } from "@hyper-fetch/db";

const query = db.post
  .where((post) => and(eq(post.teamId, 1), gt(post.likes, 10)))
  .orderBy((post) => post.createdAt, "desc")
  .select((post) => ({ id: post.id, title: post.title }));

query.explain(); // { kind, loader, sent, local, answeredLocally, syncs }
const unsubscribe = query.subscribe(() => render(query.getSnapshot()));
const state = await query.get(); // first state that is not loading
```

State: `data`, `status` (`loading` | `ready` | `error` when a first load failed), `error` (also next to `ready` rows
after a failed refetch or a sync the server ended with an error), `stale` (past `staleTime` without full sync coverage,
or while a sync's socket is disconnected or its subscription ended), `isFetching`, `hasNextPage`. Actions: `refetch()`, `fetchNextPage()`.

### React

```tsx
import { useLiveQuery } from "@hyper-fetch/react";

const { data, status, fetchNextPage } = useLiveQuery(db.post.where((post) => eq(post.teamId, teamId)));
```

No dependency array: a query is identified by its structure. `useLiveQuery(query, { throwOnError: true })` throws the
error of a first load that failed (`status: "error"`, no request in flight) to the nearest error boundary; a function
decides per error. Errors next to rows are never thrown. `useLiveInfiniteQuery(query, { pageSize, throwOnError })` does
the same. Provider defaults: `useLiveQueryConfig` and `useLiveInfiniteQueryConfig` (without `pageSize`).

### List and detail

```ts
const header = useLiveQuery(db.postSummary.findOne(postId).local()); // list fields at once
const body = useLiveQuery(db.post.findOne(postId)); // loads the full post
```

### Related data

```ts
const db = createDb({ post: Post, postSummary: Summary, user: User }, { links: [["post", "postSummary"]] });

// A post's nested author goes to `user` on every server write
collection(PostSchema, { key: "id" }).normalize(User, (post) => (post.author ? [post.author] : []));

// Left join on the user's key: `author` is `User | undefined`, loaded in one `byKeys` batch
db.postSummary.where((post) => eq(post.teamId, 1)).join("author", db.user, (post) => post.authorId);
// Inner join, and one-to-many on a field of the joined collection (an array, loaded with one `inArray` request)
db.postSummary.join("author", db.user, { by: (post) => post.authorId, type: "inner" });
db.postSummary.join("comments", db.comment, { by: (post) => post.id, on: "postId" });
```

- A link changes the fields both collections have, optimistic layers included, but never creates rows.
- `normalize` needs complete target rows; `createDb` throws when the db lacks the target collection.
- A join's field type must fit the joined key. Without a key loader, a join reads rows the db holds; `local()` queries
  never load joined rows.
- Rows read by key (joins, `findOne`) join the scoped syncs their own fields select, and a sync with `byKey` gives one
  row its own listener.

### Syncs

```ts
const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };

collection(PostSummarySchema, { key: "id" })
  .sync(onPostCreated, { type: "insert", where: byTeam, row: ({ body, ...summary }) => summary })
  .sync(onPostChanged, { type: "update", where: byTeam, row: ({ body, ...changes }) => changes })
  .sync(onPostDeleted, { type: "delete", where: byTeam, key: (message) => message.id });
```

A listener whose event carries many changes, such as a snapshot, uses
`.syncChanges(listener, { changes: (event) => ({ upsert, delete, refetch }) })`, optionally with `notation` to send each
subset's conditions to the listener.

A message with fields the collection lacks needs a `row` mapping. `incomplete: "refetch"` loads unknown rows by key, and
`resumes: true` skips the refetch after a reconnect when the adapter resumes from the last event id.

`row(message, { get })` reads the server row the collection holds (no optimistic writes, `undefined` when not held), for
state built from messages: a counter changed by deltas, or a bounded log kept in one row. It sees every earlier event,
also after a response in flight or an async validation. The row is frozen; return a new one:

```ts
.sync(onMessage, {
  type: "update",
  byKey: (roomId) => ({ params: { roomId } }),
  row: (message, { get }) => ({
    roomId: message.roomId,
    recent: [message, ...(get(message.roomId)?.recent ?? [])].slice(0, 50),
  }),
})
```

- A sync's `where` field covers the sent `eq` of a query, and also each value of an `inArray` the loader sends as it is:
  one request for the list, one topic per value, shared with the `eq` queries of that value.
- A subscription the server ends with an error leaves the rows `stale` with the error in `error` (a load error comes
  first) and reports `db.onError({ type: "sync" })`. A disconnected socket only makes them stale. `refetch()` listens
  again to ended subscriptions, and the error clears once the server starts them.

### Snapshot syncs: collections with no list request

When the server sends every row over the socket and has no request that returns the list, a snapshot sync loads the
collection. It serves queries like a loader, so the collection needs no `.load()`:

```ts
collection(TaskSchema, { key: "id" })
  // Every event carries all rows. `rows` reads them; without it the message is the list.
  .sync(onTasks, { type: "snapshot", rows: (message) => message.items, listen: "always" })
  .sync(onTaskChanged, { type: "update" })
  .sync(onTaskRemoved, { type: "delete", key: (message) => message.taskId });

// One snapshot per team: the query has to set `teamId`
collection(TaskSchema, { key: "id" }).sync(onTeamTasks, {
  type: "snapshot",
  where: { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } },
});

// One stream that carries the snapshot and the changes
collection(TaskSchema, { key: "id" }).syncChanges(onTaskStream, {
  snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
  changes: ({ data }) => ({
    upsert: data.type === "upsert" ? [data.item] : [],
    delete: data.type === "delete" ? [data.id] : [],
  }),
});
```

- `listen: "mounted"` (default) listens while a query uses the sync. `listen: "always"` listens from `createDb` to
  `destroy`: use it when the server sends the snapshot once, when the socket connects, and create the db before the
  socket connects. `"always"` cannot have `where`.
- The query is `loading` until the first snapshot. Each snapshot replaces the rows: a snapshot without `where` removes
  the rows it leaves out, a scoped one releases them.
- Without `where`, the sync also serves `findOne(key)` and joins onto the collection. So does a sync whose only `where`
  field is the collection's key: each key has its own snapshot. A sync scoped by another field does not, and `findOne`
  on it is a compile error and a runtime error unless it is `.local()`.
- A `where` field set with `inArray` subscribes one topic per value. `rows(message, { where })` receives the sync's
  values for rows that come without them.
- Other conditions, orders and limits run on the held rows. It has no pages and cannot serve a server-only operator.
- It is fresh while its listener is live and has no `staleTime`. After a reconnect the query stays `stale` and
  `isFetching` until a new snapshot, unless `resumes: true`. `refetch()` resolves at once.
- When the listener is live and no snapshot arrives within `syncTimeout` (5000 ms, an option of `createDb`), the query's
  `error` is a `SnapshotTimeoutError` with `topic` and `timeout`. A listener the server ends first gives its error, or a
  `SnapshotEndedError`. A later snapshot clears the error.
- With a request loader on the same collection, the planner picks whichever sends more of the query's conditions, and
  the one declared first on a tie.
- Writes still use `.mutate()` with requests. `onSuccess: "sync"` is confirmed by an event or by a snapshot that changed
  the row; `onSuccess: "refetch"` keeps the written values.

### Writes

```ts
.mutate({
  insert: { request: createPost, map: (row, { id }) => ({ payload: { ...row, idempotencyKey: id } }) },
  delete: { request: deletePost, map: (key) => ({ params: { postId: key } }), onSuccess: "keep" },
})
```

`onSuccess` is required when the response is not the row: `"keep"` keeps the change, `"refetch"` reloads the subsets
that hold the row, `"sync"` waits for a sync event. An insert without a key gets a temporary one;
`db.post.renderKey(key)` stays stable when the server's key replaces it.

### Offline

```ts
const db = createDb(collections, {
  offline: { retryable: (response) => response.status !== 422 },
  persistence: { storage: localStorage, scope: userId, version: 1, networkTimeout: 5000 },
});
const post = db.post.insert(draft);
db.comment.insert(comment, { dependsOn: [post] });
```

`collection(schema, { key: "id", persist: false })` leaves a collection out of `persistence`, for a backend that keeps
its own copy on the device: its rows and subsets are never stored or restored, and `db.clear()` only drops them from
memory. The outbox still persists its writes.

### Infinite lists

```tsx
const { pages, hasNextPage, fetchNextPage, isFetchingNextPage } = useLiveInfiniteQuery(
  db.post.where((post) => eq(post.teamId, teamId)).orderBy((post) => post.createdAt, "desc"),
  { pageSize: 20 },
);
```

Needs `orderBy`. UI pages are independent of backend pages: held rows show at once, a cursor loader loads more backend
pages, a `limit`-only loader is sent window + 1. Outside React: `query.infinite({ pageSize })`. A refetch of a paginated
list reloads every loaded page from the first.

### Transactions

```ts
const db = createDb(collections, {
  transactions: { publish: { mutationFn: ({ id, mutations }) => publish.setPayload({ mutations, key: id }) } },
});
await db.transaction("publish", (tx) => {
  tx.post.update(1, { status: "published" });
  tx.notification.insert({ id: crypto.randomUUID(), postId: 1 });
});
await db.transaction((tx) => tx.post.update(1, { title: "A" })); // through each collection's mutate, in order
```

One optimistic layer, kept or reverted together. Inserts need their key. Named transactions replay from the outbox by
name. `onSuccess: "refetch"` on a named transaction reloads the lists holding its rows.

### Server-only operators

```ts
collection(PostSchema, { key: "id" }).load(searchPosts, {
  rows: (response) => response.results,
  where: { title: { search: (text: string) => ({ queryParams: { q: text } }) } },
});
db.post.where((post) => op("search", post.title, "tea"));
```

The loader must declare it, or the query does not compile. Its subset never answers other queries; inserts mark it
stale.

### Server rendering and devtools

```tsx
const db = createAppDb(); // per request on the server
await db.post.where((post) => eq(post.teamId, 1)).get();
const state = db.dehydrate();
const clientDb = createAppDb({ state }); // on the client
<DbProvider db={clientDb}>
  <App />
</DbProvider>; // components: const db = useDb<AppDb>()
DevtoolsPlugin({ appName: "App", dbs: [db] }); // HyperFlow DB page, from db.inspect() / db.onChange()
```

`db.inspect()` returns collections (row counts, optimistic layers, subsets), live queries with their plans and the
outbox. `db.inspect({ rows: true })` adds each collection's `data`: `{ key, server, current, pending }` per row, where
`server` is the confirmed row, `current` the row with pending writes applied and `pending` the unconfirmed writes over it.
It copies every row, so keep it for debugging; the devtools plugin turns it on.

Persistence and `dehydrate` store type-tagged JSON (Date, bigint, Map, Set survive); other types need `codecs`.

### Firestore

```ts
import { firestoreCollection } from "@hyper-fetch/firebase/db";

const Post = firestoreCollection(PostSchema, { client, socket, path: "posts", key: "id" });
```

`client` uses `FirebaseAdapter`, `socket` uses `FirebaseSocketsAdapter`, and `key` is a string field holding the
document id. Every operator except `or`/`not` and every `orderBy` is sent as a Firestore constraint, `onSnapshot` keeps
subsets live, and writes use `setDoc`/`updateDoc`/`deleteDoc` with Firestore's own local writes (no optimistic layer, no
outbox). Inserts need the key. Data from the server is validated against the schema; with `rowType<Row, Insert>()` in
place of the schema it is not, so malformed documents reach queries as stored.

### PostgREST, Supabase and Neon

```ts
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { postgrestCollection } from "@hyper-fetch/postgrest/db";

const client = createClient({ url: POSTGREST_URL }).setAdapter(PostgrestAdapter());
const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id", select: "*,author:users(*)" });
```

`client` must use `PostgrestAdapter()`. Every operator except `or`/`not`, every `orderBy` and `limit` is sent as a
PostgREST filter, reads by key batch into `in.(...)`, and writes return the stored row (`Prefer: return=representation`)
with the optimistic layer and outbox on. No syncs: PostgREST has no change stream. See the `hyper-fetch-postgrest`
skill.

### Supabase with Realtime

```ts
import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";
import { supabaseCollection } from "@hyper-fetch/supabase/db";

const socket = new Socket({ url: SUPABASE_URL, adapter: SupabaseSocketAdapter(supabase) });
const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
```

The PostgREST preset plus syncs on Realtime's `postgres_changes`: inserts, updates and deletes keep every list live,
and a reconnect reloads them. Lists that set a `stable` column with `eq` or `inArray` listen through a channel filtered
on it; declare only columns that never change. See the `hyper-fetch-supabase` skill.

### Convex

```ts
import { convexQueryCollection } from "@hyper-fetch/convex/db";

const Message = convexQueryCollection(MessageSchema, {
  query: sdk.messages.list.$listener, // from createConvexSdk(api, { client, socket })
  where: { channel: "channel" }, // row field: query function argument
  key: "_id",
}).mutate({
  insert: {
    request: sdk.messages.send.$mutation, // returns the stored document
    map: ({ channel, author, body }) => ({ payload: { channel, author, body } }),
  },
});
```

A snapshot sync over one Convex query function: each result replaces the rows of its arguments, so there is no loader.
Every required argument must be a `where` field, and queries set each with `eq`. Writes go through mutation functions on
the db's optimistic layer and outbox; one that does not return the written document needs `onSuccess: "sync"`. Convex
assigns `_id`, so the schema marks it optional and keyless inserts get a temporary key. See `hyper-fetch-convex`.

### TrailBase

```ts
import { TrailBaseSocketAdapter } from "@hyper-fetch/trailbase";
import { trailbaseCollection } from "@hyper-fetch/trailbase/db";

const socket = createSocketClient({ url: TRAILBASE_URL, adapter: TrailBaseSocketAdapter() });
const Todo = trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id" });
```

`client` uses the default fetch adapter and `api` is the record API's name. Every operator except `or`/`not` and every
`orderBy` is sent as TrailBase's `filter[...]`/`order` params, lists are keyset pages of `pageSize` (default 50), one
unfiltered subscription keeps subsets live and reloads them after a gap in the event sequence, and writes use the
optimistic layer and outbox, confirmed by the change event (`onSuccess: "sync"`). See the `hyper-fetch-trailbase` skill.

### REST resources and GraphQL

```ts
collection(PostSchema, { key: "id" }).resource(sdk.posts, { item: "$postId", list: { where: ["teamId"] } });

collection(PostSchema, { key: "id" }).load(getPosts, {
  ...relayConnection((response: PostsResponse) => response.posts),
  page: (after) => ({ payload: { after } }),
});
```

## Pitfalls

- A request used by both `useFetch` and a collection keeps two copies that do not update each other.
- `.local()` queries never load and never start syncs.
- A snapshot the server sends once on connect is missed by a `listen: "mounted"` sync: the query times out with a
  `SnapshotTimeoutError`. Use `listen: "always"`.
- Without `orderBy`, a new row never joins a paginated list that has more pages.
- In a paginated list, an insert (pending or saved) shows only when it sorts inside the loaded pages.
- `insert` of a key the db holds and `update` that changes the key resolve with an error and send nothing.
- Rows are frozen; copy before changing. `undefined` in an update leaves a field, `null` clears it.
- `findOne(key)` takes no `where`, `orderBy` or `limit`. Inserts in a transaction need their key.
- `findOne(key)` on a collection nothing loads by key (no `byKey` or `byKeys` loader, no snapshot sync that loads by
  key) reports an error, it does not read held rows. Use `findOne(key).local()` for that.
- `inArray` on a required filter sends one request, or opens one subscription, per value, and a one-to-many join onto
  such a collection does the same per parent row. Declare `inArray` on a list loader to send one request.
- An unservable query's compile error ends with `requiredFilters`, `paginatedLoader`, `serverOperator` or `keyLoader`.
- Failures go to `db.onError` with `type` `mutation`, `validation`, `load`, `sync`, `outbox`, `persistence` or
  `subscriber`; nothing throws.
- `db.clear()` clears every tab; responses to requests sent before it are never written.

## Generated collections

For a Postgres database (PostgREST, Supabase), `@hyper-fetch/cli` can write the row types and one preset collection per
table from the catalog: `reader: "postgres"` with `emit.collections` in `hyper-fetch.config.ts`. For TrailBase,
`reader: "trailbase"` does the same from the record APIs' schemas. The output is
`createCollections({ client, socket })`, used as `createDb(createCollections({ client, socket }))`. See the
`hyper-fetch-cli` skill.

## Testing

Mock requests with `request.setMock()` or at the network level. Collections run real requests, so any mock that answers
the loader's request works.
