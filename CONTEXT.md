# Glossary

Canonical HyperFetch terms. Use them exactly in code, types, tests, docs and messages. When a new concept appears, add
one line here in the same change.

## Requests

- **Client**: the central configuration object. Owns the adapter, cache, dispatchers and managers, and creates requests.
- **Request**: an immutable description of one endpoint call. Setters return a clone, except the mock setters.
- **Variant**: a request made from another one, its **origin**, by changing only its params, query params or payload. It
  remembers its origin, so hooks tell two variants apart by those three values instead of serializing them whole.
- **SDK**: a typed proxy created with `createSdk(client)` that builds requests from property paths.
- **Adapter**: the pluggable transport that performs a request, for example the HTTP, Axios, GraphQL, oRPC or Firebase
  adapter.
- **Base request defaults**: the request defaults an adapter brings, set with `adapter.setBaseRequestDefaults()`, such
  as deduplicating safe reads. The app's own defaults, set with `adapter.setRequestDefaults()`, go on top of them, and
  the options of a request win over both.
- **Procedure**: a typed remote function of an RPC router such as oRPC. Its path is the endpoint and its input is the
  payload.
- **Convex function**: a query, mutation or action of a Convex deployment. Its path in Convex's generated `api` is the
  endpoint or listener topic, its kind is the request method and its arguments are the payload. A query function is
  also a listener, whose events are its whole result each time it changes.
- **MCP resource**: a document of an MCP server, read by its URI with `resources/read`. In a resource template, each
  `{name}` variable is a request param written `:name`.
- **MCP revision**: the version of the MCP spec a call speaks, sent as `MCP-Protocol-Version`. `@hyper-fetch/mcp` speaks
  only the stateless `2026-07-28` revision, one `POST` per call with no session.
- **Listen request**: the `subscriptions/listen` request of MCP, answered with an event stream of notifications. All
  listeners of an `McpSocketAdapter` share one; when they change, a new one replaces it after its acknowledgement.
- **Input required**: an MCP result that asks for more input, such as a confirmation, before the server answers
  (`resultType: "input_required"`). It resolves as an error of kind `input_required`.
- **Response**: the object `send()` resolves with: `data`, `error`, `status`, `success`, `extra`, `requestTimestamp` and
  `responseTimestamp`.
- **Typed endpoint**: an endpoint that carries its response and payload types in the `__apiType` decoration, like a
  `TypedDocumentNode`. `createRequest` reads them when its generics leave them out.
- **Persisted query**: a GraphQL request that sends the SHA-256 hash of its query instead of the text
  (`persistedQueries`), and the full query only when the server does not know the hash yet.
- **Error policy**: what a GraphQL response with both `data` and `errors` resolves to (`errorPolicy`): a failure
  (`"none"`) or a success with partial data and the errors in `extra.errors` (`"all"`).
- **Mapper**: a function that transforms a request before sending or a response after receiving.
- **Params encoder**: the adapter's function that encodes each param value before it replaces its `:name` segment, set
  with `adapter.setParamsEncoder()`. The HTTP adapters use `encodeParamValue`, so a value stays one path segment.
- **Mock**: a handler attached with `request.setMock()` that replaces the adapter for that request instance.
- **SDK schema**: the nested type `createSdk` reads, with `$method` keys holding a `Request`. `HonoSchema` in
  `@hyper-fetch/hono` derives one from a Hono app type, and `ElysiaSchema` in `@hyper-fetch/elysia` from an
  Elysia app type.
- **SDK schema builder**: a `SdkSchemaBuilder` a schema hands to `createSdk` with `SdkSchemaWithBuilder`. `createSdk` sets
  its `client` and reads its `schema`, so the requests are built once with the SDK's client instead of being rebuilt.
  `TrpcSchema` and `OrpcSchema` use one.

## Execution

- **Dispatcher**: runs requests from queues and applies concurrency, cancelation, deduplication and retries. A client
  has a `fetchDispatcher` and a `submitDispatcher`.
- **Queue**: the ordered requests a dispatcher holds under one `queryKey`.
- **Deduplication**: sharing one in-flight call between identical requests (`deduplicate`).
- **Cancelable**: a request that aborts the previous call with the same `queryKey` when sent again (`cancelable`).
- **Queued**: a request that runs one at a time in order (`queued`).
- **Offline**: a request kept in the queue and resumed when the connection returns (`offline`).
- **Signal**: an `AbortSignal` given to `send()` or `exec()` that aborts only that call through its abort controller.
- **throwOnError**: the request option that makes `send()` and `exec()` reject with the error of a failed response.
- **Retry**: another attempt the dispatcher schedules after a failed one (`retry`, `retryTime`, `retryOnError`). `retry`
  is a number or a function `({ attempt, response }) => boolean`, with `attempt` counted from 0. Each scheduled retry
  emits the retry event (`onRetry`) with its number, counted from 1, and its delay. A retry waiting for its delay is
  sent right away when the app goes online or gets the focus back, with the same attempt count.
- **Final response**: the last response of a request, after which nothing sends it again (`details.isFinal`). It is not
  final while a retry is scheduled, while an `offline` request waits for the network, while the request is paused or
  when the page unloads. A final failure emits the failed event (`onRequestFailed`) once.
- **Abort reason**: the optional value given to an abort (`request.abort(reason)`, `abortAll(reason)` or a signal's
  reason). It is the `cause` of the `AbortError` and the `reason` of the abort event.

## Keys

- **`cacheKey`**: identifies a cached response.
- **`queryKey`**: identifies the dispatcher queue a request joins.
- **`abortKey`**: identifies the group of requests aborted together.

## Cache

- **Cache**: stores responses by `cacheKey`, with optional persistent storage.
- **`staleTime`**: how long cached data counts as fresh.
- **`cacheTime`**: how long cached data is kept once nothing uses it. It counts from the response or from the moment
  the last observer stops, whichever is later.
- **Observer**: a consumer, such as a mounted `useFetch`, that marks a cache entry as used with `cache.observe()`.
  Observed entries are never garbage collected.
- **Invalidation**: marking cached data stale with `cache.invalidate()` so consumers refetch it.

## Managers and extensions

- **RequestManager**: emits request lifecycle events and tracks abort controllers.
- **AppManager**: tracks focus and online state.
- **LoggerManager**: creates the loggers used across a client.
- **Plugin**: hooks into the request, cache, dispatcher and adapter lifecycle.

## Realtime

- **Socket**: the realtime counterpart of Client, in `@hyper-fetch/sockets`.
- **Listener**: a typed subscription to a topic.
- **Subscription payload**: data a Listener sends to start a server-side subscription, set with `setPayload`, for
  example a tRPC subscription input or the variables of a GraphQL subscription. Listeners of one topic with different payloads are separate subscriptions.
- **Subscription**: one server-side stream started for a topic and a payload, such as a tRPC subscription procedure, a
  GraphQL subscription or an oRPC event iterator. Listeners with an equal payload share it; the last one to stop ends it on the server. Adapters
  with `confirmsSubscriptions` report when the server started it and when it ended it, finished or failed.
- **Event id**: the id of a subscription event (`tracked()` in tRPC, `withEventMeta` in oRPC, `id:` in SSE), sent back
  when a subscription restarts so the server can resume after it.
- **Typed document**: a GraphQL document decorated with its result and variables types through `__apiType`, as
  graphql-codegen (`TypedDocumentNode`) and gql.tada make them. As a request `endpoint` or a listener `document` option it
  types the response and the payload without generics.
- **graphql-transport-ws**: the GraphQL over WebSocket protocol of the `graphql-ws` library, spoken by
  `GraphqlWsAdapter`. A connection is ready once the server acknowledged `connection_init`.
- **Emitter**: a typed event sender for a topic.
- **SocketAdapter**: the realtime transport, for example WebSocket or SSE.
- **Reconnection engine**: `createReconnectingConnection`, the connection lifecycle every socket adapter shares - attempts,
  the connection timeout, backoff with jitter, the retry policy and the network and focus signals. Adapters only open
  transports and report them `ready`, `lost` or `interrupted`.
- **Outage**: the reconnection attempts between losing a connection and having one that stayed up for `minUptime`.
  `reconnect` limits the attempts of one outage, `reconnectDelay` receives the attempt number and time within it.
- **Sequence number**: the position of an event in one subscription, counted from 1, such as `seq` in TrailBase's
  change events. A gap means events were lost, and since TrailBase keeps no history, the adapter reconnects so the data
  loads again.

## Database (proposed, `@hyper-fetch/db`, see ADR 0002)

- **Collection**: a typed set of complete rows defined by a schema and a key, the source of truth for data read through
  the db. Components query it directly, as in `db.post.where(...)`.
- **Loader**: a request a collection loads complete rows through, with the filters it can send and how its response maps
  to rows.
- **Sync**: a listener whose `insert`, `update` or `delete` events change collection rows within the filters it covers.
  A changes sync (`syncChanges`) reads several changes from one event, such as a Firestore snapshot.
- **Server row**: the row as the server last wrote it, without pending writes. A sync's `row` mapping reads it with
  `get`, to build a row from the stored one.
- **Sync error**: the error a server ended a sync's subscription with. The query keeps its rows, turns stale and shows
  the error next to them until the subscription starts again.
- **Snapshot sync**: a sync whose events carry every row of its filters (`type: "snapshot"`, or `snapshot` on a changes
  sync). It serves queries like a loader, without a request, so a collection can load from a socket alone. It listens
  while a query uses it (`listen: "mounted"`) or from `createDb` on (`listen: "always"`).
- **Ingest**: writing the rows of another request's response into a collection, without making it a loader.
- **Link**: two collections declared to hold the same records in different shapes, such as `post` and `postSummary`. A
  write or optimistic change to one changes the fields the other has.
- **Normalize**: writing the rows nested in a collection's rows into another collection, such as a post's author into
  `user`.
- **Join**: adding to each query result the row of another collection whose key a field holds, as a left join.
- **Notation**: how a loader or sync sends operators to its backend, such as `likes_gt=10` or a Firestore `where`.
- **Server-only operator**: an operator such as `op("search", ...)` that the loader must send and the client never
  evaluates.
- **Infinite query**: a window over an ordered query, widened page by page with `fetchNextPage`, from `query.infinite()`
  or `useLiveInfiniteQuery`.
- **Transaction**: writes grouped into one optimistic layer with `db.transaction`. A named transaction sends them
  through one `mutationFn` declared in `createDb`.
- **Dehydrated state**: the server rows and loaded subsets `db.dehydrate()` returns for server rendering, passed back as
  `createDb(collections, { state })`.
- **Plan**: how the db serves a query: answered from held rows, or through a loader or a snapshot sync, with the syncs
  that keep it live.
  `query.explain()` returns it.
- **Required filter**: a filter a loader or snapshot sync cannot work without, such as `teamId` in
  `/teams/:teamId/posts`. A query sets it with `eq` or `inArray`.
- **Split query**: a query that sets a required filter with `inArray` on a loader or snapshot sync that takes one value
  at a time. It is served by one loaded subset per value, each shared with the queries that ask for that value alone.
- **Comparison**: a collection's `compare` for one field, which orders values the client would order differently from
  the backend, such as decimals sent as strings.
- **Operator**: a helper such as `eq` or `gt` that builds a filter expression. Loaders map it to their backend's
  notation, and the db evaluates it on the rows it holds.
- **Live query**: a query over a collection whose result stays current as the collection changes.
- **Loaded subset**: the rows one loader or snapshot sync returned for one filter, order and range. It owns those rows
  until released, `gcTime` after the last query stopped using it.
- **Outbox**: the persisted, ordered transactions written offline and replayed when the connection returns.
- **Persistence opt-out**: a collection declared with `persist: false`, whose rows and loaded subsets the db never
  stores or restores, because its backend keeps its own copy on the device.
- **Pending write**: a write the server has not confirmed yet. Queries see it as an optimistic layer over its row, and
  it waits in the outbox until it is sent.
- **Inspected row**: one row as `db.inspect({ rows: true })` shows it: the server row, the current row with pending
  writes applied, and those pending writes.
- **Collection preset**: a function that returns a collection fully declared for one backend, such as
  `firestoreCollection` or `trailbaseCollection`. Not a "connector", which is the socket adapter's connection in `@hyper-fetch/sockets`.
- **Sync engine** (proposed, ADR 0004): a service that keeps a local copy of server data current, such as ElectricSQL,
  PowerSync or RxDB. HyperFetch supports one through a collection preset.
- **Stable field**: a field a collection declares never changes after insert, such as `team_id`, with
  `supabaseCollection`'s `stable` option. The Supabase preset filters Realtime channels only on stable fields, because
  Realtime never tells a channel that a row left its filter.
- **Reactive backend** (proposed, ADR 0004): a backend that serves queries and pushes their changes without a local
  copy, such as Convex, Supabase or Firestore. HyperFetch supports one through a collection preset.
- **Sync position** (proposed, ADR 0004): an opaque value read from a sync's events, such as an Electric offset, that
  the adapter can resume a subscription from. Persisted with its subset, so a restart resumes instead of loading again.
- **Confirmation token** (proposed, ADR 0004): a value a write's response and a later sync event both carry, such as a
  Postgres transaction id, so `onSuccess: "sync"` confirms that write and not any change of its row.
- **Row storage** (proposed, ADR 0004): persistence that stores and updates rows one by one, such as on IndexedDB,
  instead of one serialized value per collection.
- **PostgREST pair**: one query parameter as `[name, value]`, such as `["likes", "gte.3"]`. `PostgrestAdapter` writes a
  list of pairs with every repeated name kept, because PostgREST applies each filter on a column.
- **Embedded resource**: rows of another table that PostgREST returns inside a row, named in `select`, such as
  `author:users(*)`. `postgrestCollection` reads them and leaves them out of writes; `normalize` stores them.
- **Record API**: a TrailBase endpoint over one table or view, `/api/records/v1/<name>`, named in TrailBase's config.
  `trailbaseCollection` takes its name as `api`, and the socket adapter's topic starts with it.
- **Keyset page**: a page that starts after the last loaded row in the query's order, sent as conditions on the ordered
  fields and the key instead of an offset, so rows added meanwhile are never skipped or repeated.
- **Database change**: one row's insert, update or delete as Supabase Realtime sends it (`postgres_changes`), typed as
  `SupabaseChange<Row>`. `SupabaseSocketAdapter` delivers them to listeners whose topic is the table.
- **Realtime channel**: one Supabase Realtime subscription to a table's database changes, with one event and at most one
  filter. Listeners with the same table, schema, event and filter share one.

## Codegen (proposed, ADRs 0005 to 0007)

- **API model**: the plain data every schema reader produces and every emitter reads: operations, channels and models as
  JSON Schema 2020-12.
- **Reader**: turns one kind of document into the API model, such as `openapi`, `swagger`, `asyncapi` or `mcp`. The
  `postgres` reader reads a database's catalog instead of a document, the `postgrest` reader PostgREST's root document,
  and the `trailbase` reader the schemas of a TrailBase server's record APIs.
- **Emitter**: turns the API model into one generated file, such as the SDK, the mocks or the db collections.
- **Generated mocks**: the `<name>.mocks.ts` the mocks emitter writes next to an SDK: one success mock per operation
  and one error mock per documented error status with a schema, as an SDK configuration map that calls `setMock()`.
  Values are literals from the schema's examples, or generated with a seed taken from the operation id.
- **Source** (codegen): where an SDK entry reads its schema. A local source is a path, which the Vite plugin
  (`@hyper-fetch/plugin-vite`) watches. A remote source is a URL, fetched once when Vite starts or again at the
  plugin's `refresh` interval.
- **Resource** (codegen): a path whose `GET P/{param}` returns one object, from which a collection is generated with
  `.resource()`.
- **Generated collections**: the `<name>.db.ts` the collections emitter writes next to an SDK: `createCollections(sdk)`,
  one `@hyper-fetch/db` collection per resource, validated by the generated schemas of `<name>.schemas.ts`, or typed
  with `rowType<T>()` when `collections.validate` is false. Resources or lists it cannot derive are reported as
  skipped, with the reason.
- **Perspective**: which side an AsyncAPI document describes. By default the server, so its `send` operations become
  client listeners.
- **Breaking change**: a schema change `hyper-fetch diff` reports because existing SDK calls stop compiling or stop
  matching the server, such as a removed operation or a new required field.
- **SDK path**: an operation's keys in the SDK joined with dots, `pet.$petId.$get`. It keys SDK configuration maps,
  and `hyper-fetch diff` reports changes by it, as `sdk.pet.$petId.$get`.
- **Registry manifest**: a registry entry for `hyper-fetch add`: a pinned, integrity-checked document URL and generator
  overrides, never generated code.
- **Registry index**: `registry/index.json`, the list of entries `hyper-fetch add` offers and the docs show, built from
  the manifests by `registry/scripts/build-index.mjs`.
- **Integrity**: the `sha256-<base64>` hash of a schema's text pinned in a manifest or a config entry. Generation stops,
  writing nothing, when the text differs.
- **MCP tool**: a named operation of an MCP server, called as a request whose payload is its `arguments`.
- **MCP snapshot**: the committed `<name>.mcp.json` copy of a server's tool and resource lists that an MCP SDK was
  generated from.
- **Table model** (ADR 0008): a database table in the API model: its name, its key, and its `Row`, `Insert` and
  `Update` types, read by the `postgres`, `postgrest` or `trailbase` reader.
- **Preset emitter** (ADR 0008): the emitter that writes one collection per table with a backend's collection preset,
  such as `supabaseCollection`, taking the table and key from the schema and every other option from the config.
- **Skip reason** (codegen): why a table got types but no collection, such as a view, a primary key of two columns, or a
  TrailBase record API, whose schema does not mark the key. `hyper-fetch generate` prints it, and the config can fill
  in what is missing.
- **Insert type**: the type a collection's `insert` accepts, the second type of `rowType<Row, Insert>()` or a schema's
  input type. Columns with defaults are optional in it.
- **Row type**: `rowType<Row, Insert>()` from `@hyper-fetch/db`, which declares a collection's rows and insert type
  without a schema, so nothing is validated. `collection` and every collection preset take one in place of a schema.
- **Generated schema** (ADRs 0005 and 0008): a dependency-free Standard Schema object the generator writes for a
  collection's rows, with a printed `validate`. Generated collections use one by default; `validate: false` writes
  `rowType` instead.

## Tooling

- **HyperFlow**: the desktop devtools app in `packages/hyper-flow`.
- **DevtoolsPlugin**: the plugin in `@hyper-fetch/plugin-devtools` that streams a client's events to HyperFlow and
  applies the changes HyperFlow sends back.
- **Inspector tab**: a part of a HyperFlow inspector, such as Response or Timing. Each kind of inspector opens the next
  row on the tab picked last, and HyperFlow keeps the choice between restarts.
- **Mirror client**: the client HyperFlow keeps for each connected application. It replays that application's events and
  presents them with the application's adapter, but never sends requests.
- **Observer**: a subscription of the user's application to a `cacheKey`'s data or a `queryKey`'s loading state or
  queue, one for each mounted `useFetch`, `useSubmit`, `useCache` or `useQueue`. The mirror client has none, so
  DevtoolsPlugin reports their counts to HyperFlow.
