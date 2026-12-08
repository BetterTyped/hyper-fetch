# Making HyperFetch the fastest

What the benchmarks found, what the two rounds of work changed, and what is still behind. Every open item names the
chart that shows the gap, the code that causes it, and the command that proves a change worked.

Numbers come from the run stored in `results/` (`ROUNDS=5`). Timings were taken on a busy machine, so read them as
ratios; counts, sizes and profile shares do not depend on the load. Every suite was run again at the end of the second
round, the React charts with a garbage collection before every timed phase.

In short: the types are the strong side (first in every chart where the API types come from zod, and the fastest
autocomplete and hover of any typed client). The first round, built on one rule, **a feature costs nothing until it is
used**, halved the cost of a request, put the GraphQL adapter ahead of urql and Apollo Client on cached reads and on a
burst of requests, and brought the hooks from 1.5 to 9 times behind the fastest library to 1.3 to 2.9 times behind. No
feature was removed. TanStack Query and SWR still lead the REST data layer and the hooks, and the bundle is still three
to almost five times theirs.

The second round had two parts. On the request path it took a sixth off a request and nearly halved the time to answer
identical reads once the code is warm, for 1.4 KB more in the bundle. In a mounted hook it took a quarter off a refetch
and off a cache push to 1000 hooks and a tenth off a remount, which leaves the hooks 1.3 to 1.9 times behind the fastest
library. None of the goals of the hooks was reached, and what is left is mostly outside the hook.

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

## What the second round changed on the request path

The second round went after the request path: what one `send()` costs, and what it costs to join a request that is
already in flight. Four changes were made, the last of them found by timing a `send()` by stage, and two planned ones
were measured and dropped. The hooks are the next section.

The machine was busy for the whole round (a load average of 10 to 30 on 10 cores), and the same row moved by a factor of
two between runs an hour apart. A number from the run before the work can't be put next to one from the run after it, so
the gains below were measured with the two builds taking turns: in one process with
`pnpm exec tsx src/profile/compare.ts <dist of the build before>`, and in fresh processes with the scenarios of the data
suite, where the best of 16 runs of each build is kept because the load can only make a run slower.

| What                                                 | Before   | After    | Change  | Measured                   |
| ---------------------------------------------------- | -------- | -------- | ------- | -------------------------- |
| 1000 identical reads at once, warm                   | 3.17 ms  | 1.71 ms  | 1.82×   | One process, taking turns  |
| 1000 identical reads over HTTP, as the chart runs it | 5.36 ms  | 3.90 ms  | 1.37×   | 10 fresh processes, median |
| 1000 identical reads, the first five bursts          | 21.9 ms  | 15.5 ms  | 1.4×    | 30 fresh processes, median |
| 200 different requests at once                       | 4.15 ms  | 3.40 ms  | 1.24×   | One process, taking turns  |
| 200 different requests at once                       | 7.10 ms  | 6.42 ms  | 1.11×   | 16 fresh processes, best   |
| 200 different requests at once (GraphQL)             | 9.02 ms  | 7.82 ms  | 1.15×   | 16 fresh processes, best   |
| Cost of one request                                  | 27.21 µs | 22.89 µs | 1.17×   | One process, taking turns  |
| Cost of one request                                  | 28.2 µs  | 25.9 µs  | 1.09×   | 14 fresh processes, median |
| Cost of one request (GraphQL)                        | 39.7 µs  | 36.4 µs  | 1.09×   | 16 fresh processes, best   |
| The HTTP adapter called on its own                   | 13.99 µs | 12.12 µs | 1.15×   | One process, taking turns  |
| Creating a request id                                | 0.585 µs | 0.046 µs | 13×     | One process                |
| Listening for a request event and stopping           | 0.43 µs  | 0.21 µs  | 2.0×    | One process                |
| Data layer in the bundle, without React (with fetch) | 22.0 KB  | 23.4 KB  | +1.4 KB | `pnpm bench bundle`        |

The rows measured in one process compare the last build of the round with the build before it (a second run gave 1.91×,
1.29×, 1.19× and 1.15×). The rows measured in fresh processes were taken two commits earlier: before the listeners were
counted without sorting their names, which made a `send()` another 1.04× faster, and before the interceptor steps were
skipped, which made it 1.09× faster again.

The last row is the price: the table of event groups adds 0.7 KB of gzip, the shared listeners 0.6 KB and the checks for
interceptors 0.1 KB. Shorter names for the groups would take part of the first back.

The stored run before the round against the stored run after it. The runs are a day apart, so the distance to the best
other library in the same run says more than the time:

| Chart                     | What                                             | Before   | After    | Against the best before    | Against the best now       |
| ------------------------- | ------------------------------------------------ | -------- | -------- | -------------------------- | -------------------------- |
| `data-request-rest`       | Cost of one request                              | 25.5 µs  | 22.82 µs | 1.8× behind TanStack Query | 1.5× behind TanStack Query |
| `data-burst-rest`         | 200 different requests at once                   | 5.6 ms   | 5 ms     | 1.7× behind TanStack Query | 1.4× behind TanStack Query |
| `data-dedup-time-rest`    | Time to answer 1000 identical reads              | 7.5 ms   | 3.2 ms   | 3.9× behind TanStack Query | 3.2× behind TanStack Query |
| `data-request-graphql`    | Cost of one request (GraphQL)                    | 33.08 µs | 27.92 µs | 1.1× behind urql           | leads urql by 1.1×         |
| `data-burst-graphql`      | 200 different requests at once (GraphQL)         | 7.6 ms   | 6.4 ms   | leads urql by 1.4×         | leads urql by 1.7×         |
| `data-dedup-time-graphql` | Time to answer 1000 identical reads (GraphQL)    | 9.5 ms   | 2.9 ms   | 2.1× behind urql           | 1.4× behind urql           |
| `runtime-overhead-get`    | Cost of one GET request (HTTP adapter)           | 14.8 µs  | 15 µs    | 1.9× behind ofetch         | 1.6× behind ofetch         |
| `runtime-overhead-post`   | Cost of one POST with a JSON body (HTTP adapter) | 16.1 µs  | 14.6 µs  | 1.9× behind ofetch         | 1.7× behind ofetch         |

The deduplication charts warm up before they sample since this round, for every row, so their times are not the ones of
the run before: TanStack Query reads 1 ms where it read 1.9 ms. In the `runtime` suite the GET reads no faster while
ofetch reads 9.1 µs against 8 µs, and the POST reads 1.5 µs faster against an ofetch that did not move. The two builds
taking turns in one process give 1.15× for the adapter.

The goals set before the round, for the request path:

| Goal                                    | Reached                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `send()` within 1.5× of the fastest row | At the edge: 1.5× behind TanStack Query in the stored run (22.82 µs against 14.8 µs)                                                       |
| 1000 identical reads in 4 ms or less    | Yes: 3.2 ms in the stored run, 1.71 ms with `fetch` answering from memory                                                                  |
| HTTP adapter GET overhead 12 µs or less | No: 15 µs in the stored run, 12.1 µs with the two builds taking turns. The planned change would not move it, skipping the unused steps did |

What was done:

- **An event nothing listens for builds no name.** The emitter of the request manager counts its listeners by the kind
  of event (`getGroup` and `groupListenerCount` in `packages/core/src/utils/emitter.utils.ts`, the 32 kinds in
  `packages/core/src/managers/request/request.manager.utils.ts`). An emit, and a `hasListeners` check of an adapter,
  reads a number first and builds the name of the event only when that kind has a listener. Building and looking up one
  name costs about 0.2 µs and a `send()` did about 20 of them: 1.09× on a `send()`, 1.11× on 200 requests at once.
  Observers of all events (`onEmit`, the devtools) still see every event.
- **The request id comes from a counter.** It was the time and a random number written in base 36 for every request. Now
  it is a part made once per load of the module and a counter, in the same `<queryKey>_<a-z0-9>_<a-z0-9>` shape.
- **Calls that only wait share their listeners.** A `send()` with no callbacks, hooks, signal or optimistic update only
  waits for its request. Such calls made one right after another for the same request in flight share one listener of
  the response and one of the removal, where each added a pair of its own. Every call keeps its own promise and its own
  response mapper, and they resolve in the order they were made (`waitForRequest` in
  `packages/core/src/request/request.utils.ts`).
- **A step nothing is registered for is not waited for.** Before `fetch` was called the adapter awaited the request
  interceptors, the auth interceptors and the payload mapper, and after the response the interceptors of every response
  and of a success or an error, also on a client that has none of them. Every one is an async function returning the
  result of another, so each took several turns of the microtask queue. A step now runs only when the client has
  interceptors of its kind, asked at the moment of the step, and a payload mapper is awaited only when it returns a
  promise (`getAdapterBindings` in `packages/core/src/adapter/adapter.bindings.ts`). For a client without interceptors
  the transport is called in the next turn of the microtask queue after `fetch()`, and the response is published one
  turn after the adapter reported it. That one turn is kept on purpose: the Firebase adapters and the mocker call
  `onSuccess` and then close their own step, and the plugins have to hear of the response after it. 1.09× and 1.15× on a
  `send()` in two runs against the build before it, 1.05× on the adapter alone.

What went wrong on the way:

- **Counting the listeners made the hooks slower at first.** The emitter found the kind of an event by matching its name
  against up to 32 endings, for every listener added and removed. A `send()` got that back several times over. A mounted
  hook adds and removes two of these listeners and emits nothing, so 1000 hooks took about 13% longer to unmount and 8%
  longer to mount, in code that runs once and is never optimized. The event helpers of the request manager know the kind
  of their event, so they now pass it (`on(name, listener, group)`), and only a listener added straight to the emitter
  is sorted by its name. Mounting and unmounting are level with the build before the round again, and listening through
  a helper is twice as fast as it was before it. The React suite caught it, with SWR as the row that did not change: a
  round on the request path is not done until `pnpm bench react` has run too.

What was measured and left alone:

- **Sharing the adapter bindings between requests.** Creating them costs 0.07 µs per request, the abort listener 0.15 µs
  and the timeout timer 0.23 µs. What the adapter did spend its time on was waiting, see the last change above.
- **A clone that skips `toJSON()`.** 6% of a clone, which is 3% of a `send()`. See item 1.

What changed in the benchmarks:

- `src/profile/stages.ts` times one `send()` by stage, and `src/profile/compare.ts` runs two builds of core in one
  process, taking turns, which is the only timing that holds on a busy machine.
- The deduplication chart warms up before it samples, like the other timings of the data suite (10 rounds, then 40
  samples). It used to time the first five bursts of a process, with a spread of ±27%.
- The rows of a chart of the data suite take turns, round by round. All rounds of one library used to run back to back,
  so a busy minute of the machine landed on one row: the same build read 25.6 µs and 34 µs for one request in two runs
  an hour apart, 1.6× and 2.2× behind the best row.

## What the second round changed in the hooks

The other part of the second round took item 3 of the list below: the inside of a mounted `useFetch`. No option,
signature or behavior changed. Four changes were kept, two were built, measured and dropped.

Three runs: the stored run before the round, a run after it measured the same way, and the run that is stored now, in
which every timed phase starts from a collected heap (see below why). The runs are hours to a day apart on a busy
machine, so the last two columns, the distance to the best other library in the same run, say more than the
milliseconds:

| Chart                            | What                                      | Before  | After, same method | After, collected heap | Behind the best before | Behind the best now    |
| -------------------------------- | ----------------------------------------- | ------- | ------------------ | --------------------- | ---------------------- | ---------------------- |
| `react-mount-shared-rest`        | 1000 components, one resource             | 64.5 ms | 63.7 ms            | 57.6 ms               | 1.62× (SWR)            | 1.57× (SWR)            |
| `react-mount-distinct-rest`      | 1000 components, 1000 resources           | 237 ms  | 234 ms             | 210 ms                | 1.40× (SWR)            | 1.28× (SWR)            |
| `react-remount-rest`             | Coming back to a cached screen            | 10.8 ms | 10.1 ms            | 14.8 ms               | 1.71× (TanStack Query) | 1.68× (TanStack Query) |
| `react-refetch-shared-rest`      | Refetching 1000 subscribers               | 23.6 ms | 16.5 ms            | 16.4 ms               | 2.88× (TanStack Query) | 1.78× (TanStack Query) |
| `react-refetch-distinct-rest`    | Refetching 1000 queries                   | 171 ms  | 165 ms             | 159 ms                | 1.34× (SWR)            | 1.25× (SWR)            |
| `react-cache-write-rest`         | Pushing new data to the screen            | 12.5 ms | 14 ms              | 12.5 ms               | 1.98× (TanStack Query) | 1.92× (TanStack Query) |
| `react-unmount-rest`             | Unmounting 1000 components                | 5.5 ms  | 5.7 ms             | 5.2 ms                | 1.49× (SWR)            | 1.58× (SWR)            |
| `react-mount-shared-graphql`     | 1000 components, one resource (GraphQL)   | 69.6 ms | 66.1 ms            | 59.3 ms               | 1.14× (urql)           | 1.06× (urql)           |
| `react-mount-distinct-graphql`   | 1000 components, 1000 resources (GraphQL) | 253 ms  | 249 ms             | 225 ms                | 1.36× (urql)           | 1.30× (urql)           |
| `react-remount-graphql`          | Coming back to a cached screen (GraphQL)  | 12.2 ms | 12 ms              | 15.7 ms               | 1.42× (urql)           | 1.59× (urql)           |
| `react-refetch-shared-graphql`   | Refetching 1000 subscribers (GraphQL)     | 23.8 ms | 18.4 ms            | 17.7 ms               | 1.51× (urql)           | 1.15× (urql)           |
| `react-refetch-distinct-graphql` | Refetching 1000 queries (GraphQL)         | 198 ms  | 185 ms             | 177 ms                | 1.18× (urql)           | 1.19× (urql)           |
| `react-cache-write-graphql`      | Pushing new data to the screen (GraphQL)  | 14.7 ms | 15.4 ms            | 14.2 ms               | leads Apollo by 2.6×   | leads Apollo by 2.7×   |
| `react-unmount-graphql`          | Unmounting 1000 components (GraphQL)      | 5.6 ms  | 5.6 ms             | 5 ms                  | 1.75× (urql)           | 1.79× (Apollo)         |

Renders per component (2) and requests for 1000 components (1) did not change. The leak check reads 86, 90 and 95 KB
over 12 remounts of 500 components in the three runs, against a limit of 512 KB.

In the run measured the same way the cache push looks slower, and it is not. The suite timed every phase once per page,
and a garbage collection that fell into the refetch with the old build fell into the cache push with the new one. The
same page with the build of `@hyper-fetch/react` from before the round and the build after it, on the same core, in one
browser, 16 pages each in turns, medians:

| Phase                  | Old build | New build | New against old | In the order of the suite, nothing forced |
| ---------------------- | --------- | --------- | --------------- | ----------------------------------------- |
| Mount, one resource    | 81.4 ms   | 75.1 ms   | 0.92×           | 0.93×                                     |
| Refetch 1000 hooks     | 23.4 ms   | 18.4 ms   | 0.78×           | 0.67×                                     |
| Cache push             | 18.6 ms   | 13.7 ms   | 0.74×           | 1.13×                                     |
| Unmount                | 6.9 ms    | 6.4 ms    | 0.93×           | 0.95×                                     |
| Mount, 1000 resources  | 267 ms    | 259 ms    | 0.97×           | 0.97×                                     |
| Refetch 1000 resources | 191 ms    | 188 ms    | 0.98×           | 0.95×                                     |
| Remount                | 13.4 ms   | 12 ms     | 0.90×           | 0.88×                                     |

The first three columns are measured with a full collection before every phase, which leaves the work of the phase
itself. Without it the refetch gains more than it earned and the cache push pays for it. The same comparison with the
core from before and after the second round stays within 6% on this page (the phases that send 1000 requests gain up to
5% from it), so the change in the shared charts is the hooks.

That is why the suite now collects before every timed phase, for every row (`HeapProfiler.collectGarbage` in
`src/suites/react/react.suite.ts`), and why the stored run is the third column. It has a price of its own: the remount
is timed after the collection that follows the unmount, and it got slower for six of the seven rows (TanStack Query 6.5
to 8.8 ms, SWR 9.4 to 10.8 ms, RTK Query 9.7 to 14.3 ms, HyperFetch 10.1 to 14.8 ms), so the remount of the stored run
cannot be compared with the one before the round. A collection of the young generation only (`gc({ type: "minor" })`)
leaves the remount where it was and takes most of the effect out of the cache push (0.87× for the new build against the
old one, where nothing forced gives 1.13× and a full collection 0.74×). The full collection was kept because it is the
only one of the three after which no collection is due.

The goals set before the round:

| Goal                         | Before  | After, same method | After, collected heap | Reached |
| ---------------------------- | ------- | ------------------ | --------------------- | ------- |
| Mount, one resource: 48 ms   | 64.5 ms | 63.7 ms            | 57.6 ms               | No      |
| Remount: 7.5 ms              | 10.8 ms | 10.1 ms            | 14.8 ms               | No      |
| Refetching 1000 hooks: 12 ms | 23.6 ms | 16.5 ms            | 16.4 ms               | No      |
| Cache push: 8 ms             | 12.5 ms | 14 ms              | 12.5 ms               | No      |
| Unmount: 4.2 ms              | 5.5 ms  | 5.7 ms             | 5.2 ms                | No      |

None was reached. The round removed about a quarter of a refetch and of a cache push, a tenth of a remount and under a
tenth of a mount, and the goals asked for a quarter to a half everywhere. What is left is mostly not in the hook: see
item 3.

The round has a cost in the bundle: the React stack with fetch grows from 30 to 32.4 KB gzip, 1.4 KB of it from the work
on core in the same round and about 1 KB from the hooks (`bundle-react`).

What was kept:

- **One store and four effects per hook.** A render of `useFetch` calls 11 React hooks instead of 44: the refs, the
  callbacks and the lifecycle helpers of `useFetch`, `useTrackedState` and `useRequestEvents` became fields of one
  object per hook.
- **Handlers built once.** `refetch`, the state setters, the listeners and the effect functions are created with the
  hook and read the latest render from the store, instead of being created again on every render. The object a hook
  returns is kept until a part of it changes.
- **A cache event is compared once.** Hooks of one key get the same event with the same previous data, so the built-in
  deep comparison and the dates of its timestamps are computed for the first hook and reused by the others. A hook with
  its own `deepCompare` function, a selector or other previous data is still compared on its own.
- **`useCache` serializes its request once per instance**, the way `useFetch` already did.

What was measured and dropped:

- **One subscription per cache key, shared by its hooks.** Built with a hub per key, 25 specs, the whole suite green.
  Against the build without it: mount 0.99×, remount 1.05×, refetch 1.02×, unmount of one resource 0.94×, unmount of
  1000 resources 1.08× to 1.10×. Adding a listener to the emitter is O(1) since the first round and is about 2% of a
  mount, and a hub still has to call every hook, one by one, through the same guard. It was reverted.
- **A key for the request without `JSON.stringify`.** Comparing the fields of the request with the ones of the previous
  render was correct and slower: 8.6% of a cache push against 6.6% for the native serializer.

## Where HyperFetch stands

Every chart of the last run, from `pnpm standings`. The place is among the rows of the same kind: a stack built on axios
is placed among the stacks built on axios, the axios adapter against axios, and plain `fetch` is left out.

| Chart                            | What                                                                             | HyperFetch  | Place  | Against the best other library                        |
| -------------------------------- | -------------------------------------------------------------------------------- | ----------- | ------ | ----------------------------------------------------- |
| `runtime-overhead-get`           | Cost of one GET request (HTTP adapter)                                           | 15 µs       | 3 of 5 | 1.6× behind ofetch (9.1 µs)                           |
| `runtime-overhead-post`          | Cost of one POST with a JSON body (HTTP adapter)                                 | 14.6 µs     | 3 of 5 | 1.7× behind ofetch (8.7 µs)                           |
| `runtime-overhead-list`          | Reading a 100 item list (HTTP adapter)                                           | 193.6 µs    | 2 of 5 | 1.1× behind wretch (182.4 µs)                         |
| `runtime-network-get`            | Sequential GET requests per second (HTTP adapter)                                | 9,786 req/s | 3 of 6 | level with ofetch (9,918 req/s)                       |
| `runtime-network-get`            | Sequential GET requests per second (axios adapter)                               | 6,833 req/s | 2 of 2 | 1.1× behind axios (7,509 req/s)                       |
| `runtime-network-burst`          | 200 requests in flight at once (HTTP adapter)                                    | 10.9 ms     | 3 of 6 | 1.2× behind ofetch (9.4 ms)                           |
| `runtime-network-burst`          | 200 requests in flight at once (axios adapter)                                   | 18.3 ms     | 2 of 2 | 1.1× behind axios (16.9 ms)                           |
| `startup-load-rest`              | Import and set up the client (with fetch)                                        | 21.1 ms     | 1 of 3 | **leads** TanStack Query with fetch (23.2 ms) by 1.1× |
| `startup-load-rest`              | Import and set up the client (with axios)                                        | 110.4 ms    | 1 of 2 | level with TanStack Query with axios (111.3 ms)       |
| `startup-first-request-rest`     | Import to first response (with fetch)                                            | 41.9 ms     | 1 of 3 | level with TanStack Query with fetch (41.9 ms)        |
| `startup-first-request-rest`     | Import to first response (with axios)                                            | 121.8 ms    | 2 of 2 | level with TanStack Query with axios (120.8 ms)       |
| `startup-load-graphql`           | Import and set up the client (GraphQL adapter)                                   | 82.4 ms     | 3 of 4 | 7.4× behind urql document cache (11.2 ms)             |
| `startup-first-request-graphql`  | Import to first response (GraphQL adapter)                                       | 107.4 ms    | 3 of 4 | 3.4× behind urql document cache (31.9 ms)             |
| `data-dedup-requests`            | 1000 reads of one resource at once                                               | 1 request   | 1 of 5 | level with TanStack Query with fetch (1 request)      |
| `data-dedup-requests`            | 1000 reads of one resource at once (GraphQL adapter)                             | 1 request   | 1 of 5 | level with TanStack Query with fetch (1 request)      |
| `data-request-rest`              | Cost of one request                                                              | 22.82 µs    | 2 of 3 | 1.5× behind TanStack Query with fetch (14.8 µs)       |
| `data-burst-rest`                | 200 different requests at once                                                   | 5 ms        | 2 of 3 | 1.4× behind TanStack Query with fetch (3.4 ms)        |
| `data-dedup-time-rest`           | Time to answer 1000 identical reads                                              | 3.2 ms      | 2 of 3 | 3.2× behind TanStack Query with fetch (1 ms)          |
| `data-cache-read-rest`           | Reading data that is already cached                                              | 1.15 µs     | 2 of 3 | 1.4× behind TanStack Query with fetch (0.82 µs)       |
| `data-cache-write-rest`          | Writing a response into the cache                                                | 1.19 µs     | 2 of 3 | 1.3× behind TanStack Query with fetch (0.9 µs)        |
| `memory-per-entry-rest`          | Heap kept per cached response                                                    | 2.67 KB     | 3 of 3 | 1.1× behind TanStack Query with fetch (2.39 KB)       |
| `memory-footprint-rest`          | Heap used once the library is loaded (with fetch)                                | 0.97 MB     | 1 of 3 | **leads** TanStack Query with fetch (1.31 MB) by 1.4× |
| `memory-footprint-rest`          | Heap used once the library is loaded (with axios)                                | 5.77 MB     | 1 of 2 | level with TanStack Query with axios (5.97 MB)        |
| `data-request-graphql`           | Cost of one request (GraphQL adapter)                                            | 27.92 µs    | 1 of 3 | **leads** urql (30.55 µs) by 1.1×                     |
| `data-burst-graphql`             | 200 different requests at once (GraphQL adapter)                                 | 6.4 ms      | 1 of 3 | **leads** urql (11 ms) by 1.7×                        |
| `data-dedup-time-graphql`        | Time to answer 1000 identical reads (GraphQL adapter)                            | 2.9 ms      | 2 of 3 | 1.4× behind urql (2 ms)                               |
| `data-cache-read-graphql`        | Reading data that is already cached (GraphQL adapter)                            | 1.32 µs     | 1 of 3 | **leads** urql (3.14 µs) by 2.4×                      |
| `data-cache-write-graphql`       | Writing a response into the cache (GraphQL adapter)                              | 1.55 µs     | 1 of 2 | **leads** Apollo Client (27.75 µs) by 18×             |
| `memory-per-entry-graphql`       | Heap kept per cached response (GraphQL adapter)                                  | 3.22 KB     | 2 of 3 | 1.6× behind urql (1.96 KB)                            |
| `memory-footprint-graphql`       | Heap used once the library is loaded (GraphQL adapter)                           | 4.43 MB     | 3 of 4 | 12× behind urql document cache (0.36 MB)              |
| `react-requests-shared`          | Requests for 1000 components                                                     | 1 request   | 1 of 6 | level with TanStack Query with fetch (1 request)      |
| `react-requests-shared`          | Requests for 1000 components (GraphQL adapter)                                   | 1 request   | 1 of 6 | level with TanStack Query with fetch (1 request)      |
| `react-renders`                  | Renders per component                                                            | 2           | 1 of 6 | level with TanStack Query with fetch (2)              |
| `react-renders`                  | Renders per component (GraphQL adapter)                                          | 2           | 1 of 6 | level with TanStack Query with fetch (2)              |
| `react-mount-shared-rest`        | 1000 components, one resource                                                    | 57.6 ms     | 3 of 4 | 1.6× behind SWR with fetch (36.6 ms)                  |
| `react-mount-distinct-rest`      | 1000 components, 1000 resources                                                  | 210 ms      | 3 of 4 | 1.3× behind SWR with fetch (164 ms)                   |
| `react-remount-rest`             | Coming back to a cached screen                                                   | 14.8 ms     | 4 of 4 | 1.7× behind TanStack Query with fetch (8.8 ms)        |
| `react-refetch-shared-rest`      | Refetching 1000 subscribers                                                      | 16.4 ms     | 3 of 4 | 1.8× behind TanStack Query with fetch (9.2 ms)        |
| `react-refetch-distinct-rest`    | Refetching 1000 queries                                                          | 159 ms      | 3 of 4 | 1.3× behind SWR with fetch (127 ms)                   |
| `react-cache-write-rest`         | Pushing new data to the screen                                                   | 12.5 ms     | 3 of 4 | 1.9× behind TanStack Query with fetch (6.5 ms)        |
| `react-unmount-rest`             | Unmounting 1000 components                                                       | 5.2 ms      | 3 of 4 | 1.6× behind SWR with fetch (3.3 ms)                   |
| `react-mount-shared-graphql`     | 1000 components, one resource (GraphQL adapter)                                  | 59.3 ms     | 2 of 3 | 1.1× behind urql (56.2 ms)                            |
| `react-mount-distinct-graphql`   | 1000 components, 1000 resources (GraphQL adapter)                                | 225 ms      | 2 of 3 | 1.3× behind urql (174 ms)                             |
| `react-remount-graphql`          | Coming back to a cached screen (GraphQL adapter)                                 | 15.7 ms     | 3 of 3 | 1.6× behind urql (9.9 ms)                             |
| `react-refetch-shared-graphql`   | Refetching 1000 subscribers (GraphQL adapter)                                    | 17.7 ms     | 2 of 3 | 1.1× behind urql (15.4 ms)                            |
| `react-refetch-distinct-graphql` | Refetching 1000 queries (GraphQL adapter)                                        | 177 ms      | 2 of 3 | 1.2× behind urql (149 ms)                             |
| `react-cache-write-graphql`      | Pushing new data to the screen (GraphQL adapter)                                 | 14.2 ms     | 1 of 2 | **leads** Apollo Client (38 ms) by 2.7×               |
| `react-unmount-graphql`          | Unmounting 1000 components (GraphQL adapter)                                     | 5 ms        | 3 of 3 | 1.8× behind Apollo Client (2.8 ms)                    |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createRequest)                   | 860 ms      | 1 of 4 | **leads** tRPC typed validators (950 ms) by 1.1×      |
| `types-check-declared`           | Check time as the API grows, at 1000 endpoints (createSdk)                       | 960 ms      | 2 of 4 | level with tRPC typed validators (950 ms)             |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createRequest)          | 421k        | 2 of 4 | 1.2× behind tRPC typed validators (348k)              |
| `types-instantiations-declared`  | Type instantiations as the API grows, at 1000 endpoints (createSdk)              | 522k        | 2 of 4 | 1.5× behind tRPC typed validators (348k)              |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createRequest)                 | 65.5 ms     | 1 of 4 | **leads** tRPC typed validators (452 ms) by 6.9×      |
| `types-completion-declared`      | Autocomplete as the API grows, at 1000 endpoints (createSdk)                     | 75.1 ms     | 1 of 4 | **leads** tRPC typed validators (452 ms) by 6.0×      |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createRequest)                | 805 ms      | 2 of 4 | 1.2× behind tRPC typed validators (695 ms)            |
| `types-diagnostics-declared`     | Red squiggles as the API grows, at 1000 endpoints (createSdk)                    | 844 ms      | 2 of 4 | 1.2× behind tRPC typed validators (695 ms)            |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createSdk)                                   | 225 MB      | 2 of 4 | 1.2× behind tRPC typed validators (184 MB)            |
| `types-memory-declared`          | Compiler memory for 1000 endpoints (createRequest)                               | 225 MB      | 2 of 4 | 1.2× behind tRPC typed validators (184 MB)            |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createRequest)                            | 1.53 s      | 2 of 4 | level with tRPC typed validators (1.47 s)             |
| `types-editor-load-declared`     | Opening a file of a 1000 endpoint API (createSdk)                                | 1.56 s      | 2 of 4 | 1.1× behind tRPC typed validators (1.47 s)            |
| `types-hover-declared`           | Hover with 1000 endpoints (createRequest)                                        | 67.9 ms     | 1 of 4 | **leads** openapi-fetch paths type (125 ms) by 1.8×   |
| `types-hover-declared`           | Hover with 1000 endpoints (createSdk)                                            | 75.7 ms     | 1 of 4 | **leads** openapi-fetch paths type (125 ms) by 1.7×   |
| `types-check-zod`                | Check time as the API grows, at 1000 endpoints (createRequest, z.infer)          | 1.26 s      | 1 of 4 | **leads** oRPC zod inputs (2.22 s) by 1.8×            |
| `types-instantiations-zod`       | Type instantiations as the API grows, at 1000 endpoints (createRequest, z.infer) | 631k        | 1 of 4 | **leads** oRPC zod inputs (1.53M) by 2.4×             |
| `types-completion-zod`           | Autocomplete as the API grows, at 1000 endpoints (createRequest, z.infer)        | 75.3 ms     | 1 of 4 | **leads** oRPC zod inputs (1.68 s) by 22×             |
| `types-diagnostics-zod`          | Red squiggles as the API grows, at 1000 endpoints (createRequest, z.infer)       | 1.22 s      | 1 of 4 | **leads** oRPC zod inputs (2.23 s) by 1.8×            |
| `types-memory-zod`               | Compiler memory for 1000 endpoints (createRequest, z.infer)                      | 280 MB      | 1 of 4 | **leads** oRPC zod inputs (559 MB) by 2.0×            |
| `types-editor-load-zod`          | Opening a file of a 1000 endpoint API (createRequest, z.infer)                   | 2.11 s      | 1 of 4 | **leads** oRPC zod inputs (3.18 s) by 1.5×            |
| `types-hover-zod`                | Hover with 1000 endpoints (createRequest, z.infer)                               | 78.5 ms     | 1 of 4 | **leads** oRPC zod inputs (1.72 s) by 22×             |
| `bundle-data`                    | Data layer in the bundle, without React (with fetch)                             | 23.4 KB     | 2 of 3 | 3.0× behind TanStack Query with fetch (7.8 KB)        |
| `bundle-data`                    | Data layer in the bundle, without React (with axios)                             | 45.4 KB     | 2 of 2 | 1.5× behind TanStack Query with axios (29.4 KB)       |
| `bundle-react`                   | React data fetching stack in the bundle (with fetch)                             | 32.4 KB     | 4 of 4 | 4.6× behind SWR with fetch (7 KB)                     |
| `bundle-react`                   | React data fetching stack in the bundle (with axios)                             | 54.5 KB     | 3 of 3 | 1.9× behind SWR with axios (28.6 KB)                  |
| `bundle-react-graphql`           | React data fetching over GraphQL in the bundle (GraphQL adapter)                 | 47.3 KB     | 3 of 4 | 4.3× behind urql document cache (11.1 KB)             |
| `bundle-graphql`                 | GraphQL client in the bundle (GraphQL adapter)                                   | 37.9 KB     | 3 of 4 | 3.9× behind urql document cache (9.8 KB)              |

## What is still behind, by how much it costs

### 1. A request instance is heavy to create

**Shows in:** `data-dedup-time-rest`, `data-dedup-time-graphql`, `react-mount-distinct-rest`, and a little in
`data-request-rest` and `data-burst-rest`.

The first version of this item said the clone is the largest part of a `send()`. Timed on its own it is not: `clone()`
costs 0.68 µs, about 3% of a `send()`. Of that, the constructor takes 0.26 to 0.31 µs (it creates about 45 methods as
closures on the instance, and the hooks object), the params mapper 0.14 µs, and the rest copies the fields. Copying the
fields without going through `toJSON()` was measured and makes a clone 6% faster, so it was left as it is.

The clone matters where clones are made in bulk. Every one of 1000 identical reads still clones the request before it
can join the one in flight, because the keys are only known after the clone. Once the code is warm that is about a third
of each call (0.68 of 1.85 µs). In a fresh process it is most of it: the profile of the first five bursts is 22% garbage
collection and the clone with its constructors is the largest function after it, because 5000 instances with 45 closures
each are created and thrown away.

**Change:** methods on the prototype instead of closures per instance. Methods that users destructure
(`const { send } = request`) stop working, the emitted types change from properties to methods, and the SDK proxy would
call the methods with the proxy as `this`. That is a breaking change and needs a decision first.

**Verify:** `pnpm bench internals data`, `pnpm exec tsx src/profile/profile.ts dedup`.

### 2. A `send()` does twice the work of the `fetch` it wraps

**Shows in:** `data-request-rest` (1.5× behind TanStack Query), `data-burst-rest` (1.4×), `runtime-overhead-get` (1.6×
behind ofetch), `runtime-overhead-post` (1.7×).

`pnpm exec tsx src/profile/stages.ts`, one `send()` on the last build with `fetch` answering from memory:

| Stage                                          | Time     |
| ---------------------------------------------- | -------- |
| `send()` until the dispatcher gets the request | 1.58 µs  |
| Dispatcher until the adapter is called         | 1.67 µs  |
| Adapter until `fetch` is called                | 2.12 µs  |
| `fetch`                                        | 4.54 µs  |
| Adapter: body, parsing, response               | 5.04 µs  |
| Dispatcher: events, cache, resolving `send()`  | 5.25 µs  |
| Whole `send()`                                 | 20.42 µs |

A plain `fetch` with `json()` of the same response takes 6.12 µs, so about 14 µs are HyperFetch's own: 5.4 µs before
`fetch` and about 8.7 µs after it. No function stands out in a profile, and garbage collection is its largest entry. The
second round skipped single steps. What is left is the shape of the path: every request goes through the queue, the
events and the lifecycle of the adapter, also when it uses no queueing, retry, progress or offline handling.

**Change:** a short path through the dispatcher and the adapter for a request that uses none of them, with the full path
taken as soon as one of them is on, and fewer objects, closures and promises per request. Nothing a user can see may
change, so it needs a plan of its own and a spec for every feature that leaves the short path.

**Verify:** `pnpm exec tsx src/profile/stages.ts`, `pnpm exec tsx src/profile/compare.ts <dist before>`,
`pnpm bench data runtime react`.

### 3. A render of `useFetch` still builds a request and its key

**Shows in:** `react-mount-shared-rest` (1.6× behind SWR), `react-remount-rest` (1.7× behind TanStack Query),
`react-refetch-shared-rest` (1.8×), `react-cache-write-rest` (1.9×).

After the second round a mounted hook is one store, 11 React hooks a render, handlers created once and one comparison
per cache event. A profile of a cache push to 1000 hooks shows what is left of HyperFetch's own:

- **The key that tells a hook its request changed**, a `JSON.stringify` of the request: about a tenth. It is kept per
  request instance, and a component that writes `useFetch(getUser.setParams({ userId }))` passes a new instance on every
  render.
- **The clone and the constructor behind that `setParams`** (item 1): about a tenth.
- **`useFetch`, `useTrackedState` and the two functions that take a cache event**: about a fifth.

The rest is React rendering 1000 components and native time, which every row pays. An unmount is 87% React and native
time, so nothing in the hook moves it.

**Change:** after item 1, a request that carries a cheap key of its own, so a render with a new instance of the same
request costs a comparison of two strings instead of a clone and a serialization. That is a change in core. One
subscription per cache key was built and measured and does not pay (see the second round).

**Verify:** `pnpm bench react`, `pnpm exec tsx src/profile/react.ts hyper-fetch refetch`.

### 4. The bundle is the code a request runs

**Shows in:** `bundle-data` (23.4 KB gzip against 7.8 KB), `bundle-react` (32.4 KB against 7 KB), `bundle-graphql`.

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

### 5. The GraphQL adapter loads the `graphql` parser at startup

**Shows in:** `startup-load-graphql` (7.4× behind urql), `memory-footprint-graphql` (12×), `bundle-graphql` (3.9×).

`print` and `parse` from `graphql` are most of the adapter's bundle and of its startup time. Since the first round a
document is parsed once, so the parser is now only needed to find the operation name and type of a string, and to print
a syntax tree. A small scanner can find the name and type of a string without the parser, which would let apps that pass
strings or pre-printed documents skip `graphql` at runtime.

**Verify:** `pnpm bench startup bundle --only=hyper-fetch-graphql,urql`.

### 6. Each cached entry keeps its own timer

**Shows in:** `memory-per-entry-rest` (2.67 KB against 2.39 KB), `memory-per-entry-graphql`.

The timers no longer keep the process alive and are not re-created on every write, but there is still one per entry. The
public `garbageCollectors` map and its specs depend on that. One timer for the entry that expires next would need that
map to change, so it waits for a major.

## Not a speed problem, found on the way

- **No one-call cache insert.** `client.cache.set` wants a whole response with timestamps and flags, and
  `client.cache.update` only changes an entry that exists. Seeding the cache from a server response takes a helper
  (`src/shared/hf-cache.ts`), where TanStack Query has `setQueryData`.
- **No leak, but the heap of a page creeps.** Over 100 000 requests in Node the heap levels off (107 KB of growth across
  the last 80 000). Over 60 remounts of 500 components it grows by about 200 KB, twice what TanStack Query leaves, in
  steps. That is about 7 bytes a mount and under the limit of the leak check, and the second round of work on the hooks
  did not change it; worth a heap snapshot diff.
- **The React suite followed the garbage collector.** Every phase is timed once per page, so a collection that moved
  from one phase to the next moved two charts in opposite directions, as it did for the refetch and the cache push in
  the second round. The suite now runs a full collection before every timed phase, for every row. The remount is the
  phase that pays for it: after the collection that follows an unmount it is 15% to 47% slower for six of the seven
  rows, HyperFetch and RTK Query the most. What the collection clears there is not known yet and is worth a profile.
- **`getBounceData` reads the bounce state on every render of `useFetch`**, which marks it as observed, so the hook
  renders when it changes whether or not the component reads `bounce`.
- **A failed page of an infinite query was requested in a loop** (`@hyper-fetch/db`). The live query notifies as soon as
  it starts a page, that change came back into the code filling the window, and a page that failed was asked for again
  for as long as the backend failed. The spec of a failing page passed by timing: the hidden second request reached the
  server after the test had turned the failure off. Skipping the unused interceptor steps made the request arrive sooner
  and the spec fail. It is fixed with specs that fail on the old timing too. A faster request path is a change in timing
  for every package built on core, so their suites are part of checking it.
- **Reading a body through the stream reader is not slower** than `response.json()` in Node
  (`pnpm exec tsx src/profile/body-read.ts`), so the adapter's progress support costs nothing there.
