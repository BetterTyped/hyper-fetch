# Making HyperFetch the fastest

What the benchmarks found, what the first round of work changed, and what is still behind. Every open item names the
chart that shows the gap, the code that causes it, and the command that proves a change worked.

Numbers come from the run stored in `results/` (`ROUNDS=5`). Timings were taken on a busy machine, so read them as
ratios; counts, sizes and profile shares do not depend on the load.

In short: the types are the strong side (first in every chart where the API types come from zod, and the fastest
autocomplete and hover of any typed client). The first round, built on one rule, **a feature costs nothing until it is
used**, halved the cost of a request, put the GraphQL adapter ahead of urql and Apollo Client on cached reads and on a
burst of requests, and brought the hooks from 1.5 to 9 times behind the fastest library to 1.3 to 2.9 times behind. No
feature was removed. TanStack Query and SWR still lead the REST data layer and the hooks, and the bundle is still three
to four times theirs.

## What the first round changed

The run before the work against the run after it, for the charts that moved. Charts that are not listed stayed within
5%, or only moved with the load of the machine (the timings of the type checker: its instantiation counts and memory are
identical).

| Chart                          | What                                          | Before         | After       | Change | Best other library now      |
| ------------------------------ | --------------------------------------------- | -------------- | ----------- | ------ | --------------------------- |
| `runtime-overhead-get`         | Cost of one GET request (HTTP adapter)        | 21 µs          | 14.8 µs     | 1.4×   | ofetch, 8 µs                |
| `runtime-network-get`          | Sequential GET requests (axios adapter)       | 4,120 req/s    | 6,975 req/s | 1.7×   | axios, 7,497 req/s          |
| `runtime-network-burst`        | 200 requests in flight (HTTP adapter)         | 13.4 ms        | 11.1 ms     | 1.2×   | ofetch, 8.9 ms              |
| `runtime-network-burst`        | 200 requests in flight (axios adapter)        | 27.6 ms        | 17.8 ms     | 1.6×   | axios, 16.1 ms              |
| `data-request-rest`            | Cost of one request                           | 55.73 µs       | 25.5 µs     | 2.2×   | TanStack Query, 14.27 µs    |
| `data-burst-rest`              | 200 different requests at once                | 13.1 ms        | 5.6 ms      | 2.3×   | TanStack Query, 3.2 ms      |
| `data-dedup-time-rest`         | Time to answer 1000 identical reads           | 41.9 ms        | 7.5 ms      | 5.6×   | TanStack Query, 1.9 ms      |
| `data-cache-read-rest`         | Reading data that is already cached           | 1.7 µs         | 1.14 µs     | 1.5×   | TanStack Query, 0.81 µs     |
| `data-cache-write-rest`        | Writing a response into the cache             | 2.37 µs        | 1.17 µs     | 2.0×   | TanStack Query, 0.91 µs     |
| `memory-footprint-rest`        | Heap used once the library is loaded          | 1.16 MB        | 0.9 MB      | 1.3×   | TanStack Query, 1.2 MB      |
| `data-dedup-requests`          | 1000 reads of one resource (GraphQL)          | 1,000 requests | 1 request   | 1000×  | 1 request                   |
| `data-request-graphql`         | Cost of one request (GraphQL)                 | 84.39 µs       | 33.08 µs    | 2.6×   | urql, 30.26 µs              |
| `data-burst-graphql`           | 200 different requests at once (GraphQL)      | 18.7 ms        | 7.6 ms      | 2.5×   | urql, 11 ms                 |
| `data-dedup-time-graphql`      | Time to answer 1000 identical reads (GraphQL) | 506 ms         | 9.5 ms      | 53×    | urql, 4.5 ms                |
| `data-cache-read-graphql`      | Reading cached data (GraphQL)                 | 14.07 µs       | 1.3 µs      | 11×    | urql, 3.09 µs               |
| `data-cache-write-graphql`     | Writing a response into the cache (GraphQL)   | 15.93 µs       | 1.49 µs     | 11×    | Apollo Client, 27.19 µs     |
| `react-mount-shared-rest`      | 1000 components, one resource                 | 106 ms         | 64.5 ms     | 1.6×   | SWR, 39.8 ms                |
| `react-mount-distinct-rest`    | 1000 components, 1000 resources               | 301 ms         | 237 ms      | 1.3×   | SWR, 170 ms                 |
| `react-remount-rest`           | Coming back to a cached screen                | 15 ms          | 10.8 ms     | 1.4×   | TanStack Query, 6.3 ms      |
| `react-refetch-shared-rest`    | Refetching 1000 subscribers                   | 28.7 ms        | 23.6 ms     | 1.2×   | TanStack Query, 8.2 ms      |
| `react-cache-write-rest`       | Pushing new data to the screen                | 25.4 ms        | 12.5 ms     | 2.0×   | TanStack Query, 6.3 ms      |
| `react-unmount-rest`           | Unmounting 1000 components                    | 33 ms          | 5.5 ms      | 6.0×   | SWR, 3.7 ms                 |
| `react-mount-shared-graphql`   | 1000 components, one resource (GraphQL)       | 127 ms         | 69.6 ms     | 1.8×   | urql, 60.9 ms               |
| `react-remount-graphql`        | Coming back to a cached screen (GraphQL)      | 30.2 ms        | 12.2 ms     | 2.5×   | urql, 8.6 ms                |
| `react-refetch-shared-graphql` | Refetching 1000 subscribers (GraphQL)         | 315 ms         | 23.8 ms     | 13×    | urql, 15.8 ms               |
| `react-cache-write-graphql`    | Pushing new data to the screen (GraphQL)      | 31.4 ms        | 14.7 ms     | 2.1×   | Apollo Client, 38.4 ms      |
| `react-unmount-graphql`        | Unmounting 1000 components (GraphQL)          | 28.9 ms        | 5.6 ms      | 5.2×   | urql, 3.2 ms                |
| `bundle-graphql`               | GraphQL client in the bundle, gzip            | 39.4 KB        | 36.5 KB     | 1.1×   | urql document cache, 9.8 KB |

The goals set before the work, and where they ended:

| Goal                                                        | Before      | After       | Reached |
| ----------------------------------------------------------- | ----------- | ----------- | ------- |
| `send()` within 1.5× of the fastest row                     | 3.8× behind | 1.8× behind | No      |
| HTTP adapter within 1.5× of the fastest row (cost of a GET) | 2.5× behind | 1.9× behind | No      |
| HTTP adapter over real HTTP                                 | 1.3× behind | level       | Yes     |
| Hooks level with TanStack Query on mount                    | 2.4× behind | 1.6× behind | No      |
| Hooks level with TanStack Query on remount                  | 2.4× behind | 1.7× behind | No      |
| Hooks level with TanStack Query on a cache push             | 4.1× behind | 2.0× behind | No      |
| Unmount within 2× of the fastest row                        | 9.2× behind | 1.5× behind | Yes     |
| GraphQL: one request for 1000 identical reads               | 1000        | 1           | Yes     |
| GraphQL: cached read within 2× of urql                      | 4.3× behind | 2.4× ahead  | Yes     |
| Bundle: the `events` polyfill gone                          | 6.0 KB      | 0 KB        | Yes     |
| Types: instantiations for 1000 endpoints unchanged          | 421k        | 421k        | Yes     |

What was done, by the item it answers:

- **The emitter** (`packages/core/src/utils/emitter.utils.ts`) no longer wraps the `events` polyfill. Adding and
  removing a listener is O(1), a single listener of an event is stored without a collection, and `emit` returns at once
  when nobody listens. 10,000 listeners on one key: 242 ms before, 2.6 ms now, level with a plain `Map` of `Set`s
  (`pnpm exec tsx src/profile/emitter.ts`).
- **`send()` subscribes to what the caller asked for.** Listeners per request: 7 before, 2 now. Events emitted per
  request: 44 before, 32 now, and the 31 nobody hears return before a payload is built
  (`pnpm exec tsx src/profile/events.ts`). Progress is computed only while something listens for it.
- **No `Error` per response, no log argument when logging is off, one logger per adapter.**
- **Adapters can ask whether progress is wanted** (the `hasListeners` binding). The axios adapter passes the progress
  options only then: 4,120 to 6,975 requests a second, 1.1× behind axios alone.
- **Cache timers** no longer keep a Node process alive, and a write that moves the deadline later keeps the timer.
- **`useFetch`** computes its key once per request instance, merges its options in one pass, creates its logger and its
  debounce and throttle once, and subscribes to focus, blur, online and the queue events only when the matching option
  or callback is set.
- **Reading the cache** makes no promise when there is no lazy storage. **Joining a request in flight** creates no id
  and emits no events unless something listens for them.
- **The GraphQL adapter** reads each document once instead of parsing it for every clone, key and request, and
  deduplicates queries by default.

## Where HyperFetch stands

Every chart of the last run, from `pnpm standings`. The place is among the rows of the same kind: a stack built on axios
is placed among the stacks built on axios, the axios adapter against axios, and plain `fetch` is left out.

| Chart                            | What                                                                             | HyperFetch  | Place  | Against the best other library                         |
| -------------------------------- | -------------------------------------------------------------------------------- | ----------- | ------ | ------------------------------------------------------ |
| `runtime-overhead-get`           | Cost of one GET request (HTTP adapter)                                           | 14.8 µs     | 3 of 5 | 1.9× behind ofetch (8 µs)                              |
| `runtime-overhead-post`          | Cost of one POST with a JSON body (HTTP adapter)                                 | 16.1 µs     | 3 of 5 | 1.9× behind ofetch (8.6 µs)                            |
| `runtime-overhead-list`          | Reading a 100 item list (HTTP adapter)                                           | 183.2 µs    | 1 of 5 | level with wretch (183.3 µs)                           |
| `runtime-network-get`            | Sequential GET requests per second (HTTP adapter)                                | 9,932 req/s | 3 of 6 | level with ofetch (10,397 req/s)                       |
| `runtime-network-get`            | Sequential GET requests per second (axios adapter)                               | 6,975 req/s | 2 of 2 | 1.1× behind axios (7,497 req/s)                        |
| `runtime-network-burst`          | 200 requests in flight at once (HTTP adapter)                                    | 11.1 ms     | 3 of 6 | 1.2× behind ofetch (8.9 ms)                            |
| `runtime-network-burst`          | 200 requests in flight at once (axios adapter)                                   | 17.8 ms     | 2 of 2 | 1.1× behind axios (16.1 ms)                            |
| `startup-load-rest`              | Import and set up the client (with fetch)                                        | 23.4 ms     | 1 of 3 | **leads** TanStack Query with fetch (29.6 ms) by 1.3×  |
| `startup-load-rest`              | Import and set up the client (with axios)                                        | 136.4 ms    | 1 of 2 | **leads** TanStack Query with axios (145.7 ms) by 1.1× |
| `startup-first-request-rest`     | Import to first response (with fetch)                                            | 47.2 ms     | 1 of 3 | **leads** TanStack Query with fetch (50 ms) by 1.1×    |
| `startup-first-request-rest`     | Import to first response (with axios)                                            | 149 ms      | 1 of 2 | **leads** TanStack Query with axios (157.2 ms) by 1.1× |
| `startup-load-graphql`           | Import and set up the client (GraphQL adapter)                                   | 101.7 ms    | 3 of 4 | 7.1× behind urql document cache (14.4 ms)              |
| `startup-first-request-graphql`  | Import to first response (GraphQL adapter)                                       | 130.1 ms    | 3 of 4 | 3.4× behind urql document cache (38 ms)                |
| `data-dedup-requests`            | 1000 reads of one resource at once                                               | 1 request   | 1 of 5 | level with TanStack Query with fetch (1 request)       |
| `data-dedup-requests`            | 1000 reads of one resource at once (GraphQL adapter)                             | 1 request   | 1 of 5 | level with TanStack Query with fetch (1 request)       |
| `data-request-rest`              | Cost of one request                                                              | 25.5 µs     | 2 of 3 | 1.8× behind TanStack Query with fetch (14.27 µs)       |
| `data-burst-rest`                | 200 different requests at once                                                   | 5.6 ms      | 2 of 3 | 1.7× behind TanStack Query with fetch (3.2 ms)         |
| `data-dedup-time-rest`           | Time to answer 1000 identical reads                                              | 7.5 ms      | 2 of 3 | 3.9× behind TanStack Query with fetch (1.9 ms)         |
| `data-cache-read-rest`           | Reading data that is already cached                                              | 1.14 µs     | 2 of 3 | 1.4× behind TanStack Query with fetch (0.81 µs)        |
| `data-cache-write-rest`          | Writing a response into the cache                                                | 1.17 µs     | 2 of 3 | 1.3× behind TanStack Query with fetch (0.91 µs)        |
| `memory-per-entry-rest`          | Heap kept per cached response                                                    | 2.69 KB     | 3 of 3 | 1.2× behind TanStack Query with fetch (2.33 KB)        |
| `memory-footprint-rest`          | Heap used once the library is loaded (with fetch)                                | 0.9 MB      | 1 of 3 | **leads** TanStack Query with fetch (1.2 MB) by 1.3×   |
| `memory-footprint-rest`          | Heap used once the library is loaded (with axios)                                | 5.72 MB     | 1 of 2 | **leads** TanStack Query with axios (6.21 MB) by 1.1×  |
| `data-request-graphql`           | Cost of one request (GraphQL adapter)                                            | 33.08 µs    | 2 of 3 | 1.1× behind urql (30.26 µs)                            |
| `data-burst-graphql`             | 200 different requests at once (GraphQL adapter)                                 | 7.6 ms      | 1 of 3 | **leads** urql (11 ms) by 1.4×                         |
| `data-dedup-time-graphql`        | Time to answer 1000 identical reads (GraphQL adapter)                            | 9.5 ms      | 2 of 3 | 2.1× behind urql (4.5 ms)                              |
| `data-cache-read-graphql`        | Reading data that is already cached (GraphQL adapter)                            | 1.3 µs      | 1 of 3 | **leads** urql (3.09 µs) by 2.4×                       |
| `data-cache-write-graphql`       | Writing a response into the cache (GraphQL adapter)                              | 1.49 µs     | 1 of 2 | **leads** Apollo Client (27.19 µs) by 18×              |
| `memory-per-entry-graphql`       | Heap kept per cached response (GraphQL adapter)                                  | 3.23 KB     | 2 of 3 | 1.7× behind urql (1.95 KB)                             |
| `memory-footprint-graphql`       | Heap used once the library is loaded (GraphQL adapter)                           | 4.38 MB     | 3 of 4 | 13× behind urql document cache (0.35 MB)               |
| `react-requests-shared`          | Requests for 1000 components                                                     | 1 request   | 1 of 6 | level with TanStack Query with fetch (1 request)       |
| `react-requests-shared`          | Requests for 1000 components (GraphQL adapter)                                   | 1 request   | 1 of 6 | level with TanStack Query with fetch (1 request)       |
| `react-renders`                  | Renders per component                                                            | 2           | 1 of 6 | level with TanStack Query with fetch (2)               |
| `react-renders`                  | Renders per component (GraphQL adapter)                                          | 2           | 1 of 6 | level with TanStack Query with fetch (2)               |
| `react-mount-shared-rest`        | 1000 components, one resource                                                    | 64.5 ms     | 3 of 4 | 1.6× behind SWR with fetch (39.8 ms)                   |
| `react-mount-distinct-rest`      | 1000 components, 1000 resources                                                  | 237 ms      | 3 of 4 | 1.4× behind SWR with fetch (170 ms)                    |
| `react-remount-rest`             | Coming back to a cached screen                                                   | 10.8 ms     | 4 of 4 | 1.7× behind TanStack Query with fetch (6.3 ms)         |
| `react-refetch-shared-rest`      | Refetching 1000 subscribers                                                      | 23.6 ms     | 3 of 4 | 2.9× behind TanStack Query with fetch (8.2 ms)         |
| `react-refetch-distinct-rest`    | Refetching 1000 queries                                                          | 171 ms      | 3 of 4 | 1.3× behind SWR with fetch (128 ms)                    |
| `react-cache-write-rest`         | Pushing new data to the screen                                                   | 12.5 ms     | 3 of 4 | 2.0× behind TanStack Query with fetch (6.3 ms)         |
| `react-unmount-rest`             | Unmounting 1000 components                                                       | 5.5 ms      | 3 of 4 | 1.5× behind SWR with fetch (3.7 ms)                    |
| `react-mount-shared-graphql`     | 1000 components, one resource (GraphQL adapter)                                  | 69.6 ms     | 2 of 3 | 1.1× behind urql (60.9 ms)                             |
| `react-mount-distinct-graphql`   | 1000 components, 1000 resources (GraphQL adapter)                                | 253 ms      | 2 of 3 | 1.4× behind urql (186 ms)                              |
| `react-remount-graphql`          | Coming back to a cached screen (GraphQL adapter)                                 | 12.2 ms     | 3 of 3 | 1.4× behind urql (8.6 ms)                              |
| `react-refetch-shared-graphql`   | Refetching 1000 subscribers (GraphQL adapter)                                    | 23.8 ms     | 2 of 3 | 1.5× behind urql (15.8 ms)                             |
| `react-refetch-distinct-graphql` | Refetching 1000 queries (GraphQL adapter)                                        | 198 ms      | 2 of 3 | 1.2× behind urql (168 ms)                              |
| `react-cache-write-graphql`      | Pushing new data to the screen (GraphQL adapter)                                 | 14.7 ms     | 1 of 2 | **leads** Apollo Client (38.4 ms) by 2.6×              |
| `react-unmount-graphql`          | Unmounting 1000 components (GraphQL adapter)                                     | 5.6 ms      | 3 of 3 | 1.7× behind urql (3.2 ms)                              |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createRequest)                   | 860 ms      | 1 of 4 | **leads** tRPC typed validators (920 ms) by 1.1×       |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createSdk)                       | 970 ms      | 2 of 4 | 1.1× behind tRPC typed validators (920 ms)             |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createRequest)          | 421k        | 2 of 4 | 1.2× behind tRPC typed validators (348k)               |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createSdk)              | 522k        | 2 of 4 | 1.5× behind tRPC typed validators (348k)               |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createRequest)                 | 66.4 ms     | 1 of 4 | **leads** tRPC typed validators (455 ms) by 6.9×       |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createSdk)                     | 75.7 ms     | 1 of 4 | **leads** tRPC typed validators (455 ms) by 6.0×       |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createRequest)                | 816 ms      | 2 of 4 | 1.1× behind tRPC typed validators (717 ms)             |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createSdk)                    | 854 ms      | 2 of 4 | 1.2× behind tRPC typed validators (717 ms)             |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createRequest)                               | 224 MB      | 2 of 4 | 1.2× behind tRPC typed validators (183 MB)             |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createSdk)                                   | 225 MB      | 2 of 4 | 1.2× behind tRPC typed validators (183 MB)             |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createRequest)                            | 1.56 s      | 2 of 4 | level with tRPC typed validators (1.53 s)              |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createSdk)                                | 1.57 s      | 2 of 4 | level with tRPC typed validators (1.53 s)              |
| `types-hover-declared`           | Hover with 1000 endpoints (createRequest)                                        | 68.5 ms     | 1 of 4 | **leads** openapi-fetch paths type (129 ms) by 1.9×    |
| `types-hover-declared`           | Hover with 1000 endpoints (createSdk)                                            | 76.7 ms     | 1 of 4 | **leads** openapi-fetch paths type (129 ms) by 1.7×    |
| `types-check-zod`                | Check time as the API grows, at 1000 endpoints (createRequest, z.infer)          | 1.31 s      | 1 of 4 | **leads** tRPC zod inputs (2.86 s) by 2.2×             |
| `types-instantiations-zod`       | Type instantiations as the API grows, at 1000 endpoints (createRequest, z.infer) | 631k        | 1 of 4 | **leads** oRPC zod inputs (1.53M) by 2.4×              |
| `types-completion-zod`           | Autocomplete as the API grows, at 1000 endpoints (createRequest, z.infer)        | 91.3 ms     | 1 of 4 | **leads** oRPC zod inputs (2.4 s) by 26×               |
| `types-diagnostics-zod`          | Red squiggles as the API grows, at 1000 endpoints (createRequest, z.infer)       | 1.58 s      | 1 of 4 | **leads** tRPC zod inputs (2.97 s) by 1.9×             |
| `types-memory-zod`               | Compiler memory for 1000 endpoints (createRequest, z.infer)                      | 279 MB      | 1 of 4 | **leads** tRPC zod inputs (558 MB) by 2.0×             |
| `types-editor-load-zod`          | Opening a file of a 1000 endpoint API (createRequest, z.infer)                   | 2.56 s      | 1 of 4 | **leads** oRPC zod inputs (3.81 s) by 1.5×             |
| `types-hover-zod`                | Hover with 1000 endpoints (createRequest, z.infer)                               | 97.2 ms     | 1 of 4 | **leads** tRPC zod inputs (2.44 s) by 25×              |
| `bundle-data`                    | Data layer in the bundle, without React (with fetch)                             | 22 KB       | 2 of 3 | 2.8× behind TanStack Query with fetch (7.8 KB)         |
| `bundle-data`                    | Data layer in the bundle, without React (with axios)                             | 44 KB       | 2 of 2 | 1.5× behind TanStack Query with axios (29.4 KB)        |
| `bundle-react`                   | React data fetching stack in the bundle (with fetch)                             | 30 KB       | 3 of 4 | 4.3× behind SWR with fetch (7 KB)                      |
| `bundle-react`                   | React data fetching stack in the bundle (with axios)                             | 52.2 KB     | 3 of 3 | 1.8× behind SWR with axios (28.6 KB)                   |
| `bundle-react-graphql`           | React data fetching over GraphQL in the bundle (GraphQL adapter)                 | 44.9 KB     | 3 of 4 | 4.0× behind urql document cache (11.1 KB)              |
| `bundle-graphql`                 | GraphQL client in the bundle (GraphQL adapter)                                   | 36.5 KB     | 3 of 4 | 3.7× behind urql document cache (9.8 KB)               |

## What is still behind, by how much it costs

### 1. A request is cloned for every `send()`

**Shows in:** `data-request-rest` (1.8× behind), `data-burst-rest` (1.7×), `data-dedup-time-rest` (3.9×),
`react-mount-distinct-rest`.

`pnpm exec tsx src/profile/profile.ts send`: after the first round the largest part of a `send()` that is HyperFetch's
own is `Request.clone`. A clone serializes the request (`toJSON`), spreads it into new options, runs the constructor,
which creates every method as a closure on the instance, and runs the params mapper again. `send()` clones once, and
`setParams`, `setPayload` and the other setters clone once each. Next to it: `getUniqueRequestId` builds an id from
`Math.random().toString(36)` for every call.

**Change:** methods on the prototype instead of closures per instance, a clone that copies fields instead of going
through JSON and the constructor, and an id from a counter. Methods that users destructure (`const { send } = request`)
stop working when they move to the prototype, so that part is a breaking change and needs a decision first.

**Verify:** `pnpm bench internals data`, `pnpm exec tsx src/profile/profile.ts send`.

### 2. A deduplicated caller still does the work of a request

**Shows in:** `data-dedup-time-rest` (7.5 ms against 1.9 ms), `data-dedup-time-graphql` (9.5 ms against 4.5 ms).

Joining a request in flight no longer creates an id or emits events, but each of the 1000 callers still clones the
request (item 1), adds and removes two listeners and goes through the dispatcher. A path that joins before the clone is
not possible for a call with params or a payload, because the keys are only known after the clone.

**Change:** after item 1 makes the clone cheap, one shared listener per request in flight that resolves every joined
caller, instead of two listeners per caller. **Verify:** `pnpm exec tsx src/profile/profile.ts dedup`.

### 3. A mounted hook is still several subscriptions and many React hooks

**Shows in:** `react-mount-shared-rest` (1.6× behind SWR), `react-remount-rest` (1.7× behind TanStack Query),
`react-refetch-shared-rest` (2.9×), `react-cache-write-rest` (2.0×).

`pnpm exec tsx src/profile/react.ts hyper-fetch shared`: `useFetch` itself is still the hottest HyperFetch function by
self time. It calls more than twenty React hooks per render through `useTrackedState`, `useRequestEvents` and the
lifecycle helpers, and every mounted hook holds its own cache listeners. TanStack Query holds one observer per hook and
notifies the observers of a query in one batch.

**Change:** one subscription per cache key shared by the hooks that read it, with the hooks notified in one batch; fewer
React hooks per `useFetch` by keeping the state in one store read with `useSyncExternalStore`. This is a redesign of the
hook internals, not a tuning pass, and needs a plan of its own.

**Verify:** `pnpm bench react`, `pnpm exec tsx src/profile/react.ts hyper-fetch shared`.

### 4. The lifecycle of an adapter costs about 7 µs per request

**Shows in:** `runtime-overhead-get`, `runtime-overhead-post` (1.9× behind ofetch), `runtime-network-burst` (1.2×).

Over real HTTP the HTTP adapter is level with ofetch, so this only shows where the network costs nothing. What is left
is the adapter bindings: a set of closures created per request (`onBeforeRequest`, `onRequestStart`, `onSuccess`, ...),
two timers, an abort controller and its listeners.

**Change:** create the timers and the abort listeners only when a timeout or a cancel is possible, and share the
bindings that do not close over the request. **Verify:** `pnpm bench runtime --only=hyper-fetch,ofetch`.

### 5. The bundle is the code a request runs

**Shows in:** `bundle-data` (22 KB gzip against 7.8 KB), `bundle-react` (30 KB against 7 KB), `bundle-graphql`.

`pnpm exec tsx src/suites/bundle/whatif.ts`, minified, before compression:

| App imports          | As shipped | One file per source file |
| -------------------- | ---------- | ------------------------ |
| Only the `Time` enum | 20.3 KB    | 0 KB                     |
| `createClient`       | 76.7 KB    | 76.4 KB                  |
| One request          | 76.8 KB    | 76.5 KB                  |
| `useFetch`           | 97.8 KB    | 97.5 KB                  |

The first reading of these charts was that nothing in core can be tree-shaken. That was wrong for apps: a bundler
already drops what an app does not use from the single file, and splitting core into files would save 0.3 KB. The size
is in the dispatcher (15.6 KB), the request (14.0 KB), the react helpers (12.6 KB), the adapter (9.4 KB), the managers
(9.3 KB) and the cache (7.9 KB). Only optimistic updates (5.8 KB) and the mocker (1.1 KB) are carried without being
used.

`docs/adr/0003-core-package-layout.md` records the decision: keep the build, shrink the request path. Removing the
`events` polyfill took 6.0 KB out and the new emitter and the listener checks put part of it back: `createClient` went
from 79.1 to 76.7 KB.

### 6. The GraphQL adapter loads the `graphql` parser at startup

**Shows in:** `startup-load-graphql` (7.1× behind urql), `memory-footprint-graphql` (13×), `bundle-graphql` (3.7×).

`print` and `parse` from `graphql` are most of the adapter's bundle and of its startup time. Since the first round a
document is parsed once, so the parser is now only needed to find the operation name and type of a string, and to print
a syntax tree. A small scanner can find the name and type of a string without the parser, which would let apps that pass
strings or pre-printed documents skip `graphql` at runtime.

**Verify:** `pnpm bench startup bundle --only=hyper-fetch-graphql,urql`.

### 7. Each cached entry keeps its own timer

**Shows in:** `memory-per-entry-rest` (2.69 KB against 2.33 KB), `memory-per-entry-graphql`.

The timers no longer keep the process alive and are not re-created on every write, but there is still one per entry. The
public `garbageCollectors` map and its specs depend on that. One timer for the entry that expires next would need that
map to change, so it waits for a major.

## Not a speed problem, found on the way

- **No one-call cache insert.** `client.cache.set` wants a whole response with timestamps and flags, and
  `client.cache.update` only changes an entry that exists. Seeding the cache from a server response takes a helper
  (`src/shared/hf-cache.ts`), where TanStack Query has `setQueryData`.
- **No leak, but the heap of a page creeps.** Over 100 000 requests in Node the heap levels off (107 KB of growth across
  the last 80 000). Over 60 remounts of 500 components it grows by about 200 KB, twice what TanStack Query leaves, in
  steps. That is about 7 bytes a mount and under the limit of the leak check; worth a heap snapshot diff when the hooks
  are reworked for item 3.
- **Reading a body through the stream reader is not slower** than `response.json()` in Node
  (`pnpm exec tsx src/profile/body-read.ts`), so the adapter's progress support costs nothing there.
