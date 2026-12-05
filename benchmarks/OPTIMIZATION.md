# Making HyperFetch the fastest

What the benchmarks found, why, and the order to fix it in. Every item names the chart that shows the gap, the code that
causes it, the change, and the command that proves the change worked.

Numbers come from the run stored in `results/`. Timings were taken on a busy machine, so read them as ratios; counts,
sizes and profile shares do not depend on the load.

In short: the types are the strong side (first in every chart where the API types come from zod, and the fastest
autocomplete and hover of any typed client), the HTTP adapter sits in the middle of the HTTP clients, and the data layer
and the hooks are behind TanStack Query and SWR in almost every timing. Items 1, 2 and 5 below are most of that gap.

## Where HyperFetch stands

Every chart of the last run, from `pnpm standings`. The place is among the rows of the same kind: a stack built on axios
is placed among the stacks built on axios, the axios adapter against axios, and plain `fetch` is left out.

| Chart                            | What                                                                             | HyperFetch     | Place  | Against the best other library                        |
| -------------------------------- | -------------------------------------------------------------------------------- | -------------- | ------ | ----------------------------------------------------- |
| `runtime-overhead-get`           | Cost of one GET request (HTTP adapter)                                           | 21 µs          | 3 of 5 | 2.5× behind ofetch (8.4 µs)                           |
| `runtime-overhead-post`          | Cost of one POST with a JSON body (HTTP adapter)                                 | 22.2 µs        | 3 of 5 | 2.5× behind ofetch (8.9 µs)                           |
| `runtime-overhead-list`          | Reading a 100 item list (HTTP adapter)                                           | 185.6 µs       | 1 of 5 | level with wretch (189.5 µs)                          |
| `runtime-network-get`            | Sequential GET requests per second (HTTP adapter)                                | 9,880 req/s    | 3 of 6 | 1.3× behind ofetch (13,121 req/s)                     |
| `runtime-network-get`            | Sequential GET requests per second (axios adapter)                               | 4,120 req/s    | 2 of 2 | 1.8× behind axios (7,442 req/s)                       |
| `runtime-network-burst`          | 200 requests in flight at once (HTTP adapter)                                    | 13.4 ms        | 4 of 6 | 1.4× behind ofetch (9.8 ms)                           |
| `runtime-network-burst`          | 200 requests in flight at once (axios adapter)                                   | 27.6 ms        | 2 of 2 | 1.5× behind axios (18.3 ms)                           |
| `startup-load-rest`              | Import and set up the client (with fetch)                                        | 23.1 ms        | 1 of 3 | **leads** TanStack Query with fetch (28.8 ms) by 1.2× |
| `startup-load-rest`              | Import and set up the client (with axios)                                        | 142.6 ms       | 2 of 2 | level with TanStack Query with axios (136.9 ms)       |
| `startup-first-request-rest`     | Import to first response (with fetch)                                            | 49.3 ms        | 1 of 3 | level with TanStack Query with fetch (50.3 ms)        |
| `startup-first-request-rest`     | Import to first response (with axios)                                            | 157.1 ms       | 2 of 2 | 1.1× behind TanStack Query with axios (148.1 ms)      |
| `startup-load-graphql`           | Import and set up the client (GraphQL adapter)                                   | 97 ms          | 3 of 4 | 7.7× behind urql document cache (12.6 ms)             |
| `startup-first-request-graphql`  | Import to first response (GraphQL adapter)                                       | 127.1 ms       | 3 of 4 | 3.6× behind urql document cache (34.9 ms)             |
| `data-dedup-requests`            | 1000 reads of one resource at once                                               | 1 request      | 1 of 5 | level with TanStack Query with fetch (1 request)      |
| `data-dedup-requests`            | 1000 reads of one resource at once (GraphQL adapter)                             | 1,000 requests | 5 of 5 | 1000× behind TanStack Query with fetch (1 request)    |
| `data-request-rest`              | Cost of one request                                                              | 55.73 µs       | 2 of 3 | 3.8× behind TanStack Query with fetch (14.82 µs)      |
| `data-burst-rest`                | 200 different requests at once                                                   | 13.1 ms        | 2 of 3 | 3.8× behind TanStack Query with fetch (3.5 ms)        |
| `data-dedup-time-rest`           | Time to answer 1000 identical reads                                              | 41.9 ms        | 3 of 3 | 18× behind TanStack Query with fetch (2.3 ms)         |
| `data-cache-read-rest`           | Reading data that is already cached                                              | 1.7 µs         | 2 of 3 | 1.9× behind TanStack Query with fetch (0.88 µs)       |
| `data-cache-write-rest`          | Writing a response into the cache                                                | 2.37 µs        | 2 of 3 | 2.4× behind TanStack Query with fetch (0.99 µs)       |
| `memory-per-entry-rest`          | Heap kept per cached response                                                    | 2.72 KB        | 3 of 3 | 1.2× behind TanStack Query with fetch (2.33 KB)       |
| `memory-footprint-rest`          | Heap used once the library is loaded (with fetch)                                | 1.16 MB        | 1 of 3 | level with TanStack Query with fetch (1.2 MB)         |
| `memory-footprint-rest`          | Heap used once the library is loaded (with axios)                                | 5.73 MB        | 1 of 2 | level with TanStack Query with axios (5.98 MB)        |
| `data-request-graphql`           | Cost of one request (GraphQL adapter)                                            | 84.39 µs       | 2 of 3 | 2.6× behind urql (33.02 µs)                           |
| `data-burst-graphql`             | 200 different requests at once (GraphQL adapter)                                 | 18.7 ms        | 2 of 3 | 1.5× behind urql (12.4 ms)                            |
| `data-dedup-time-graphql`        | Time to answer 1000 identical reads (GraphQL adapter)                            | 506 ms         | 3 of 3 | 90× behind urql (5.6 ms)                              |
| `data-cache-read-graphql`        | Reading data that is already cached (GraphQL adapter)                            | 14.07 µs       | 3 of 3 | 4.3× behind urql (3.27 µs)                            |
| `data-cache-write-graphql`       | Writing a response into the cache (GraphQL adapter)                              | 15.93 µs       | 1 of 2 | **leads** Apollo Client (27.82 µs) by 1.7×            |
| `memory-per-entry-graphql`       | Heap kept per cached response (GraphQL adapter)                                  | 3.24 KB        | 2 of 3 | 1.6× behind urql (1.97 KB)                            |
| `memory-footprint-graphql`       | Heap used once the library is loaded (GraphQL adapter)                           | 4.48 MB        | 3 of 4 | 13× behind urql document cache (0.35 MB)              |
| `react-requests-shared`          | Requests for 1000 components                                                     | 1 request      | 1 of 6 | level with TanStack Query with fetch (1 request)      |
| `react-requests-shared`          | Requests for 1000 components (GraphQL adapter)                                   | 1 request      | 1 of 6 | level with TanStack Query with fetch (1 request)      |
| `react-renders`                  | Renders per component                                                            | 2              | 1 of 6 | level with TanStack Query with fetch (2)              |
| `react-renders`                  | Renders per component (GraphQL adapter)                                          | 2              | 1 of 6 | level with TanStack Query with fetch (2)              |
| `react-mount-shared-rest`        | 1000 components, one resource                                                    | 106 ms         | 4 of 4 | 2.6× behind SWR with fetch (41.2 ms)                  |
| `react-mount-distinct-rest`      | 1000 components, 1000 resources                                                  | 301 ms         | 3 of 4 | 1.7× behind SWR with fetch (176 ms)                   |
| `react-remount-rest`             | Coming back to a cached screen                                                   | 15 ms          | 4 of 4 | 2.4× behind TanStack Query with fetch (6.3 ms)        |
| `react-refetch-shared-rest`      | Refetching 1000 subscribers                                                      | 28.7 ms        | 4 of 4 | 3.1× behind TanStack Query with fetch (9.2 ms)        |
| `react-refetch-distinct-rest`    | Refetching 1000 queries                                                          | 195 ms         | 3 of 4 | 1.5× behind SWR with fetch (130 ms)                   |
| `react-cache-write-rest`         | Pushing new data to the screen                                                   | 25.4 ms        | 4 of 4 | 4.1× behind TanStack Query with fetch (6.2 ms)        |
| `react-unmount-rest`             | Unmounting 1000 components                                                       | 33 ms          | 4 of 4 | 9.2× behind SWR with fetch (3.6 ms)                   |
| `react-mount-shared-graphql`     | 1000 components, one resource (GraphQL adapter)                                  | 127 ms         | 2 of 3 | 2.0× behind urql (63.9 ms)                            |
| `react-mount-distinct-graphql`   | 1000 components, 1000 resources (GraphQL adapter)                                | 325 ms         | 2 of 3 | 1.7× behind urql (192 ms)                             |
| `react-remount-graphql`          | Coming back to a cached screen (GraphQL adapter)                                 | 30.2 ms        | 3 of 3 | 3.6× behind urql (8.3 ms)                             |
| `react-refetch-shared-graphql`   | Refetching 1000 subscribers (GraphQL adapter)                                    | 315 ms         | 2 of 3 | 17× behind urql (18.1 ms)                             |
| `react-refetch-distinct-graphql` | Refetching 1000 queries (GraphQL adapter)                                        | 216 ms         | 2 of 3 | 1.3× behind urql (170 ms)                             |
| `react-cache-write-graphql`      | Pushing new data to the screen (GraphQL adapter)                                 | 31.4 ms        | 1 of 2 | **leads** Apollo Client (34.4 ms) by 1.1×             |
| `react-unmount-graphql`          | Unmounting 1000 components (GraphQL adapter)                                     | 28.9 ms        | 3 of 3 | 9.6× behind Apollo Client (3 ms)                      |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createRequest)                   | 950 ms         | 2 of 4 | level with tRPC typed validators (910 ms)             |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createSdk)                       | 1.1 s          | 2 of 4 | 1.2× behind tRPC typed validators (910 ms)            |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createRequest)          | 421k           | 2 of 4 | 1.2× behind tRPC typed validators (348k)              |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createSdk)              | 522k           | 2 of 4 | 1.5× behind tRPC typed validators (348k)              |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createRequest)                 | 74.5 ms        | 1 of 4 | **leads** tRPC typed validators (487 ms) by 6.5×      |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createSdk)                     | 86.8 ms        | 1 of 4 | **leads** tRPC typed validators (487 ms) by 5.6×      |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createRequest)                | 951 ms         | 2 of 4 | 1.3× behind tRPC typed validators (743 ms)            |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createSdk)                    | 976 ms         | 2 of 4 | 1.3× behind tRPC typed validators (743 ms)            |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createSdk)                                   | 224 MB         | 2 of 4 | 1.2× behind tRPC typed validators (183 MB)            |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createRequest)                               | 224 MB         | 2 of 4 | 1.2× behind tRPC typed validators (183 MB)            |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createRequest)                            | 1.75 s         | 2 of 4 | 1.1× behind tRPC typed validators (1.57 s)            |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createSdk)                                | 1.77 s         | 2 of 4 | 1.1× behind tRPC typed validators (1.57 s)            |
| `types-hover-declared`           | Hover with 1000 endpoints (createRequest)                                        | 77.3 ms        | 1 of 4 | **leads** openapi-fetch paths type (135 ms) by 1.7×   |
| `types-hover-declared`           | Hover with 1000 endpoints (createSdk)                                            | 87 ms          | 1 of 4 | **leads** openapi-fetch paths type (135 ms) by 1.5×   |
| `types-check-zod`                | Check time as the API grows, at 1000 endpoints (createRequest, z.infer)          | 1.31 s         | 1 of 4 | **leads** oRPC zod inputs (2.47 s) by 1.9×            |
| `types-instantiations-zod`       | Type instantiations as the API grows, at 1000 endpoints (createRequest, z.infer) | 631k           | 1 of 4 | **leads** oRPC zod inputs (1.53M) by 2.4×             |
| `types-completion-zod`           | Autocomplete as the API grows, at 1000 endpoints (createRequest, z.infer)        | 81.1 ms        | 1 of 4 | **leads** oRPC zod inputs (1.87 s) by 23×             |
| `types-diagnostics-zod`          | Red squiggles as the API grows, at 1000 endpoints (createRequest, z.infer)       | 1.33 s         | 1 of 4 | **leads** oRPC zod inputs (2.45 s) by 1.8×            |
| `types-memory-zod`               | Compiler memory for 1000 endpoints (createRequest, z.infer)                      | 279 MB         | 1 of 4 | **leads** tRPC zod inputs (557 MB) by 2.0×            |
| `types-editor-load-zod`          | Opening a file of a 1000 endpoint API (createRequest, z.infer)                   | 2.21 s         | 1 of 4 | **leads** oRPC zod inputs (3.37 s) by 1.5×            |
| `types-hover-zod`                | Hover with 1000 endpoints (createRequest, z.infer)                               | 84.3 ms        | 1 of 4 | **leads** oRPC zod inputs (1.89 s) by 22×             |
| `bundle-data`                    | Data layer in the bundle, without React (with fetch)                             | 22.9 KB        | 2 of 3 | 2.9× behind TanStack Query with fetch (7.8 KB)        |
| `bundle-data`                    | Data layer in the bundle, without React (with axios)                             | 44.9 KB        | 2 of 2 | 1.5× behind TanStack Query with axios (29.4 KB)       |
| `bundle-react`                   | React data fetching stack in the bundle (with fetch)                             | 30.1 KB        | 3 of 4 | 4.3× behind SWR with fetch (7 KB)                     |
| `bundle-react`                   | React data fetching stack in the bundle (with axios)                             | 52.2 KB        | 3 of 3 | 1.8× behind SWR with axios (28.6 KB)                  |
| `bundle-react-graphql`           | React data fetching over GraphQL in the bundle (GraphQL adapter)                 | 46.9 KB        | 3 of 4 | 4.2× behind urql document cache (11.1 KB)             |
| `bundle-graphql`                 | GraphQL client in the bundle (GraphQL adapter)                                   | 39.4 KB        | 3 of 4 | 4.0× behind urql document cache (9.8 KB)              |

## The causes, by how much they cost

### 1. The emitter does work proportional to the listeners it already has

**Shows in:** `react-mount-shared-rest`, `react-unmount-rest`, `data-dedup-time-rest`, `data-burst-rest`.

`packages/core/src/utils/emitter.utils.ts` wraps the `events` polyfill. Three things make it slow:

- `on` and `off` call `super.listeners(event).length` to report the listener count. `listeners()` copies the whole
  array, so adding the 1000th listener of a key copies 999 entries.
- `removeListener` in the polyfill scans the array for the function to remove.
- `emit` copies the listeners again, builds a `params` array, and creates a closure and a `params.slice(1)` per
  listener.

Subscribing N listeners to one key is therefore O(N²). `pnpm exec tsx src/profile/emitter.ts`, same behavior on a `Map`
of `Set`s:

| Listeners on one key | Today   | Map of Sets | Ratio |
| -------------------- | ------- | ----------- | ----- |
| 100                  | 0.08 ms | 0.03 ms     | 2.6×  |
| 1,000                | 2.7 ms  | 0.16 ms     | 18×   |
| 10,000               | 242 ms  | 1.4 ms      | 173×  |

This is not only the "many components read one request" case. Every `useFetch` subscribes to the focus, blur and online
events of the app manager, and those are three keys shared by every hook on the page. 1000 hooks on 1000 different
requests still put 1000 listeners on each of them.

In the profiles: `unwrapListeners` alone is 11% of a shared mount, `removeListener` is the top HyperFetch function of an
unmount, and the emitter is about half of the time of 1000 deduplicated sends.

The polyfill also prints a "possible memory leak" warning once a key passes the `setMaxListeners(1000)` limit, which
1001 hooks on a page do.

**Change:** replace the `events` dependency with a small emitter on `Map<string, Set<listener>>`: O(1) add and remove,
`listenerCount` without a copy, an early return when nobody listens. Keep `onListener`, `onEmit` and the "every listener
runs even if one throws" rule. It also removes the CommonJS polyfill from the bundle (item 6).

`EventEmitter` is exported and the `emitter` fields are public, so the methods people may call on them (`on`, `off`,
`once`, `emit`, `listenerCount`, `removeAllListeners`, `setMaxListeners`) stay.

**Expect:** unmount and shared mount close most of their gap, deduplicated sends drop by about half. **Verify:**
`pnpm bench react data`, `pnpm exec tsx src/profile/react.ts hyper-fetch unmount`.

### 2. One request emits 44 events, and 37 of them reach nobody

**Shows in:** `data-request-rest`, `data-request-graphql`, `data-burst-rest`, `react-mount-distinct-rest`.

`pnpm exec tsx src/profile/events.ts`, per `send()`:

| Per request         | Count |
| ------------------- | ----- |
| Listeners added     | 7     |
| Listeners removed   | 7     |
| Events emitted      | 44    |
| Events nobody hears | 37    |
| Timers created      | 2     |

Every lifecycle step is emitted three times (by request id, by query key, and for everyone), and progress is emitted
twice per direction even for a request with no body. Each emit builds its event name from a template string and its
payload object before the emitter finds out there is no listener.

**Change:** in `getRequestManagerEvents`, `getDispatcherEvents` and `getCacheEvents`, ask the emitter for the listener
count first and skip building the name and payload when it is zero. Build the three event names of a request once, not
per emit. Subscribe `send()` to progress events only when the caller passed a progress callback.

**Expect:** with item 1, the emitter share of a request (about a fifth of the 56 µs) mostly disappears. **Verify:**
`pnpm bench internals data`, `pnpm exec tsx src/profile/events.ts`.

### 3. An `Error` is constructed for every response

**Shows in:** every request path. 2 to 4% of the time of a request in each profile.

`packages/core/src/dispatcher/dispatcher.ts:848` compares the response error with `getErrorMessage("abort").message`.
`getErrorMessage` builds a new `AbortError`, and constructing an `Error` captures a stack trace.

**Change:** compare against a constant, or check the error by name. No behavior change. **Verify:**
`pnpm exec tsx src/profile/profile.ts send` no longer lists `AbortError`.

### 4. Logging is paid for when logging is off

**Shows in:** `data-cache-write-rest`, `data-request-rest`.

`logger.debug({ title, type, extra: { … } })` allocates its argument and the `extra` object at each of the 31 call sites
on the request and cache path, and `logger.manager.ts:54` spreads it into a third object before `log` checks
`client.debug`.

**Change:** return from `debug`, `info`, `warning` and `error` before the spread when the client is not in debug mode.
For the call sites in hot loops, guard the call itself so the argument is never built. **Verify:**
`pnpm bench internals` (`cache.set`, `cache.update`, `send`).

### 5. `useFetch` repeats setup work on every render

**Shows in:** `react-mount-shared-rest`, `react-mount-distinct-rest`, `react-remount-rest`, `react-cache-write-rest`.

`pnpm exec tsx src/profile/react.ts hyper-fetch shared`: HyperFetch's own code is 49% of the mount (core 26%, react
23%), React itself 20%. `useFetch` is the second hottest function by self time. In
`packages/react/src/hooks/use-fetch/use-fetch.hooks.ts`, each render:

- serializes the whole request: `JSON.stringify(request.toJSON(), keyReplacer)` (line 105),
- merges three option objects key by key with `Object.entries` (line 99),
- calls `loggerManager.initialize(client, "useFetch")`, because the argument of `useRef` is evaluated every render (line
  120),
- sets up two debounces and a throttle, whether or not `bounce` or `refresh` is used.

Each mounted hook also holds about 13 subscriptions: three app events, three cache events and seven request events.
TanStack Query holds one observer per hook.

**Change:**

- Requests are immutable: compute the key once per request instance and keep it on the instance.
- Merge the options only when `options` or the provider config changes.
- Create the logger lazily, once.
- Subscribe to upload, download, request start and response start only when the matching callback is registered.
- Subscribe to focus, blur and online once per client and fan out to the hooks that asked for them.

**Expect:** the largest share of the remaining mount gap after item 1. **Verify:** `pnpm bench react`,
`pnpm exec tsx src/profile/react.ts hyper-fetch shared`.

### 6. Nothing in core can be tree-shaken

**Shows in:** `bundle-data`, `bundle-react`, `bundle-react-graphql`, `bundle-graphql`, `startup-load-rest`.

`pnpm exec tsx src/suites/bundle/whatif.ts`:

| App imports          | Minified | Gzip    |
| -------------------- | -------- | ------- |
| Only the `Time` enum | 27.1 KB  | 9.0 KB  |
| `createClient`       | 79.1 KB  | 22.8 KB |
| One request          | 79.2 KB  | 22.9 KB |
| `useFetch`           | 99.2 KB  | 29.1 KB |

The published `10.7.1` packages give the same numbers as this checkout, and bundlephobia reports core alone at 92.4 KB
minified and 26.5 KB gzipped. Where the 102.7 KB of the `useFetch` + `useSubmit` app goes before compression, bundled
from source so every file is counted on its own:

| Part                                            | Minified |
| ----------------------------------------------- | -------- |
| `core` dispatcher                               | 15.1 KB  |
| `core` request                                  | 13.7 KB  |
| `react` helpers (request events, tracked state) | 11.1 KB  |
| `react` hooks (`useFetch`, `useSubmit`)         | 10.1 KB  |
| `core` managers (request events, app, logger)   | 9.4 KB   |
| `core` adapter                                  | 9.0 KB   |
| `core` cache                                    | 7.3 KB   |
| `core` client                                   | 6.3 KB   |
| `events` polyfill                               | 6.0 KB   |
| `core` optimistic updates, unused by this app   | 5.8 KB   |
| `core` fetch adapter                            | 3.9 KB   |
| `core` mocker, unused by this app               | 1.1 KB   |

Three causes:

- Core ships as one pre-bundled file. Marking the package side-effect free changes none of the numbers above, because a
  bundler can drop files, not parts of one.
- An app that imports one constant still gets the `events` polyfill, `Request`, `OptimisticOperation` and the error
  classes: classes whose field initializers the bundler cannot prove pure.
- `Client` wires the dispatchers, cache, optimistic updates, infinite queries, SDK, mocker and plugins in its
  constructor, so `createClient` reaches everything.

**Change, in order of effort:**

1. Drop `events` (item 1).
2. Build with preserved modules and add `"sideEffects": false`, so unused files fall away.
3. Move what a plain client does not need out of the `Client` constructor path: the mocker, the SDK builder, optimistic
   operations and infinite queries load when they are first used through their own entry points.

Step 3 changes how features are reached, so it needs a design discussion before any code.

**Verify:** `pnpm bench bundle`, `pnpm exec tsx src/suites/bundle/whatif.ts`.

### 7. The GraphQL adapter sends every duplicate and parses the query on every read

**Shows in:** `data-dedup-requests`, `data-dedup-time-graphql`, `data-cache-read-graphql`, `bundle-graphql`.

- 1000 identical `send()` calls of one query in one tick make 1000 requests (1000 `useFetch` hooks share one, because
  hooks deduplicate on their own). The HTTP adapter turns deduplication on for safe methods in `setRequestDefaults`; the
  GraphQL adapter sets no defaults.
- A cached read costs about eight times what a REST read costs (14.1 µs against 1.7 µs).
  `pnpm exec tsx src/profile/profile.ts graphql-cache-first`: 48% of it is the `graphql` parser and lexer. The endpoint
  of a request is the printed query string, and the key mappers call `parseDocument` on it
  (`packages/adapter-graphql/src/adapter/adapter.utils.ts:130`) to find the operation name each time a request is cloned
  or its keys are computed.
- `print` and `parse` from `graphql` are most of the adapter's bundle: 43.1 KB of the 136.7 KB minified, next to 5.8 KB
  for the adapter itself.
- An app that only sends queries still ships 6.5 KB of `@hyper-fetch/sockets`. The subscription adapter imports
  `SocketAdapter` and `defaultShouldReconnect`, and the single-file build keeps what one export of the package needs
  (item 6).

**Change:** deduplicate queries by default (not mutations), and keep the operation name and type found for a query
string in a `Map` keyed by the string, so a query is parsed once. Finding the operation name of a string does not need a
full parser, which would let the adapter stop importing `parse`.

The default is a behavior change for GraphQL users, so it ships as a `fix` with a line in the docs.

**Verify:** `pnpm bench data bundle --only=hyper-fetch-graphql,apollo,urql`,
`pnpm exec tsx src/profile/profile.ts graphql-cache-first`.

### 8. The cache keeps a timer per entry

**Shows in:** `data-cache-write-rest`, and as a Node process that never exits.

`cache.ts:381` `scheduleGarbageCollector` clears and creates a `setTimeout` on every write of a key. 1000 cached entries
are 1000 pending timers, and none is `unref`'d: a Node script that cached anything stays alive until the cache time runs
out. The benchmark children hung on exactly this until they were made to exit explicitly.

**Change:** keep one timer for the entry that expires next and reschedule it when that changes, and `unref` it where the
runtime has `unref`. The never-exiting process is a bug on its own and gets a regression test.

**Verify:** `pnpm bench internals data`, and a spec that a script exits after a cached request.

### 9. A deduplicated caller does all the work of a new request

**Shows in:** `data-dedup-time-rest`.

When a matching request is already in flight, `send()` still clones the request, generates an id, subscribes seven
listeners and goes through the dispatcher before it joins. After item 1 this is what is left of the gap.

**Change:** check the dispatcher for an in-flight request of the same query key first and resolve from its response.
**Verify:** `pnpm exec tsx src/profile/profile.ts dedup`.

### 10. The axios adapter always asks axios for progress

**Shows in:** `runtime-network-get`, `runtime-network-burst`.

Over real HTTP the axios adapter does 4,120 requests a second where axios alone does 7,442, and settles 200 parallel
requests in 27.6 ms against 18.3 ms. Two causes:

- `packages/adapter-axios/src/adapter/adapter.ts` passes `onUploadProgress` and `onDownloadProgress` on every request.
  With `onDownloadProgress` set, axios pipes the response through a transform stream that counts bytes and throttles
  events. That alone takes axios from about 7,500 to about 5,800 requests a second on the same server.
- The rest is the adapter lifecycle that every HyperFetch adapter pays (item 2): the fetch-based HTTP adapter loses the
  same quarter against plain `fetch` (9,880 against 13,075).

**Change:** pass the two progress options only when something listens for progress, which item 2 already has to find
out. **Verify:** `pnpm bench runtime --only=hyper-fetch-axios,axios`.

## Order of work

| Phase | Items       | Kind of change                                | Commit type |
| ----- | ----------- | --------------------------------------------- | ----------- |
| 1     | 3, 4, 2, 10 | Internal, no API or behavior change           | `perf`      |
| 2     | 1           | New emitter, same public methods              | `perf`      |
| 3     | 5, 9        | Hook and dispatcher internals                 | `perf`      |
| 4     | 8, 7        | Fixes a bug each, 7 changes a default         | `fix`       |
| 5     | 6           | Build output and package layout, needs an ADR | `perf`      |

After each phase: `pnpm bench internals` for the direct effect, then the suites named under the item, then
`pnpm render`.

## Not a speed problem, found on the way

- **No one-call cache insert.** `client.cache.set` wants a whole response with timestamps and flags, and
  `client.cache.update` only changes an entry that exists. Seeding the cache from a server response takes a helper
  (`src/shared/hf-cache.ts`), where TanStack Query has `setQueryData`.
- **No leak, but the heap of a page creeps.** Over 100 000 requests in Node the heap levels off (107 KB of growth across
  the last 80 000). Over 60 remounts of 500 components it grows by about 200 KB, twice what TanStack Query leaves, in
  steps. That is about 7 bytes a mount and under the limit of the leak check; worth a heap snapshot diff when the hooks
  are reworked for item 5.
- **Reading a body through the stream reader is not slower** than `response.json()` in Node
  (`pnpm exec tsx src/profile/body-read.ts`), so the adapter's progress support costs nothing there.
