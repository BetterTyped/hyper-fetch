# 0004 - Backend presets for `@hyper-fetch/db`: sync engines and reactive backends

- Status: proposed
- Date: 2026-12-13
- Area: `packages/db`, new packages `@hyper-fetch/postgrest`, `@hyper-fetch/supabase`, `@hyper-fetch/convex`,
  `@hyper-fetch/electric`, `@hyper-fetch/powersync`, `@hyper-fetch/rxdb` and `@hyper-fetch/trailbase`

API names in this record are working names. The rules behind them are the decision.

## Context

Two kinds of backend keep client data live, and apps pick one of them before they pick a client library:

- A **sync engine** keeps a copy of server data on the device, so reads are instant and work offline. ElectricSQL
  streams changes out of Postgres, and PowerSync and RxDB replicate a local database both ways. The engine handles
  replication. The app still needs a client layer for typed queries, live views and optimistic writes.
- A **reactive backend** serves queries and pushes their changes, with no local copy of its own. Convex pushes the new
  result of a query function whenever it changes. Supabase serves Postgres through PostgREST and streams row changes
  through Realtime. Firestore is the third, and the only one HyperFetch supports today. Neon serves Postgres through a
  Data API that uses PostgREST's query syntax, and owns Electric since August 2026.

TanStack DB ships the client layer with one collection type per backend. As of `@tanstack/db` 1.0 RC (December 2026)
these are Electric, PowerSync (over SQLite, and a direct variant without SQLite), RxDB, TrailBase and Convex, with
Supabase and Neon in progress, next to TanStack Query, localStorage, IndexedDB and local-only collections. It also has
first-party SQLite persistence for the browser (OPFS), React Native, Expo, Capacitor, Electron, Node and Tauri, and
durable offline transactions. The Electric team built TanStack DB with TanStack, so Electric is its reference backend.
Users compare HyperFetch with it on exactly this point: "the TanStack one has a bunch of local-first connectors".

`@hyper-fetch/db` (ADR 0002) already has the model those collection types are built on:

- Collections of complete rows, live queries, and a planner that answers from held rows.
- Syncs that apply `insert`, `update` and `delete` events, changes syncs that read many changes from one event, and
  snapshot syncs that load a collection from a stream alone.
- Mutations with an optimistic layer and an offline outbox, both of which a backend can turn off (`optimistic: false`,
  `outbox: false`) when it queues writes itself.
- Persistence under a scope, and an outbox replayed by one elected tab.
- One preset built from these pieces: `firestoreCollection` in `@hyper-fetch/firebase/db`. It is about 190 lines. It
  creates the requests and listeners on the user's Client and Socket, maps every operator to Firestore constraints,
  keeps subsets live with one changes sync, and writes with `optimistic: false` and `outbox: false`.

So a backend needs a preset, not a new db. Reactive backends need nothing more: their reads are loaders or snapshot
syncs, their change events are syncs, and their writes are requests. Reading the db's code against what the sync engines
do found four gaps:

1. **Persistence stores one blob per collection.** `DbStorage` is `getItem` / `setItem` with string values, and
   `Persistence.saveCollection` writes every server row and loaded subset of a collection under one key, in every tick
   in which one of its rows changed. That suits localStorage and a few hundred rows. Local-first collections hold tens
   of thousands, and one changed row rewrites all of them.
2. **Sync positions do not survive a restart.** `resumes: true` resumes a subscription after a reconnect, inside one
   session. Persistence stores rows and subsets, not where their syncs were. After a restart every restored subset is
   stale and loads again in full. An Electric `ShapeStream` resumes from the `offset` and `handle` it reached, passed
   back to its constructor, so a restart costs only the changes made since.
3. **Writes are confirmed per row.** `onSuccess: "sync"` keeps the optimistic layer until a sync event changes the row.
   Another user's change to the same row confirms it too early. Every Electric change message carries the ids of the
   Postgres transactions it came from (`headers.txids`). An API that returns `pg_current_xact_id()` from the write's
   transaction lets the client wait for that exact transaction, which is how TanStack DB's `awaitTxId` confirms writes.
4. **"Connector" is taken.** `@hyper-fetch/sockets` exports a `Connector` type, the part of a socket adapter that
   connects, listens and emits. Calling engine integrations connectors would give one word two meanings.

## Decision

Support each backend with a **collection preset**: a function, like `firestoreCollection`, that returns a `Collection`
declared for that backend. A preset builds only on what every collection can declare: loaders, syncs and mutations on
the user's Client and Socket, through adapters for the backend. The db gets four additions that are not specific to any
backend, one per gap above. Reactive backends use none of them.

### Reactive backend presets

```ts
import { supabaseCollection } from "@hyper-fetch/supabase/db";
import { convexQueryCollection } from "@hyper-fetch/convex/db";

const Post = supabaseCollection(PostSchema, {
  client,
  socket,
  table: "posts",
  key: "id",
  version: "updated_at",
  stable: ["team_id"],
});

const Message = convexQueryCollection(MessageSchema, {
  sdk,
  query: sdk.messages.list,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({ insert: { request: sdk.messages.send, map: (message) => ({ payload: message }) } });
```

| Backend         | Rows come from                       | Kept live by                 | Writes go to                        | Optimistic layer, outbox |
| --------------- | ------------------------------------ | ---------------------------- | ----------------------------------- | ------------------------ |
| PostgREST, Neon | PostgREST queries, as a loader       | nothing, or Electric on Neon | PostgREST `POST`, `PATCH`, `DELETE` | yes, yes                 |
| Supabase        | PostgREST queries, as a loader       | Realtime `postgres_changes`  | PostgREST, returning the rows       | yes, yes                 |
| Convex          | a query function, as a snapshot sync | the same subscription        | mutation functions                  | yes, yes                 |

- **PostgREST** filters map one to one onto the db's operators: `eq`, `gt`, `gte`, `lt` and `lte` to the operators of
  the same name in the query string, `inArray` to `in.(...)`, and `orderBy` to `order=field.asc,other.desc`, with ranges
  for pages. So a PostgREST loader serves almost every query on the server, the way the Firestore loader does, and never
  loads a broader subset to filter on the client. `or` and `not` run on the client, as they do for every backend today,
  although PostgREST could send them (see Open questions). Writes ask for the written rows back
  (`Prefer: return=representation`, or `.select()` in supabase-js), so a write needs no `onSuccess` and confirms with
  the row the server stored.
- One preset, `postgrestCollection` in `@hyper-fetch/postgrest`, runs on `PostgrestAdapter` and serves every PostgREST
  server: Supabase, Neon's Data API and self-hosted PostgREST. Authentication is the user's Client configuration, as for
  any request.
- **Supabase** adds Realtime to it. `supabaseCollection` in `@hyper-fetch/supabase/db` is the PostgREST preset plus
  syncs on `postgres_changes` events, read by a socket adapter over a supabase-js channel. INSERT, UPDATE and DELETE map
  to the db's three event types, with the rules phase 0 found in Realtime's source:
  - Realtime checks a channel's filter against the new row only (`realtime.apply_rls`), also with
    `REPLICA IDENTITY FULL`. An update that moves a row out of a filtered channel sends that channel nothing, so a
    filter on a field that can change would leave the row in subsets it no longer matches.
  - So a channel is filtered only on **stable fields**, which the collection declares never change after insert, such as
    `stable: ["team_id"]`. A subset's `eq` and `inArray` conditions on stable fields become the channel's filter. Every
    other condition runs on the client, which sees every update of the rows the channel covers, so a row that stops
    matching leaves the subset. A subset with no condition on a stable field uses one unfiltered channel for the table,
    shared by every such subset. Row level security still limits each user to the rows they may read.
  - An update is applied as an `update`, never as a complete row, because the new row leaves out unchanged TOASTed
    values. A row that moved into a subset arrives as an update the collection does not hold, and is loaded by key
    (`incomplete: "refetch"`).
  - A delete carries only the primary key unless the table has `REPLICA IDENTITY FULL`, which is all a delete sync
    needs. Realtime checks a delete against that old row, so a channel filtered on any other column never hears it
    (phase 2 found this on the local stack). Deletes therefore come on one unfiltered DELETE channel per table, and
    filtered channels hear only inserts and updates.
  - Realtime reads the WAL from a temporary slot and keeps no history, so events missed while disconnected are gone. A
    reconnect reloads the subsets the channel covers, the db's default for a sync without `resumes`.
- Supabase recommends Broadcast from the database above about 3,000 subscribers to the same changes, so the preset
  will accept a Broadcast topic instead (deferred by phase 2, see there). The app's trigger picks the topic and sends the old and new row, so it can tell the
  old topic that a row left. Private Broadcast channels can replay stored messages from a point in time, which makes
  that point a sync position once the db supports them (phase 4).
- **Neon** is reached two ways: through the PostgREST preset over its Data API, for requests, and through the Electric
  preset, for live data. Both read the same Postgres tables, so the same schema serves both.
- **Convex** has no tables to query from the client. A query function returns rows, and a subscription pushes its whole
  new result whenever it changes. That is a snapshot sync: its arguments are required `where` filters, as in
  `where: { channelId: "channelId" }`, every other condition and order runs on the held rows, and each push replaces the
  subset's rows. The socket adapter wraps `ConvexClient.onUpdate`. Writes call mutation functions through the client
  adapter. Convex's plain client has no optimistic updates and documents no durable offline queue, so the db's
  optimistic layer and outbox apply. A mutation that returns the written row needs no `onSuccess`, and one that does not
  uses `onSuccess: "sync"`, confirmed by the next push that changes the row.
- Paginated query functions are left out of the first release. Convex keeps a paginated query live with one subscription
  per page: the server pins where each page ends, and splits a page that grew too large into two new subscriptions.
  Outside React this is `ConvexClient.onPaginatedUpdate_experimental`, which Convex marks as a preview whose API may
  change, and whose callback receives the merged results of every loaded page. A snapshot sync has no pages, so serving
  it needs a snapshot sync that a query can widen with `fetchNextPage`. Until then, an infinite query over a Convex
  collection pages the rows its query function returned, on the client, as it does over any snapshot sync.
- `@hyper-fetch/convex` also gives Convex to apps that never use the db: its adapter and an SDK typed from Convex's
  generated `api` object, as `TrpcSchema` does for tRPC, so `useFetch` and `useListener` work on Convex functions.

### Sync engine presets

```ts
import { electricCollection } from "@hyper-fetch/electric/db";
import { powerSyncCollection } from "@hyper-fetch/powersync/db";

const Todo = electricCollection(TodoSchema, {
  socket: electricSocket,
  shape: { table: "todos" },
  key: "id",
}).mutate({
  insert: { request: createTodo, map: (todo) => ({ payload: todo }), confirm: (response) => response.data.txid },
});

const List = powerSyncCollection(ListSchema, {
  client: powerSyncClient,
  socket: powerSyncSocket,
  table: "lists",
  key: "id",
});

const db = createDb({ todo: Todo, list: List });
```

| Engine    | Rows come from                    | Kept live by           | Writes go to                                  | Optimistic layer, outbox | db persistence |
| --------- | --------------------------------- | ---------------------- | --------------------------------------------- | ------------------------ | -------------- |
| Electric  | a shape, as a snapshot sync       | the same shape stream  | the app's own API, through `.mutate()`        | yes, yes                 | yes            |
| PowerSync | the local SQLite, through queries | watched queries        | the local SQLite, uploaded by PowerSync       | no, no                   | no             |
| RxDB      | the local RxDB collection         | reactive queries       | the local RxDB collection, replicated by RxDB | no, no                   | no             |
| TrailBase | the record API, as a loader       | realtime subscriptions | the record API                                | yes, yes                 | yes            |

- **Electric** syncs reads only. Its docs say it "does not do write-path sync", and writes go through the app's own API.
  This is the case HyperFetch fits best. The shape is a snapshot sync, its stream is a changes sync, and writes are
  ordinary HyperFetch requests with the optimistic layer and the outbox. A write is confirmed when its transaction id
  arrives in the stream. The socket adapter wraps `ShapeStream` (HTTP long polling, or SSE with `liveSse`) and maps its
  control messages: `up-to-date` marks the subset live and caught up, and `must-refetch` replaces the subset's rows with
  the next snapshot. `move-out` events, sent for shapes with subqueries, release the rows they name.
- **PowerSync** and **RxDB** hold the data in a local database that they persist and replicate themselves. Their presets
  read it through a client adapter whose requests run local queries, and keep it live through a socket adapter on the
  engine's live queries: PowerSync's `query().differentialWatch()`, which reports added, updated and removed rows, and
  RxDB's `find().$`, which also emits for writes from other tabs and from replication. This mirrors the Firestore preset
  reading through `getDocs` and `onSnapshot`. Every operator maps to the local query language (SQL for PowerSync, Mango
  for RxDB), so every query is served by the engine, never by a broader subset. Writes go into the local database
  (`execute`, or RxDB's `insert`, `patch` and `remove`) with `optimistic: false` and `outbox: false`, because the engine
  shows them at once and uploads them through its own queue.
- The app connects PowerSync and RxDB replication itself, with the engine's own API. A preset never owns credentials or
  upload handlers, so a change there, such as PowerSync replacing `PowerSyncBackendConnector` with
  `connect({ authenticator, upload })`, does not touch it.
- **TrailBase** has no offline queue, so it gets the optimistic layer and the outbox like a REST backend. Its preset
  loads through the record API (`records(name).list`, `read`) and stays live through `subscribe`, whose events carry a
  sequence number. A gap in it, or a `Loss` status, refetches the subset. Its subscriptions are a streamed HTTP
  response, read by a small socket adapter.
- A collection whose engine persists its own data turns db persistence off (see Persistence per collection), so its rows
  are never stored twice.

Loaders and syncs stay requests and listeners even when they only query a local database. That keeps `setMock()`,
plugins, devtools and the planner's `explain()` working on them unchanged, at the cost of an adapter per engine.

### Packages

- One package per backend, each with an adapter at its main entry and its preset at a `/db` subpath, as
  `@hyper-fetch/firebase/db` does. `@hyper-fetch/db` and the backend's SDK are optional peer dependencies, so the
  adapter alone never loads the db.
- `@hyper-fetch/postgrest` needs no SDK. Its adapter is the core fetch adapter with one change, query params as
  `[name, value]` pairs (phase 1 found why). `@hyper-fetch/supabase` depends on it and adds the Realtime socket adapter.
- `@hyper-fetch/db` never depends on a backend.
- New packages go through the `publish-new-package` skill for the first npm publish and trusted publishing.

### 1. Row storage

```ts
createDb(collections, { persistence: { rows: indexedDbRows("app"), storage: localStorage, scope: userId } });
```

- A new optional storage for rows, beside `DbStorage`:
  `{ load(collection), write(collection, { put, delete }), clear(collection) }`. Persistence writes only the rows that
  changed since its last write, in the same tick batching it has today.
- `@hyper-fetch/db` ships one implementation, on IndexedDB. A SQLite one for React Native is left to a later change.
- Loaded subsets, sync positions and the outbox stay in `DbStorage`. They are small, and the outbox keeps its own format
  version and its rule that it is never cleared with the rows.
- Without `rows`, persistence works as it does today, so no existing app changes.

### 2. Persisted sync positions

- A sync can read a **sync position** from its events: an opaque value the adapter can resume the subscription from,
  such as an Electric offset and shape handle.
- Persistence stores the last applied position with the subset, in the same write as the subset's rows, so a position is
  never ahead of the rows stored with it.
- On restart, a subset with a position resumes from it instead of loading again. It shows its rows at once and counts as
  stale until the adapter reports it is caught up, the way a reconnected snapshot subset does today.
- When the server refuses the position, the subset loads again in full, as it does without one.

### 3. Write confirmation by token

- A mutation can read a **confirmation token** from its response, as `confirm: (response) => token`, and a sync can read
  the tokens an event carries, as `confirms: (event) => tokens`.
- With a token, `onSuccess: "sync"` keeps the optimistic layer until an event carries that token, not until any event
  changes the row. The Electric preset reads the tokens from `headers.txids`, and the app's API returns
  `pg_current_xact_id()::xid::text` from the write's transaction. The `syncTimeout` rules for `onSuccess: "sync"` stay
  as they are.
- Without them, confirmation works as it does today.

### 4. Persistence per collection

- A collection can opt out of persistence with `persist: false`. Presets for engines that persist their own data set it.
- Its rows and subsets are never stored or restored, and `db.clear()` leaves the engine's data to the engine.

### Order

Reactive backends first, because they need no change to the db and one PostgREST preset serves three backends. Then the
db additions, then the sync engines that need them. The Plan below has the phases.

## Consequences

### Positive

- HyperFetch answers "does it work with my backend" with a preset, and the comparison with TanStack DB becomes one of
  query planning and types instead of a list of integrations.
- Supabase and Neon users get live queries whose filters run on the server, from one PostgREST notation.
- Convex users get optimistic writes and an offline outbox on any client, not only in React.
- Electric users get typed live queries over shapes and offline writes through their own API, with the outbox, which
  Electric leaves to the app.
- Row storage, sync positions and confirmation tokens help collections without an engine too: a socket that can resume
  from an event id keeps its subsets across restarts, and a backend that returns a version or transaction id confirms
  writes exactly.
- Each engine's package can be listed on that engine's integrations page, which is how such libraries are found.

### Negative

- Seven packages to maintain against SDKs that change on their own schedule. A breaking SDK release breaks a preset
  until it is updated.
- Every backend needs a running service in CI, and the matrix grows with each one.
- Supabase Realtime and Convex subscriptions do not replay events missed while disconnected, as far as their docs say,
  so a reconnect reloads the subsets they cover. That is the db's default for syncs without `resumes`.
- Presets for local engines route local queries through requests and listeners. That costs an adapter per engine and a
  hop per query that a direct read would not pay. The benchmark in ADR 0002 has to show the hop stays under a frame.
- Two persistence paths, the blob and row storage, until the blob is removed at a major release.

## Rejected alternatives

- **Calling them connectors.** The word already names the socket adapter's connection in `@hyper-fetch/sockets`.
- **A sync interface of its own in the db,** such as TanStack DB's `begin`, `write`, `commit` and `markReady`. Changes
  syncs and snapshot syncs already are that interface, and a second one would give the planner two paths for the same
  thing.
- **Presets inside `@hyper-fetch/db`.** The db would depend on every backend's SDK.
- **A Supabase preset over supabase-js queries.** Its query builder is PostgREST in another form. Building on PostgREST
  itself serves Neon and self-hosted PostgREST with the same code, and keeps requests visible to devtools and mocks.
- **Reading local engines directly, without requests and listeners.** It saves a hop, but loses mocking, plugins and
  devtools, and the planner would need a second kind of source.
- **The outbox for PowerSync and RxDB writes.** Both engines queue and upload writes themselves, and a second queue
  would send them twice.
- **Persisting rows per key in `DbStorage`,** one `setItem` per row. localStorage has no transactions, so a crash
  between keys would leave rows and their subsets out of step.

## Plan

Status of the plan: phases 0, 1 and 2 are done. The spikes of phase 0 were answered from the source of Supabase Realtime
and convex-js (December 2026) and from the db's own `normalize`, not from running stacks. Each package phase confirms
its answer in its real-backend job.

Each phase ends in something that ships on its own: a package on npm, or a release of `@hyper-fetch/db`. A phase starts
once the phases it depends on have merged. Phases without a dependency between them can run at the same time.

| Phase | Ships                                   | Depends on | Changes the db |
| ----- | --------------------------------------- | ---------- | -------------- |
| 0     | Decisions written into this record      | -          | no             |
| 1     | `@hyper-fetch/postgrest`                | 0          | no             |
| 2     | `@hyper-fetch/supabase`                 | 1          | yes            |
| 3     | `@hyper-fetch/convex`                   | 0          | no             |
| 4     | Row storage, positions, tokens, opt-out | -          | yes            |
| 5     | `@hyper-fetch/electric`                 | 4          | no             |
| 6     | `@hyper-fetch/powersync`                | 4          | no             |
| 7     | `@hyper-fetch/rxdb`                     | 4          | no             |
| 8     | `@hyper-fetch/trailbase`                | -          | no             |

### What every package phase delivers

A package is done when it has all of these, in the pull request that adds it:

- The package, with its adapter at the main entry and its preset at `/db`, and TSDoc on every export.
- Unit specs that run the preset's mapping on mocked requests and listeners (`setMock()`), in the `tests` job.
- Specs against the real backend, started locally in a CI job of its own, as `firebase-tests` starts the Firestore
  emulator. They are left out of `nx affected`, like the Firebase specs, and the job joins the jobs `release` waits for.
- A strictness spec for the preset's types, and its declarations in the db's type benchmark, within the budget.
- A page in `documentation/docs/db/`, like `firestore.mdx`, and an adapter page in `documentation/docs/integrations/`
  when the adapter is useful without the db.
- An example in `examples/db/<backend>` with its page in `documentation/examples`, passing `pnpm test:examples`. An
  example that needs a hosted backend reads its URL and keys from the environment, and its README says how to get them.
- A public skill in `skills/hyper-fetch-<backend>`, and the `hyper-fetch-db` skill updated to name the preset.
- Its terms in `CONTEXT.md`, and the first npm publish and trusted publishing through the `publish-new-package` skill.

### Phase 0: spikes

Done. Each answer is written into the Decision and the phases above and below:

1. **Supabase Realtime and rows that leave a filter.** `realtime.apply_rls` checks a channel's filter against the new
   row only, for every update, with any replica identity. A row that leaves a filter sends that channel nothing. So
   channels are filtered on stable fields only (see Reactive backend presets), and the real-backend job of phase 2 pins
   this behavior with a spec.
2. **Convex paginated queries.** One subscription per page, end cursors pinned by the server, and page splits. The only
   client for it outside React is experimental, so paginated query functions wait for a widening snapshot sync and are
   left out of the first release (see Reactive backend presets and Open questions).
3. **PostgREST embedded resources.** `normalize` and joins already cover them. The preset takes `select` as a string,
   does not parse it into types, and validates data from the server when it is given (see phase 1).

### Phase 1: `@hyper-fetch/postgrest`

- `postgrestCollection(schema, { client, table, key, version?, select?, compare?, gcTime? })` on `PostgrestAdapter`. A
  list loader with the notation above and `limit` for pages, reads by keys batched into `id=in.(1,2)`, and inserts,
  updates and deletes that send `Prefer: return=representation` and read the stored rows from the response.
- `PostgrestAdapter` is the fetch adapter with query params as `[name, value]` pairs. The db merges a loader's request
  patches key by key, so `likes=gte.3` and `likes=lt.8`, or two `orderBy` fields, would replace each other in a query
  params object. A list of pairs adds up instead, keeps every repeated name and joins the `order` entries. Changing how
  the db merges patches would change every collection, so the fix lives in the adapter, and the preset refuses a client
  without it.
- The notation matches the client's semantics: `eq` on `null` is `is.null`, a list with `null` becomes
  `or=(field.is.null,field.in.(...))`, strings in lists are quoted, and `orderBy` sends `nullsfirst` ascending and
  `nullslast` descending, because the db orders `null` first. Text still orders by the database's collation, so the
  documentation asks for `COLLATE "C"` or `compare` on sorted text columns.
- `select` defaults to the row's columns. It accepts embedded resources, such as `select=*,author:users(*)`, and the
  string is not parsed into types: the schema describes the row, embedded fields included, and a preset given a `select`
  validates data from the server, because nothing else checks the string against the schema. Embedded rows reach their
  own collections through `normalize`, as the rows of a GraphQL document do, and stay a field of the row as ADR 0002
  decided. Without embedding, a join loads the related rows through their collection's `byKeys` loader, in one
  `id=in.(...)` request per list, which is what the documentation shows first. Filters and orders on embedded resources
  are not supported.
- No socket and no syncs: PostgREST has no change stream. Collections stay current through refetches, mutations and
  ingests, or through the Supabase and Electric presets.
- The specs run on a PostgREST fake in memory in the `tests` job, and the same specs run against Postgres 17 and
  PostgREST in Docker in their own job, so the fake cannot drift from the real server. They passed on PostgREST 12.2 and
  16.8.
- One run against a Neon project's Data API before the first release, done by hand and recorded in the pull request,
  because CI has no Neon account.

### Phase 2: `@hyper-fetch/supabase`

- A socket adapter over a supabase-js client the app creates, so authentication and the connection stay the app's. A
  listener's topic is the table and its payload the filter. The subscription counts as confirmed when the channel
  reports it subscribed.
- `supabaseCollection`: the PostgREST preset plus a changes sync on a channel filtered by the subset's conditions on
  stable fields, or one unfiltered channel per table, and a `broadcast` option that listens to a Broadcast topic
  instead. Its real-backend specs move a row out of a subset through a field that is not stable and into a subset the
  collection does not hold, and pin Realtime's behavior for a row whose stable field changes anyway: the old channel
  hears nothing.
- The real-backend job starts the Supabase CLI stack.
- The adapter page links from the existing `supabase-auth` integration page, so one Supabase app finds both.

Done. What the phase found, where it differs from the plan above:

- **Deletes on one channel.** A filtered channel never hears a delete without `REPLICA IDENTITY FULL` (see the
  Decision), so each table has one unfiltered DELETE channel, and the filtered channels listen to INSERT and UPDATE.
- **One condition per channel.** Realtime 2.x reads several comma-separated conditions and quoted values, but older
  servers read one. The preset sends the first `eq` on a stable field, or else the first `inArray` of up to 100 plain
  values, and checks every other condition on the client. Values with spaces, commas, quotes or brackets fall back to
  the table's channel.
- **Rows loaded by key.** With `select`, the row Realtime sends is not the row the collection reads, so inserts and
  updates load the row by key. So does a row over Realtime's size limit, which arrives with `errors` and without its
  large fields.
- **The db changed.** A paginated list owns only the rows it loaded or a sync inserted, and a row loaded by key for an
  incomplete update never reached it, so a row that moved into a list stayed out. `fetchByKey` now tells the lists about
  the loaded row like an inserted one (`fix(db)`, with a regression test).
- **The adapter takes any Realtime client.** `SupabaseRealtimeClient` is structural: `channel()` and `removeChannel()`
  with the channel's `on()` and `subscribe()`. A `SupabaseClient`, a `RealtimeClient` or a fake fits, so the package
  imports nothing from supabase-js and lists it as an optional peer.
- **Subscriptions.** Channels pass `postgres_changes_options: { wait: true }`, so `SUBSCRIBED` means the server streams
  the changes. The server refuses a table outside the `supabase_realtime` publication after about 5 seconds with
  `CHANNEL_ERROR` and a `cause`; that ends the listener with a `SupabaseSubscriptionError`. Any other failure, timeout
  or close after the start is a lost connection, and the socket reconnects every channel.
- **Rows read by key alone** stay current through the lists that hold them. A channel per key would cost one Realtime
  subscription per open detail view.
- **No type benchmark entry.** The preset returns `postgrestCollection`'s collection type unchanged, and the db's type
  budget fixture cannot import packages that depend on the db. Its strictness spec is `supabase.types.spec.ts`.
- **Broadcast is deferred.** It needs a trigger the app writes in its database, private channels with policies on
  `realtime.messages`, and the sync positions of phase 4 before its replay helps. `postgres_changes` serves apps below
  Supabase's 3,000-subscriber guidance. A later minor release adds the `broadcast` option.
- The real-backend job runs the specs against the Supabase CLI 3.6.0 stack (Postgres 17.12, PostgREST 16.7, Realtime
  2.190) with only the database, REST and Realtime services. They pin the rules above: a row leaving through a field
  that is not stable, a row moving into a list, deletes in filtered lists, and a row whose stable field changes anyway
  staying in its old list.

### Phase 3: `@hyper-fetch/convex`

- A client adapter for query, mutation and action functions, a socket adapter over `ConvexClient.onUpdate`, and an SDK
  typed from Convex's generated `api` object, so `useFetch`, `useSubmit` and `useListener` work on Convex functions
  without the db.
- `convexQueryCollection`: a snapshot sync over one query function, its arguments as required filters, and mutations
  through mutation functions with the optimistic layer and the outbox.
- The real-backend job starts Convex's self-hosted backend from its Docker image (`ghcr.io/convex/convex-backend`),
  generates an admin key with the image's script and deploys the test functions with the Convex CLI, so CI needs no
  Convex account.

### Phase 4: db additions

Four pull requests to `@hyper-fetch/db`, each with TSDoc, the db pages and the `hyper-fetch-db` skill updated, and the
db's coverage kept at 100%:

1. `persist: false` per collection. The smallest, and the one PowerSync and RxDB need.
2. Confirmation tokens: `confirm` on mutations and `confirms` on syncs, with specs for a token that arrives before the
   response, after it, and never (`syncTimeout`).
3. Sync positions: reading a position from events, storing it in the same write as the subset's rows, and resuming from
   it on restart. The model tests from ADR 0002 gain restarts at random points, checked against the oracle.
4. Row storage: the interface, `indexedDbRows`, and persistence that writes only changed rows. A benchmark with 50,000
   rows compares one changed row on the blob and on row storage, and the result goes into the db's benchmark suite.

### Phase 5: `@hyper-fetch/electric`

- Starts with the spike on shapes per query (see Open questions), measured on 100,000 rows. Its answer is written into
  this record before the preset's options are fixed.
- A socket adapter over `ShapeStream` that maps control messages and `move-out` events and reads `offset` and `handle`
  as the sync position. `electricCollection` with the shape as a snapshot sync and transaction ids as confirmation
  tokens.
- The example is an app with a small Hono API for writes that returns `pg_current_xact_id()`, so it shows the whole
  write path.
- The real-backend job starts Postgres with logical replication and Electric in Docker.

### Phases 6 to 8: PowerSync, RxDB and TrailBase

- PowerSync and RxDB: a client adapter that runs local queries, a socket adapter on the engine's live queries, and a
  preset with `persist: false` and writes that skip the optimistic layer and the outbox. Their specs run the engine's
  local database in the test process, and the real-backend job adds the sync service for uploads and downloads.
- TrailBase: a preset over the record API on the fetch adapter, and a socket adapter over its subscription stream that
  refetches on a gap in the sequence numbers. The real-backend job starts TrailBase in Docker.

## Open questions

- **A HyperFetch collection for TanStack DB.** A `hyperFetchCollectionOptions` for `@tanstack/db` would bring HyperFetch
  requests, retries, the offline queue and every adapter to TanStack DB users. It is cheap and reaches users who already
  chose TanStack DB, but it is a second way to use HyperFetch with a client store, next to `@hyper-fetch/db`. Decide
  before the Electric preset ships, because both would be announced to the same people.
- **Electric shapes per query.** A preset can keep one shape per collection and filter on the client, map the query's
  conditions to a shape's `where` and open a shape per subset, as Firestore opens a listener per subset, or keep one
  shape and load each subset with `requestSnapshot`, which Electric added for on-demand loading. The first loads
  everything, the second creates a shape on the server for every distinct query, and the third needs the shape's change
  log to cover rows no subset has loaded yet. The spike measures all three.
- **Sending `or` and `not` to PostgREST.** PostgREST has `or=(...)` and `not.` filters, so a PostgREST loader could
  serve them on the server. The db runs both on the client for every backend today, so sending them needs the planner to
  accept a loader that declares them.
- **SQLite row storage for React Native,** and whether it belongs in the db or in a package of its own.
- **A snapshot sync a query can widen.** Convex's paginated queries need it: `fetchNextPage` asks the sync for more, and
  the sync keeps every loaded page live. Decide when `onPaginatedUpdate_experimental` leaves preview, or when a second
  backend needs the same thing.
- **Other backends** with the same shape, to add without another record: PocketBase (record API and realtime, like
  TrailBase), Appwrite (databases and realtime), InstantDB and Turso.
