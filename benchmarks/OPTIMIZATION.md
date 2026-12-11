# Making HyperFetch the fastest

What the benchmarks found, what the four rounds of work changed, and what is still behind. Every open item names the
chart that shows the gap, the code that causes it, and the command that proves a change worked.

Numbers come from the run stored in `results/` (`ROUNDS=5`). Timings were taken on a busy machine, so read them as
ratios; counts, sizes and profile shares do not depend on the load. Every suite was run again at the end of the fourth
round, in one run of 4.9 hours, the React charts with a garbage collection before every timed phase.

In short: the types are the strong side (first in every chart where the API types come from zod, and the fastest
autocomplete and hover of any typed client). The first round, built on one rule, **a feature costs nothing until it is
used**, halved the cost of a request, put the GraphQL adapter ahead of urql and Apollo Client on cached reads and on a
burst of requests, and brought the hooks from 1.5 to 9 times behind the fastest library to 1.3 to 2.9 times behind. No
feature was removed. TanStack Query and SWR still lead the REST data layer and the hooks.

The second round had two parts. On the request path it took a sixth off a request and nearly halved the time to answer
identical reads once the code is warm, for 1.4 KB of gzip more in an app. In a mounted hook it took a quarter off a
refetch and off a cache push to 1000 hooks and a tenth off a remount, which leaves the hooks 1.3 to 1.9 times behind the
fastest library. None of the goals of the hooks was reached, and what is left is mostly outside the hook.

The third round went back to both, with every step judged by two builds taking turns and kept only at 3% or more. On the
request path a call that is answered from the cache or joins a request in flight no longer builds a request: 1000
identical reads and a cached read are both more than twice as fast, and a request is a tenth cheaper. In the hooks a
render no longer serializes its request, which took a quarter off a refetch and a third off a cache push to 1000
components, and a tenth or more off a mount and a remount. It cost 1.5 KB of gzip and changed no emitted type a user can
see.

The fourth round started from a page with the least a hook on core can do, which was faster than every other library:
the gap of the hooks was all in `@hyper-fetch/react`. `useFetch` became one store per hook, and the hooks that show one
key share its listeners, which took a sixth to a fifth off a mount, a refetch, a cache push and a remount, and a seventh
off an unmount. In core a clone no longer parses its endpoint, a cache write does no throwaway work and the cache has
one timer instead of one per entry: HyperFetch now leads TanStack Query on the cache write, the cache read and the heap,
per entry and once loaded. The types of the tRPC and oRPC SDKs cost a fifth less, and a Hono app of 500 mounted routers
is typed again. The charts are fair in two more places: SWR outside React and a typed backend's bare client are drawn
and no longer ranked, and each typed backend is also timed inside TanStack Query, as apps call it. Every chart below
is from the full run at the end of the fourth round: HyperFetch is first on 41 of the 125 and level on 20 more.

## What the first round changed

The run before the work against the run after it, for the charts that moved. Charts that are not listed stayed within
5%, or only moved with the load of the machine (the timings of the type checker: its instantiation counts and memory are
identical).

| Chart                          | What                                          | Before         | After     | Change | Best other library now   |
| ------------------------------ | --------------------------------------------- | -------------- | --------- | ------ | ------------------------ |
| `runtime-overhead-get`         | Cost of one GET request (HTTP adapter)        | 21 µs          | 14.8 µs   | 1.4×   | ofetch, 8 µs             |
| `runtime-network-burst`        | 200 requests in flight (HTTP adapter)         | 13.4 ms        | 11.1 ms   | 1.2×   | ofetch, 8.9 ms           |
| `data-request-rest`            | Cost of one request                           | 55.73 µs       | 25.5 µs   | 2.2×   | TanStack Query, 14.27 µs |
| `data-burst-rest`              | 200 different requests at once                | 13.1 ms        | 5.6 ms    | 2.3×   | TanStack Query, 3.2 ms   |
| `data-dedup-time-rest`         | Time to answer 1000 identical reads           | 41.9 ms        | 7.5 ms    | 5.6×   | TanStack Query, 1.9 ms   |
| `data-cache-read-rest`         | Reading data that is already cached           | 1.7 µs         | 1.14 µs   | 1.5×   | TanStack Query, 0.81 µs  |
| `data-cache-write-rest`        | Writing a response into the cache             | 2.37 µs        | 1.17 µs   | 2.0×   | TanStack Query, 0.91 µs  |
| `memory-footprint-rest`        | Heap used once the library is loaded          | 1.16 MB        | 0.9 MB    | 1.3×   | TanStack Query, 1.2 MB   |
| `data-dedup-requests`          | 1000 reads of one resource (GraphQL)          | 1,000 requests | 1 request | 1000×  | 1 request                |
| `data-request-graphql`         | Cost of one request (GraphQL)                 | 84.39 µs       | 33.08 µs  | 2.6×   | urql, 30.26 µs           |
| `data-burst-graphql`           | 200 different requests at once (GraphQL)      | 18.7 ms        | 7.6 ms    | 2.5×   | urql, 11 ms              |
| `data-dedup-time-graphql`      | Time to answer 1000 identical reads (GraphQL) | 506 ms         | 9.5 ms    | 53×    | urql, 4.5 ms             |
| `data-cache-read-graphql`      | Reading cached data (GraphQL)                 | 14.07 µs       | 1.3 µs    | 11×    | urql, 3.09 µs            |
| `data-cache-write-graphql`     | Writing a response into the cache (GraphQL)   | 15.93 µs       | 1.49 µs   | 11×    | Apollo Client, 27.19 µs  |
| `react-mount-shared-rest`      | 1000 components, one resource                 | 106 ms         | 64.5 ms   | 1.6×   | SWR, 39.8 ms             |
| `react-mount-distinct-rest`    | 1000 components, 1000 resources               | 301 ms         | 237 ms    | 1.3×   | SWR, 170 ms              |
| `react-remount-rest`           | Coming back to a cached screen                | 15 ms          | 10.8 ms   | 1.4×   | TanStack Query, 6.3 ms   |
| `react-refetch-shared-rest`    | Refetching 1000 subscribers                   | 28.7 ms        | 23.6 ms   | 1.2×   | TanStack Query, 8.2 ms   |
| `react-cache-write-rest`       | Pushing new data to the screen                | 25.4 ms        | 12.5 ms   | 2.0×   | TanStack Query, 6.3 ms   |
| `react-unmount-rest`           | Unmounting 1000 components                    | 33 ms          | 5.5 ms    | 6.0×   | SWR, 3.7 ms              |
| `react-mount-shared-graphql`   | 1000 components, one resource (GraphQL)       | 127 ms         | 69.6 ms   | 1.8×   | urql, 60.9 ms            |
| `react-remount-graphql`        | Coming back to a cached screen (GraphQL)      | 30.2 ms        | 12.2 ms   | 2.5×   | urql, 8.6 ms             |
| `react-refetch-shared-graphql` | Refetching 1000 subscribers (GraphQL)         | 315 ms         | 23.8 ms   | 13×    | urql, 15.8 ms            |
| `react-cache-write-graphql`    | Pushing new data to the screen (GraphQL)      | 31.4 ms        | 14.7 ms   | 2.1×   | Apollo Client, 38.4 ms   |
| `react-unmount-graphql`        | Unmounting 1000 components (GraphQL)          | 28.9 ms        | 5.6 ms    | 5.2×   | urql, 3.2 ms             |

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
  options only then: 4,120 to 6,975 requests a second.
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

| What                                                 | Before   | After    | Change | Measured                   |
| ---------------------------------------------------- | -------- | -------- | ------ | -------------------------- |
| 1000 identical reads at once, warm                   | 3.17 ms  | 1.71 ms  | 1.82×  | One process, taking turns  |
| 1000 identical reads over HTTP, as the chart runs it | 5.36 ms  | 3.90 ms  | 1.37×  | 10 fresh processes, median |
| 1000 identical reads, the first five bursts          | 21.9 ms  | 15.5 ms  | 1.4×   | 30 fresh processes, median |
| 200 different requests at once                       | 4.15 ms  | 3.40 ms  | 1.24×  | One process, taking turns  |
| 200 different requests at once                       | 7.10 ms  | 6.42 ms  | 1.11×  | 16 fresh processes, best   |
| 200 different requests at once (GraphQL)             | 9.02 ms  | 7.82 ms  | 1.15×  | 16 fresh processes, best   |
| Cost of one request                                  | 27.21 µs | 22.89 µs | 1.17×  | One process, taking turns  |
| Cost of one request                                  | 28.2 µs  | 25.9 µs  | 1.09×  | 14 fresh processes, median |
| Cost of one request (GraphQL)                        | 39.7 µs  | 36.4 µs  | 1.09×  | 16 fresh processes, best   |
| The HTTP adapter called on its own                   | 13.99 µs | 12.12 µs | 1.15×  | One process, taking turns  |
| Creating a request id                                | 0.585 µs | 0.046 µs | 13×    | One process                |
| Listening for a request event and stopping           | 0.43 µs  | 0.21 µs  | 2.0×   | One process                |

The rows measured in one process compare the last build of the round with the build before it (a second run gave 1.91×,
1.29×, 1.19× and 1.15×). The rows measured in fresh processes were taken two commits earlier: before the listeners were
counted without sorting their names, which made a `send()` another 1.04× faster, and before the interceptor steps were
skipped, which made it 1.09× faster again.

The price is size: an app that uses core ships 1.4 KB of gzip more (22.0 to 23.4 KB). The table of event groups adds 0.7
KB, the shared listeners 0.6 KB and the checks for interceptors 0.1 KB. Shorter names for the groups would take part of
the first back.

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

The round has a cost in size: an app with core and the hooks grows from 30 to 32.4 KB gzip, 1.4 KB of it from the work
on core in the same round and about 1 KB from the hooks.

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

## What the third round changed on the request path

The third round took items 1 and 2 of the list below as far as they go without changing what a user can see. Every step
was judged by two builds taking turns in one process (`src/profile/compare.ts`), kept only at 3% or more on the number
it named, and checked against the emitted types of `packages/core/dist`, which did not change apart from one internal
field.

The whole round against the build it started from, 100 rounds:

| What                           | Before   | After    | Faster |
| ------------------------------ | -------- | -------- | ------ |
| `send()`, one after another    | 21.60 µs | 19.69 µs | 1.10×  |
| The HTTP adapter alone         | 11.33 µs | 10.93 µs | 1.04×  |
| 200 different requests at once | 3.17 ms  | 2.99 ms  | 1.06×  |
| 1000 identical reads at once   | 1.56 ms  | 0.66 ms  | 2.38×  |
| A read answered from the cache | 0.89 µs  | 0.40 µs  | 2.23×  |

Before the round one `send()` created 39 promises, took 13 turns of the microtask queue and allocated about 40 KB,
against 18 promises, 5 turns and about 12 KB for a plain `fetch` with `json()` of the same response
(`src/profile/stages.ts` counts all three). After it: 33 promises and 10 turns.

What was kept:

- **The dispatcher reads its queue without copying it.** One request copied the queue five times and built the names of
  ten events nobody listened for. The dispatcher now reads the queues of its own storage as they are stored, and its
  emitter counts listeners the way the request manager's does. A custom storage and a queue restored as JSON are still
  resolved on every read. One `send()` went from 20.58 to 18.33 µs in the stage profile.
- **A call that joins or reads the cache builds no request.** `send()` cloned the request before it looked at the cache
  or the dispatcher. A call that is answered from the cache or joins a request in flight now computes the keys the clone
  would get and is answered without it, when nobody can tell the difference: default key mappers, no response mapper,
  hooks or optimistic update on the request, and nobody told about deduplicated calls. 1000 identical reads went from
  1.73 to 1.00 ms and a cached read from 0.95 to 0.55 µs. It is also the largest size cost of the round, 574 B.
- **`send()` resolves with the promise of the response.** `send()` and `sendRequest` were `async` functions returning
  another promise, so a response passed three promises before the caller heard it. Six promises and three turns less per
  call: 1000 identical reads 0.87 to 0.68 ms, a cached read 0.55 to 0.45 µs. Two orders pinned by the new ordering spec
  changed, both to "the caller hears earlier".
- **A one-piece body is not copied and the decoder is shared.** The adapter alone went from 11.36 to 10.65 µs.
- **A request makes its listener lists with its first listener.** Every request was born with eight empty lists for
  `$hooks`. `setParams` went from 639 to 594 ns and a clone from 572 to 500 ns. `$hooks` keeps its twelve members.
- **`runResponseMapper` returns before preparing anything** for a request without a mapper. Every hook of a request
  calls it with every response.

What was measured and dropped:

- **Building log entries and plugin payloads only for someone who reads them.** 1.00× to 1.03×. The specs written for it
  stayed: they pin every log and plugin call of a request in flight.
- **`$hooks` as a lazy accessor.** 3% on a mount, 4% on a refetch and 10% on a cache push under the hooks, and
  `new Request` from 283 to 241 ns. It turns a documented property into a getter in the emitted types and takes it out
  of `Object.keys(request)`, so it was decided against: `$hooks` stays a property.
- **A lighter request instance** (methods created on first use) was not built. After the listener lists moved, the field
  initializers of a request are about 0.3% of a mount by profile, and the change would turn 45 properties into accessors
  in the emitted types.

Found by the counters and left for later: structural sharing of the response allocates about 3.5 KB per `send()`, and
the small Maps a request keeps about 1.7 KB.

## What the third round changed in the hooks

The same rules, judged by `src/profile/compare-react.ts`: two builds of core and of the hooks in one browser, taking
turns, with the page and the phases of the `react` suite. Against the builds from before the hooks work, 1000
components, 21 rounds:

| What                    | Before   | After    | Faster |
| ----------------------- | -------- | -------- | ------ |
| Mount, one user         | 54.3 ms  | 48.5 ms  | 1.12×  |
| Refetch, one user       | 14.6 ms  | 11.9 ms  | 1.24×  |
| Push into the cache     | 11.4 ms  | 8.8 ms   | 1.33×  |
| Unmount                 | 4.8 ms   | 4.5 ms   | 1.07×  |
| Mount, 1000 users       | 196.4 ms | 191.2 ms | 1.02×  |
| Refetch, 1000 users     | 147.8 ms | 141.5 ms | 1.04×  |
| Back to a cached screen | 14.2 ms  | 11.7 ms  | 1.21×  |

The changes of the request path gave the hooks nothing on their own (0.99× to 1.03×): a mounted hook was not waiting for
core.

What was kept:

- **A render no longer serializes its request.** `useFetch(getUser.setParams({ userId }))` passes a new request with
  every render, and the hook serialized all 37 fields of it to learn whether it changed. A request made by `setParams`,
  `setQueryParams` or `setPayload` now remembers the request it came from (a **variant** and its **origin**, see
  `CONTEXT.md`), and its key is the key of the origin, serialized once for all its variants, with those three values.
  Mount 58.2 to 54.0 ms, refetch 16.5 to 14.7 ms, cache push 12.3 to 11.3 ms, remount 14.7 to 13.1 ms. One documented
  difference: a variant and an equal request built in another order of setters have different keys.
- **A changed result is built with less.** The result lists its 32 fields instead of spreading the actions and the
  callbacks into it, the `bounce` object is kept while its values are the same, a cache event is compared in a loop that
  allocates nothing until something differs, and what the callbacks receive is built only in a hook that has a callback.
  Refetch 13.7 to 12.4 ms, cache push 10.3 to 9.6 ms.
- **A hook is created with what it uses.** The hooks of a client share a logger, the bounce controller is created by the
  first render that turns `bounce` on, and the three collections only `useSubmit` fills are created with their first
  entry. Mount 50.4 to 48.5 ms, unmount 4.7 to 4.5 ms.

What was measured and dropped:

- **Reading the cache once on a mount.** Skipping the second pass over data the render already used gave 1.01× to 1.02×.
  Half of the library's time on a remount is sending the revalidation request, not reading the cache.
- **The stores of a hook as classes.** Creating the three stores is about 2.4% of a mount by profile.
- **Copying the result from an object built once per hook.** 42 B smaller and 3% slower than listing the fields.
- **`@hyper-fetch/react` built with React Compiler.** `src/profile/compiled-hooks.ts` runs the compiler over the built
  hooks. It memoizes seven small ones and declines `useFetch`, `useSubmit`, `useCache`, `useTrackedState` and
  `useRequestEvents`, which read refs during render, so the hooks on the charts come out byte for byte the same.

Not a speed problem, fixed on the way: a hook kept the id of every request it ever answered (`useFetch` with `refresh`
and every `useSubmit`). The ids are now forgotten once nothing can ask about them.

The round cost 1,493 B minified and gzipped, 1,089 B in core and 404 B in the hooks, against a budget of 2 KB.

Found and not changed: the SDK proxy builds a new request on every property access, so `sdk.users.$get` written inline
in a component is a request without an origin on every render and is still serialized. Caching it would change what
`setMock` on an SDK leaf does, so it needs a decision of its own.

## What the third round changed in `@hyper-fetch/db`

The `db` suite showed every write at 10,000 rows 5 to 8 times slower than TanStack DB. A live query kept its keys in
order one row at a time, but built its whole result again on every change: one select per row and a pass over every
cached selection. Loading goes through a query that stays subscribed, so an app with 10,000 rows has a 10,000 row query
open, and every write paid for all of it.

- **A write moves only its own rows in a result.** The selected rows of the window are kept next to the ordered keys and
  patched by the same moves, and a result whose rows did not change keeps its array. A change to joined rows, an inner
  join or a reload still builds the result again.
- **A change to joined rows does not walk the result to attach joins.** The joined rows to load follow the query's own
  rows, which did not change.
- **The fields one write sets share one record** of when they were written, instead of one per field.

The `db` suite before and after, 10,000 rows, 5 rounds each:

| Chart             | What                                | Before  | After  | Best TanStack DB row |
| ----------------- | ----------------------------------- | ------- | ------ | -------------------- |
| `db-update`       | A visible issue changes             | 2.5 ms  | 0.2 ms | 0.4 ms               |
| `db-delete`       | A visible issue is deleted          | 2.8 ms  | 0.2 ms | 0.3 ms               |
| `db-join-rename`  | An author is renamed                | 3.2 ms  | 0.3 ms | 0.6 ms               |
| `db-rollback`     | A failed write is rolled back       | 2.8 ms  | 0.5 ms | 0.6 ms               |
| `db-optimistic`   | Optimistic update, until confirmed  | 4.7 ms  | 0.5 ms | 1.9 ms               |
| `db-many-queries` | One row changes under 1,000 queries | 2.4 ms  | 0.2 ms | 1.6 ms               |
| `db-memory-row`   | Heap per row                        | 1,236 B | 892 B  | 886 B                |

A model spec (`packages/db/__tests__/integration/live-results.model.spec.ts`) runs random optimistic updates, deletes
and server writes against four query shapes, and checks each result against a plain filter, sort and slice, and that
rows and results that did not change keep their objects.

## What the fourth round changed in the hooks

Before changing anything, a page was written with the least a hook on core can do (`useSyncExternalStore` on the cached
data, one cache listener and `cache.observe` per key, one effect that sends the request when the cache is empty or
invalidated). It was faster than TanStack Query and SWR on every row: mount 32.8 ms, refetch 7.4 ms, cache push 5.8 ms,
unmount 2.9 ms, against useFetch's 51.9, 13.4, 9.3 and 4.7 ms on the same machine. Core was not what kept the hooks
behind: the whole gap was in `@hyper-fetch/react`, spread over three stores per hook built from closures, about twelve
React hooks, four effects, five emitter listeners and the handling of every event by every hook.

Judged by `src/profile/compare-react.ts`, 1000 components, 15 rounds, the builds of core and the hooks from before the
round against the end of it:

| What                    | Before   | After    | Faster |
| ----------------------- | -------- | -------- | ------ |
| Mount, one user         | 55.5 ms  | 43.8 ms  | 1.28×  |
| Refetch, one user       | 13.8 ms  | 11.4 ms  | 1.22×  |
| Push into the cache     | 10.1 ms  | 8.3 ms   | 1.21×  |
| Unmount                 | 5.0 ms   | 4.2 ms   | 1.16×  |
| Mount, 1000 users       | 205.9 ms | 197.6 ms | 1.04×  |
| Refetch, 1000 users     | 153.7 ms | 146.2 ms | 1.05×  |
| Back to a cached screen | 13.1 ms  | 10.2 ms  | 1.26×  |

The rows with 1000 different resources barely move: there every component has its own key, so nothing is shared, and
most of the time is the 1000 requests. Renders per component are unchanged (two on a mount, one on a refetch and a
push).

What was kept:

- **One store per `useFetch` and one set of listeners per key.** A hook is one class with one subscription and two
  effects. The hooks that show one key share the listeners of its response, invalidation and deletion and its
  observation of the cache through a hub, which the first hook starts and the last one stops; a callback that throws in
  one hook still lets the others run. Each hook keeps its own listeners of the data and the loading of the key, as the
  devtools count those as its observers. A hook also keeps its own selector, callbacks and local changes (`setData` and
  the others), and the result and its types are the same. `useTrackedState` and `useRequestEvents` are unchanged for
  `useSubmit` and `useCache`. Mount 1.24× faster, refetch 1.18×, cache push 1.16×, unmount 1.31×, back to a cached
  screen 1.19×.
- **A hook with nothing to do with a response returns at once.** Without response callbacks, a response mapper or the
  debug mode, a hook still ran the mapper check and built the log arguments. The update key of a variant also stopped
  serializing its keys, which are strings, with every render. Refetch and cache push 1.03×.
- **A clone does not parse its endpoint again** (in core, below). Every render that calls `setParams` makes one.

What was measured and dropped:

- **Two effects instead of four** in the old three-store hook, and **a next state shared by the hooks of one event**
  (copy on write): 0.96× to 1.03×, noise. The rewrite made both moot.

Fixed on the way, each with a spec seen failing first:

- **`refetch()` after unmount started polling.** A `useFetch` with `refresh` started a refresh timer nobody cleared, and
  sent a request every refresh time for as long as the page lived. The timer now starts only while the hook is mounted.
- **A hook mounted during an event of its key got that event** (never released: the hub came with the rewrite).
- **The devtools showed one observer per key** however many components showed it (never released). They count the
  listeners of the data and the loading of a key, and the hub had one of each for all its hooks. Each hook listens for
  these two again, which gave back part of the gain on an unmount: 3.4 to 3.8 ms, and up to 4% on the other rows.

## What the fourth round changed in core

- **A clone does not parse its endpoint again.** The segments of the endpoint are kept with the request options, which
  every clone shares, and are parsed again only when the endpoint changes. With the default mappers the query key reuses
  the cache key. `setParams` 545 to 441 ns, 780 to 535 ns with query params.
- **A cache write without throwaway work.** The response is copied once, straight into the stored entry; structural
  sharing copies a part only once it differs; the logs and the plugin data are built only for a logger in the debug mode
  or a plugin, read at each call; the lazy storage is called only when there is one; and the cache emits an event only
  when something listens. Writing the same data 2.92 to 2.04 µs, equal new data 2.94 to 2.03 µs.
- **Less heap for every key a client has used.** One detached garbage collection timer for the whole cache, set to the
  earliest check, instead of one per entry (a timer with its closure is about 440 B), and the dispatcher drops a queue
  once it drains. `garbageCollectors` keeps its type and its keys. Heap per cached response 2.12 to 1.69 KB in one
  process.

The `data` suite before and after (5 rounds each):

| Chart                      | Before  | After   | TanStack Query |
| -------------------------- | ------- | ------- | -------------- |
| `data-request-rest`        | 18.2 µs | 16.6 µs | 14.8 µs        |
| `data-burst-rest`          | 4.5 ms  | 4 ms    | 3.4 ms         |
| `data-cache-read-rest`     | 0.55 µs | 0.46 µs | 0.84 µs        |
| `data-cache-write-rest`    | 1.09 µs | 0.77 µs | 0.87 µs        |
| `memory-per-entry-rest`    | 2.67 KB | 2.15 KB | 2.32 KB        |
| `memory-footprint-rest`    | 1.24 MB | 1.07 MB | 1.2 MB         |
| `memory-per-entry-graphql` | 3.21 KB | 2.77 KB | urql 1.94 KB   |

Fixed on the way, each with a spec seen failing first: a check of the garbage collection that throws no longer stops the
others; a timer cleared by hand with `clearTimeout` is set again by the next write; the checks of elements observed and
released again and again no longer pile up in the schedule; and the declarations no longer name `NodeJS.Timeout`.

What was measured and dropped:

- **Fewer payloads built per request** (planned as its own step). The cache write and the hooks removed the ones that
  showed in a profile; the rest were under the 3% bar.
- **The rest of the request path** (`getAdapterBindings` closures, the running-request payloads). Under 3% each.
- **A clone with `Object.assign` instead of a spread**: 566 to 596 ns, slower.

## What the fourth round changed in the types of typed backends

First, a spec in core, react, trpc, orpc, hono and elysia put the types a user meets in a snapshot: the hover text of
every request, the options of `send()` and `submit()` and whether they may be left out, the response, the setters and
the keys of `$configure`. Every step below left the snapshots as they were.

- **tRPC and oRPC schemas build each procedure's request directly**, instead of building a `RequestModel` and taking it
  apart with five `Extract` types. 7.4% and 6.5% fewer instantiations for a 100-resource router.
- **A schema can build its requests with the client of the SDK** (`SdkSchemaBuilder`, a new export of core). `createSdk`
  built every request of a generated schema a second time with its client; tRPC and oRPC now hand it a builder instead,
  so each request is built once. 17.6% and 15.4% fewer instantiations for 100 procedures. A router nested more than 10
  levels deep gets the client's types at every level, where it got the generic `ClientInstance` from the eleventh on.
- **`send()` decides whether it needs its options from the payload, params and query params alone**, instead of
  inferring them from the whole options type. The same answer for all 20,736 cases of a matrix of values and set flags.
- **Hono merges the schemas of mounted routers in one pass.** The old merge looked up every path in every schema of the
  union. 11% fewer instantiations with 100 mounted routers, and an app of 500 no longer stops with TS2589 and an untyped
  SDK. Building the Hono schema with the client as well saved 2.8%, under the bar, so Hono and Elysia keep the old path.

The `clients` suite before and after, at 1000 endpoints:

| Chart                         | Before  | After   | The backend's own client |
| ----------------------------- | ------- | ------- | ------------------------ |
| `clients-instantiations-trpc` | 2.28M   | 1.78M   | 1.56M                    |
| `clients-instantiations-orpc` | 2.59M   | 2.08M   | 1.53M                    |
| `clients-instantiations-hono` | 7.27M   | 5.95M   | 4.87M                    |
| `clients-memory-orpc`         | 822 MB  | 704 MB  | 583 MB                   |
| `clients-memory-hono`         | 1428 MB | 1306 MB | 1060 MB                  |

These are the numbers measured for each commit. The rows of `results/clients.json` come from the full run at the end of
the round.

## What the fourth round changed in the charts

- **SWR outside React is not a best other library.** Its retries, deduplication and revalidation live in `useSWR`, so in
  the `data` suite it is a cache around `fetch`. The rows stay, say so under the name and carry `compare: false`, which
  the standings and the chart callouts skip. SWR stays a full competitor in the React charts.
- **Typed clients as apps call them.** Apps call tRPC, oRPC, Hono and Eden clients through TanStack Query, so each
  backend has a third row in the one-call chart: its client inside `QueryClient.fetchQuery`. HyperFetch runs in client
  mode there, so both keep a cache. The bare client stays as the floor: it says "no cache" under its name and carries
  `compare: false`, so like `fetch` it is drawn but never the best other library. HyperFetch leads tRPC + TanStack Query
  (55.1 against 62.4 µs), is level with oRPC's (50.1 against 48.9 µs), and is 1.2× behind Eden's and 1.5× behind Hono's.
- **The React suite runs every library on its defaults**, which the README now says: HyperFetch keeps a response fresh
  for 5 minutes, TanStack Query treats it as stale at once.
- **`compare-react.ts` takes a page of your own** (`OTHER_PAGE`, `CURRENT_PAGE`) and prints the renders per component,
  so an idea for the hooks can be measured before it is written into the package.

## Windowed live queries in `@hyper-fetch/db`

A query that shows the first rows of an order, such as the newest 50 open issues, kept every row that matched: about
4,000 keys at 10,000 rows, to show 50. The `db-memory-broad-query` case was added to measure it, with 100 such queries
open, each showing 50 to 149 rows.

- **A query that shows the first `limit` rows of an order holds only those.** Each collection keeps one sorted index per
  order, shared by every subscribed query that sorts by it. A query walks the index from the start until its window is
  full, and from its last row when a row leaves. Queries with joins, pages or no limit hold every match as before: joins
  load rows for every member, pages hold what the backend returned, and a query without a limit returns every match.
- **The index moves only the rows whose sort values changed**, found by binary search with the values that placed them,
  and sorts once instead when a batch moves more than an eighth of it.
- **A write that only changes fields the order does not read leaves the index as it is.**

Heap per open query, 10,000 rows, the same in every run:

| Case                             | Before   | After   | TanStack DB as installed |
| -------------------------------- | -------- | ------- | ------------------------ |
| 100 broad queries (50 to 149)    | 129.3 KB | 29.9 KB | 1,353.7 KB               |
| 1,000 narrow queries (about one) | 8.7 KB   | 9.7 KB  | 39.9 KB                  |
| Heap per loaded row              | 891 B    | 891 B   | 1,001 B                  |

The timing cases were run while the machine was loaded (load average above 20), and repeated runs of the same build
differed by up to six times, so they say nothing about this change. Run `pnpm bench db` on a quiet machine before
quoting them.

## Where HyperFetch stands

Every chart of the last run, from `pnpm standings`. The place is among the other libraries of the chart, and plain
`fetch` is left out.

Bundle sizes are no longer compared: a size chart of a small app says little about what a real one ships, so the suite
was removed. A stack of a library on top of axios is not a row either, HyperFetch's included: such a row measures axios.

| Chart | What | HyperFetch | Place | Against the best other library |
| --- | --- | --- | --- | --- |
| `runtime-overhead-get` | Cost of one GET request (HTTP adapter) | 10.7 µs | 2 of 5 | 1.4× behind ofetch (7.5 µs) |
| `runtime-overhead-post` | Cost of one POST with a JSON body (HTTP adapter) | 13.2 µs | 3 of 5 | 1.6× behind ofetch (8.1 µs) |
| `runtime-overhead-list` | Reading a 100 item list (HTTP adapter) | 172.9 µs | 2 of 5 | level with wretch (171.3 µs) |
| `runtime-network-burst` | 200 requests in flight at once (HTTP adapter) | 10.4 ms | 3 of 6 | 1.1× behind ofetch (9.1 ms) |
| `startup-load-rest` | Import and set up the client | 21.9 ms | 2 of 4 | 1.3× behind SWR with fetch (16.7 ms) |
| `startup-first-request-rest` | Import to first response | 42.7 ms | 3 of 4 | 1.2× behind SWR with fetch (35.9 ms) |
| `startup-load-graphql` | Import and set up the client (GraphQL adapter) | 81.1 ms | 3 of 4 | 7.5× behind urql document cache (10.8 ms) |
| `startup-first-request-graphql` | Import to first response (GraphQL adapter) | 106.3 ms | 3 of 4 | 3.5× behind urql document cache (30.4 ms) |
| `data-dedup-requests` | 1000 reads of one resource at once | 1 request | 1 of 5 | level with TanStack Query with fetch (1 request) |
| `data-dedup-requests` | 1000 reads of one resource at once (GraphQL adapter) | 1 request | 1 of 5 | level with TanStack Query with fetch (1 request) |
| `data-request-rest` | Cost of one request | 15.98 µs | 2 of 3 | 1.1× behind TanStack Query with fetch (14.04 µs) |
| `data-burst-rest` | 200 different requests at once | 4.2 ms | 2 of 3 | 1.3× behind TanStack Query with fetch (3.2 ms) |
| `data-dedup-time-rest` | Time to answer 1000 identical reads | 1.1 ms | 2 of 3 | 1.1× behind TanStack Query with fetch (1 ms) |
| `data-cache-read-rest` | Reading data that is already cached | 0.46 µs | 1 of 3 | **leads** TanStack Query with fetch (0.83 µs) by 1.8× |
| `data-cache-write-rest` | Writing a response into the cache | 0.79 µs | 1 of 3 | **leads** TanStack Query with fetch (0.88 µs) by 1.1× |
| `memory-per-entry-rest` | Heap kept per cached response | 2.15 KB | 1 of 3 | **leads** TanStack Query with fetch (2.43 KB) by 1.1× |
| `memory-footprint-rest` | Heap used once the library is loaded | 1.07 MB | 1 of 3 | **leads** TanStack Query with fetch (1.36 MB) by 1.3× |
| `data-request-graphql` | Cost of one request (GraphQL adapter) | 23.38 µs | 1 of 3 | **leads** urql (29.56 µs) by 1.3× |
| `data-burst-graphql` | 200 different requests at once (GraphQL adapter) | 5.1 ms | 1 of 3 | **leads** urql (10.7 ms) by 2.1× |
| `data-dedup-time-graphql` | Time to answer 1000 identical reads (GraphQL adapter) | 2.2 ms | 2 of 3 | 1.2× behind urql (1.8 ms) |
| `data-cache-read-graphql` | Reading data that is already cached (GraphQL adapter) | 1.14 µs | 1 of 3 | **leads** urql (3.08 µs) by 2.7× |
| `data-cache-write-graphql` | Writing a response into the cache (GraphQL adapter) | 1.14 µs | 1 of 2 | **leads** Apollo Client (26.64 µs) by 23× |
| `memory-per-entry-graphql` | Heap kept per cached response (GraphQL adapter) | 2.77 KB | 2 of 3 | 1.4× behind urql (1.95 KB) |
| `memory-footprint-graphql` | Heap used once the library is loaded (GraphQL adapter) | 4.5 MB | 3 of 4 | 13× behind urql document cache (0.35 MB) |
| `react-requests-shared` | Requests for 1000 components | 1 request | 1 of 6 | level with TanStack Query with fetch (1 request) |
| `react-requests-shared` | Requests for 1000 components (GraphQL adapter) | 1 request | 1 of 6 | level with TanStack Query with fetch (1 request) |
| `react-renders` | Renders per component | 2 | 1 of 6 | level with TanStack Query with fetch (2) |
| `react-renders` | Renders per component (GraphQL adapter) | 2 | 1 of 6 | level with TanStack Query with fetch (2) |
| `react-mount-shared-rest` | 1000 components, one resource | 39.3 ms | 3 of 4 | 1.1× behind SWR with fetch (35.6 ms) |
| `react-mount-distinct-rest` | 1000 components, 1000 resources | 186 ms | 3 of 4 | 1.2× behind SWR with fetch (156 ms) |
| `react-remount-rest` | Coming back to a cached screen | 9.7 ms | 2 of 4 | 1.1× behind TanStack Query with fetch (8.6 ms) |
| `react-refetch-shared-rest` | Refetching 1000 subscribers | 10 ms | 3 of 4 | 1.1× behind TanStack Query with fetch (8.7 ms) |
| `react-refetch-distinct-rest` | Refetching 1000 queries | 139 ms | 3 of 4 | 1.1× behind SWR with fetch (121 ms) |
| `react-cache-write-rest` | Pushing new data to the screen | 7.1 ms | 2 of 4 | 1.2× behind TanStack Query with fetch (6.1 ms) |
| `react-unmount-rest` | Unmounting 1000 components | 3.6 ms | 3 of 4 | 1.2× behind SWR with fetch (3 ms) |
| `react-mount-shared-graphql` | 1000 components, one resource (GraphQL adapter) | 41.8 ms | 1 of 3 | **leads** urql (54.6 ms) by 1.3× |
| `react-mount-distinct-graphql` | 1000 components, 1000 resources (GraphQL adapter) | 204 ms | 2 of 3 | 1.2× behind urql (168 ms) |
| `react-remount-graphql` | Coming back to a cached screen (GraphQL adapter) | 9.2 ms | 1 of 3 | level with urql (9.6 ms) |
| `react-refetch-shared-graphql` | Refetching 1000 subscribers (GraphQL adapter) | 10.5 ms | 1 of 3 | **leads** urql (14.8 ms) by 1.4× |
| `react-refetch-distinct-graphql` | Refetching 1000 queries (GraphQL adapter) | 156 ms | 2 of 3 | 1.1× behind urql (145 ms) |
| `react-cache-write-graphql` | Pushing new data to the screen (GraphQL adapter) | 7.9 ms | 1 of 2 | **leads** Apollo Client (37.3 ms) by 4.7× |
| `react-unmount-graphql` | Unmounting 1000 components (GraphQL adapter) | 3.8 ms | 3 of 3 | 1.3× behind Apollo Client (2.9 ms) |
| `react-mount-shared-compiled-rest` | 1000 components, one resource | 38.7 ms | 3 of 4 | 1.1× behind SWR with fetch (36.2 ms) |
| `react-mount-distinct-compiled-rest` | 1000 components, 1000 resources | 189 ms | 3 of 4 | 1.2× behind SWR with fetch (159 ms) |
| `react-remount-compiled-rest` | Coming back to a cached screen | 9.9 ms | 2 of 4 | 1.2× behind TanStack Query with fetch (8.5 ms) |
| `react-refetch-shared-compiled-rest` | Refetching 1000 subscribers | 8.6 ms | 1 of 4 | level with TanStack Query with fetch (8.9 ms) |
| `react-refetch-distinct-compiled-rest` | Refetching 1000 queries | 138 ms | 2 of 4 | 1.1× behind SWR with fetch (123 ms) |
| `react-cache-write-compiled-rest` | Pushing new data to the screen | 4.9 ms | 1 of 4 | **leads** TanStack Query with fetch (6.5 ms) by 1.3× |
| `react-unmount-compiled-rest` | Unmounting 1000 components | 3.6 ms | 3 of 4 | 1.2× behind SWR with fetch (2.9 ms) |
| `react-mount-shared-compiled-graphql` | 1000 components, one resource (GraphQL adapter) | 39.5 ms | 1 of 3 | **leads** urql (53.7 ms) by 1.4× |
| `react-mount-distinct-compiled-graphql` | 1000 components, 1000 resources (GraphQL adapter) | 201 ms | 2 of 3 | 1.2× behind urql (169 ms) |
| `react-remount-compiled-graphql` | Coming back to a cached screen (GraphQL adapter) | 9.9 ms | 1 of 3 | level with urql (9.9 ms) |
| `react-refetch-shared-compiled-graphql` | Refetching 1000 subscribers (GraphQL adapter) | 8.8 ms | 1 of 3 | **leads** urql (12.2 ms) by 1.4× |
| `react-refetch-distinct-compiled-graphql` | Refetching 1000 queries (GraphQL adapter) | 152 ms | 2 of 3 | 1.1× behind urql (143 ms) |
| `react-cache-write-compiled-graphql` | Pushing new data to the screen (GraphQL adapter) | 5.7 ms | 1 of 2 | **leads** Apollo Client (36.7 ms) by 6.4× |
| `react-unmount-compiled-graphql` | Unmounting 1000 components (GraphQL adapter) | 3.7 ms | 3 of 3 | 1.3× behind Apollo Client (2.8 ms) |
| `types-check-declared` | Check time as the API grows, at 1000 endpoints (createRequest) | 740 ms | 1 of 4 | **leads** tRPC typed validators (800 ms) by 1.1× |
| `types-check-declared` | Check time as the API grows, at 1000 endpoints (createSdk) | 840 ms | 2 of 4 | 1.1× behind tRPC typed validators (800 ms) |
| `types-instantiations-declared` | Type instantiations as the API grows, at 1000 endpoints (createRequest) | 385k | 2 of 4 | 1.1× behind tRPC typed validators (348k) |
| `types-instantiations-declared` | Type instantiations as the API grows, at 1000 endpoints (createSdk) | 487k | 2 of 4 | 1.4× behind tRPC typed validators (348k) |
| `types-completion-declared` | Autocomplete as the API grows, at 1000 endpoints (createRequest) | 62.8 ms | 1 of 4 | **leads** tRPC typed validators (421 ms) by 6.7× |
| `types-completion-declared` | Autocomplete as the API grows, at 1000 endpoints (createSdk) | 70.8 ms | 1 of 4 | **leads** tRPC typed validators (421 ms) by 5.9× |
| `types-diagnostics-declared` | Red squiggles as the API grows, at 1000 endpoints (createRequest) | 688 ms | 2 of 4 | 1.1× behind tRPC typed validators (641 ms) |
| `types-diagnostics-declared` | Red squiggles as the API grows, at 1000 endpoints (createSdk) | 728 ms | 2 of 4 | 1.1× behind tRPC typed validators (641 ms) |
| `types-memory-declared` | Compiler memory for 1000 endpoints (createRequest) | 201 MB | 2 of 4 | 1.1× behind tRPC typed validators (176 MB) |
| `types-memory-declared` | Compiler memory for 1000 endpoints (createSdk) | 205 MB | 2 of 4 | 1.2× behind tRPC typed validators (176 MB) |
| `types-editor-load-declared` | Opening a file of a 1000 endpoint API (createRequest) | 1.23 s | 1 of 4 | level with tRPC typed validators (1.24 s) |
| `types-editor-load-declared` | Opening a file of a 1000 endpoint API (createSdk) | 1.29 s | 2 of 4 | level with tRPC typed validators (1.24 s) |
| `types-hover-declared` | Hover with 1000 endpoints (createRequest) | 64.7 ms | 1 of 4 | **leads** openapi-fetch paths type (127 ms) by 2.0× |
| `types-hover-declared` | Hover with 1000 endpoints (createSdk) | 73.5 ms | 1 of 4 | **leads** openapi-fetch paths type (127 ms) by 1.7× |
| `types-check-zod` | Check time as the API grows, at 1000 endpoints (createRequest, z.infer) | 1.04 s | 1 of 4 | **leads** tRPC zod inputs (2.45 s) by 2.4× |
| `types-instantiations-zod` | Type instantiations as the API grows, at 1000 endpoints (createRequest, z.infer) | 572k | 1 of 4 | **leads** oRPC zod inputs (1.53M) by 2.7× |
| `types-completion-zod` | Autocomplete as the API grows, at 1000 endpoints (createRequest, z.infer) | 68.1 ms | 1 of 4 | **leads** oRPC zod inputs (1.81 s) by 27× |
| `types-diagnostics-zod` | Red squiggles as the API grows, at 1000 endpoints (createRequest, z.infer) | 1.03 s | 1 of 4 | **leads** oRPC zod inputs (2.34 s) by 2.3× |
| `types-memory-zod` | Compiler memory for 1000 endpoints (createRequest, z.infer) | 251 MB | 1 of 4 | **leads** oRPC zod inputs (560 MB) by 2.2× |
| `types-editor-load-zod` | Opening a file of a 1000 endpoint API (createRequest, z.infer) | 1.68 s | 1 of 4 | **leads** tRPC zod inputs (3.03 s) by 1.8× |
| `types-hover-zod` | Hover with 1000 endpoints (createRequest, z.infer) | 73.9 ms | 1 of 4 | **leads** oRPC zod inputs (1.84 s) by 25× |
| `clients-check-trpc` | Check time as the API grows, at 1000 endpoints (tRPC adapter) | 2.92 s | 2 of 2 | level with tRPC createTRPCClient (2.82 s) |
| `clients-instantiations-trpc` | Type instantiations as the API grows, at 1000 endpoints (tRPC adapter) | 1.78M | 2 of 2 | 1.1× behind tRPC createTRPCClient (1.56M) |
| `clients-completion-trpc` | Autocomplete as the API grows, at 1000 endpoints (tRPC adapter) | 2.05 s | 1 of 2 | **leads** tRPC createTRPCClient (2.26 s) by 1.1× |
| `clients-diagnostics-trpc` | Red squiggles as the API grows, at 1000 endpoints (tRPC adapter) | 2.68 s | 2 of 2 | level with tRPC createTRPCClient (2.63 s) |
| `clients-memory-trpc` | Compiler memory for 1000 endpoints (tRPC adapter) | 690 MB | 2 of 2 | 1.3× behind tRPC createTRPCClient (551 MB) |
| `clients-editor-load-trpc` | Opening a file of a 1000 endpoint API (tRPC adapter) | 3.48 s | 2 of 2 | level with tRPC createTRPCClient (3.38 s) |
| `clients-hover-trpc` | Hover with 1000 endpoints (tRPC adapter) | 2.05 s | 1 of 2 | **leads** tRPC createTRPCClient (2.28 s) by 1.1× |
| `clients-call-trpc` | Cost of one query (tRPC adapter) | 55.1 µs | 1 of 2 | **leads** tRPC + TanStack Query fetchQuery (62.4 µs) by 1.1× |
| `clients-check-orpc` | Check time as the API grows, at 1000 endpoints (oRPC adapter) | 2.81 s | 2 of 2 | 1.3× behind oRPC createORPCClient (2.22 s) |
| `clients-instantiations-orpc` | Type instantiations as the API grows, at 1000 endpoints (oRPC adapter) | 2.08M | 2 of 2 | 1.4× behind oRPC createORPCClient (1.53M) |
| `clients-completion-orpc` | Autocomplete as the API grows, at 1000 endpoints (oRPC adapter) | 1.72 s | 2 of 2 | 1.1× behind oRPC createORPCClient (1.64 s) |
| `clients-diagnostics-orpc` | Red squiggles as the API grows, at 1000 endpoints (oRPC adapter) | 2.64 s | 2 of 2 | 1.3× behind oRPC createORPCClient (2.08 s) |
| `clients-memory-orpc` | Compiler memory for 1000 endpoints (oRPC adapter) | 703 MB | 2 of 2 | 1.2× behind oRPC createORPCClient (583 MB) |
| `clients-editor-load-orpc` | Opening a file of a 1000 endpoint API (oRPC adapter) | 3.53 s | 2 of 2 | 1.2× behind oRPC createORPCClient (2.87 s) |
| `clients-hover-orpc` | Hover with 1000 endpoints (oRPC adapter) | 1.75 s | 2 of 2 | 1.1× behind oRPC createORPCClient (1.62 s) |
| `clients-call-orpc` | Cost of one query (oRPC adapter) | 50.1 µs | 2 of 2 | level with oRPC + TanStack Query fetchQuery (48.9 µs) |
| `clients-check-hono` | Check time as the API grows, at 1000 endpoints (HonoSchema) | 6.98 s | 2 of 2 | 1.3× behind Hono RPC hc (5.22 s) |
| `clients-instantiations-hono` | Type instantiations as the API grows, at 1000 endpoints (HonoSchema) | 5.87M | 2 of 2 | 1.2× behind Hono RPC hc (4.87M) |
| `clients-completion-hono` | Autocomplete as the API grows, at 1000 endpoints (HonoSchema) | 5.75 s | 2 of 2 | 1.2× behind Hono RPC hc (4.93 s) |
| `clients-diagnostics-hono` | Red squiggles as the API grows, at 1000 endpoints (HonoSchema) | 7.15 s | 2 of 2 | 1.2× behind Hono RPC hc (5.79 s) |
| `clients-memory-hono` | Compiler memory for 1000 endpoints (HonoSchema) | 1259 MB | 2 of 2 | 1.2× behind Hono RPC hc (1060 MB) |
| `clients-editor-load-hono` | Opening a file of a 1000 endpoint API (HonoSchema) | 7.84 s | 2 of 2 | 1.2× behind Hono RPC hc (6.29 s) |
| `clients-hover-hono` | Hover with 1000 endpoints (HonoSchema) | 5.58 s | 2 of 2 | 1.2× behind Hono RPC hc (4.78 s) |
| `clients-call-hono` | Cost of one query (HonoSchema) | 28.9 µs | 2 of 2 | 1.5× behind Hono + TanStack Query fetchQuery (18.7 µs) |
| `clients-check-elysia` | Check time as the API grows, at 1000 endpoints (ElysiaSchema) | 3.8 s | 2 of 2 | 1.3× behind Eden treaty (2.94 s) |
| `clients-instantiations-elysia` | Type instantiations as the API grows, at 1000 endpoints (ElysiaSchema) | 2.93M | 2 of 2 | 1.4× behind Eden treaty (2.14M) |
| `clients-completion-elysia` | Autocomplete as the API grows, at 1000 endpoints (ElysiaSchema) | 2.1 s | 2 of 2 | 1.3× behind Eden treaty (1.65 s) |
| `clients-diagnostics-elysia` | Red squiggles as the API grows, at 1000 endpoints (ElysiaSchema) | 3.77 s | 2 of 2 | 1.3× behind Eden treaty (2.83 s) |
| `clients-memory-elysia` | Compiler memory for 1000 endpoints (ElysiaSchema) | 766 MB | 2 of 2 | 1.3× behind Eden treaty (570 MB) |
| `clients-editor-load-elysia` | Opening a file of a 1000 endpoint API (ElysiaSchema) | 4.85 s | 2 of 2 | 1.3× behind Eden treaty (3.87 s) |
| `clients-hover-elysia` | Hover with 1000 endpoints (ElysiaSchema) | 2.1 s | 2 of 2 | 1.3× behind Eden treaty (1.62 s) |
| `clients-call-elysia` | Cost of one query (ElysiaSchema) | 27.8 µs | 2 of 2 | 1.2× behind Eden + TanStack Query fetchQuery (23.3 µs) |
| `db-load` | Rows arriving from the server, at 10,000 rows (hyper-fetch-db) | 34.4 ms | 3 of 3 | 1.1× behind TanStack DB with indexes (30 ms) |
| `db-memory-row` | Heap per row (hyper-fetch-db) | 892 B | 3 of 3 | level with TanStack DB with indexes (886 B) |
| `db-first-50` | First result: the newest 50 open issues, at 10,000 rows (hyper-fetch-db) | 9.9 ms | 1 of 3 | **leads** TanStack DB with indexes (17.8 ms) by 1.8× |
| `db-first-all` | First result: every open issue, sorted, at 10,000 rows (hyper-fetch-db) | 10.5 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (41.6 ms) by 4.0× |
| `db-update` | A visible issue changes, at 10,000 rows (hyper-fetch-db) | 0.2 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (0.4 ms) by 2.2× |
| `db-delete` | A visible issue is deleted, at 10,000 rows (hyper-fetch-db) | 0.1 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (0.3 ms) by 2.2× |
| `db-join-first` | First result: issues with their author, at 10,000 rows (hyper-fetch-db) | 8.7 ms | 1 of 3 | **leads** TanStack DB with indexes (23.6 ms) by 2.7× |
| `db-join-rename` | An author is renamed, at 10,000 rows (hyper-fetch-db) | 0.3 ms | 1 of 3 | **leads** TanStack DB with indexes (0.5 ms) by 2.1× |
| `db-rollback` | A failed write is rolled back, at 10,000 rows (hyper-fetch-db) | 0.4 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (0.6 ms) by 1.3× |
| `db-optimistic` | Optimistic update, at confirmed (hyper-fetch-db) | 0.5 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (1.8 ms) by 3.5× |
| `db-bulk-insert` | 1,000 inserts in one transaction, at confirmed (hyper-fetch-db) | 26.7 ms | 2 of 3 | level with TanStack DB no indexes, its default (26.6 ms) |
| `db-many-queries` | One row changes under many live queries, at 1,000 queries (hyper-fetch-db) | 0.2 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (1.5 ms) by 9.1× |
| `db-memory-query` | Heap per open live query (hyper-fetch-db) | 8.74 KB | 1 of 3 | **leads** TanStack DB no indexes, its default (39.64 KB) by 4.5× |
| `db-changed-refs` | Rows given a new object by one change (hyper-fetch-db) | 1 row | 1 of 3 | level with TanStack DB no indexes, its default (1 row) |
| `db-react-change` | One row of 1,000 changes (hyper-fetch-db) | 2 ms | 1 of 3 | **leads** TanStack DB no indexes, its default (3.2 ms) by 1.6× |
| `db-react-renders` | Rows rendered again for one change (hyper-fetch-db) | 2 renders | 1 of 3 | level with TanStack DB no indexes, its default (2 renders) |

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

**After the third round:** the identical reads and the cached reads no longer clone (see the third round), so this item
is left only where a request is really made: every setter, and every render that calls one. The listener lists of
`$hooks` are made on first use, which took a clone from 572 to 500 ns. Making `$hooks` itself a getter was measured and
decided against, because it changes a documented property.

**After the fourth round:** a clone keeps the parsed endpoint with the request options it shares with the request it
came from, and the query key reuses the cache key with the default mappers: `setParams` 545 to 441 ns. Copying with
`Object.assign` instead of the spread was slower (596 against 566 ns) and was dropped.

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

**After the third round:** the dispatcher no longer copies its queue, `send()` settles with one promise instead of
three, and a one-piece body is not copied. A `send()` creates 33 promises and takes 10 turns of the microtask queue,
against 39 and 13 before, and 18 and 5 for a plain `fetch`. The short path is still the change that is left.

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

**After the third round:** the key is done. A request made by `setParams`, `setQueryParams` or `setPayload` remembers
its origin, and a render compares the key of the origin and the three values instead of serializing the request. The
clone behind `setParams` is still made on every render (item 1), and React Compiler removes it in an app that uses the
compiler: the `-compiled` React charts show that case. An SDK leaf written inline (`sdk.users.$get` in a render) is a
new request with no origin on every property access, so it is still serialized. Caching SDK leaves would change what
`setMock` on a leaf does and needs a decision of its own.

**After the fourth round:** the rest was the shape of the hook, not the key: three stores per hook, about twelve React
hooks, four effects and every event handled by every hook. `useFetch` is one store with one subscription and two
effects, the hooks of a key share its listeners, and the hooks are 1.1× to 1.3× behind the fastest library on the plain
REST pages, and level with or ahead of TanStack Query on a refetch and a cache push with React Compiler. What is left is
mostly the clone behind `setParams` and React itself.

**Verify:** `pnpm bench react`, `pnpm exec tsx src/profile/react.ts hyper-fetch refetch`,
`pnpm exec tsx src/profile/compare-react.ts <core dist> <react dist>`.

### 4. The GraphQL adapter loads the `graphql` parser at startup

**Shows in:** `startup-load-graphql` (7.4× behind urql), `memory-footprint-graphql` (12×).

`print` and `parse` from `graphql` are most of the adapter's size and of its startup time. Since the first round a
document is parsed once, so the parser is now only needed to find the operation name and type of a string, and to print
a syntax tree. A small scanner can find the name and type of a string without the parser, which would let apps that pass
strings or pre-printed documents skip `graphql` at runtime.

**Verify:** `pnpm bench startup --only=hyper-fetch-graphql,urql`.

### 5. Each cached entry keeps its own timer

**Shows in:** `memory-per-entry-rest` (2.67 KB against 2.39 KB), `memory-per-entry-graphql`.

The timers no longer keep the process alive and are not re-created on every write, but there is still one per entry. The
public `garbageCollectors` map and its specs depend on that. One timer for the entry that expires next would need that
map to change, so it waits for a major.

**Done in the fourth round, without the major:** the cache keeps the time of each check and one timer for the earliest,
and `garbageCollectors` keeps its type and its keys, each with that one timer as its value. Heap per cached response
2.67 to 2.15 KB, ahead of TanStack Query (2.32 KB).

### 6. On a typed backend, HyperFetch costs more than the backend's own client

**Shows in:** every `clients-` chart.

With 1000 endpoints, the HyperFetch schemas of tRPC, oRPC, Hono and Elysia take 1.2 to 1.7× the check time,
instantiations and compiler memory of `createTRPCClient`, `createORPCClient`, `hc` and Eden. One query is level with
tRPC's client and costs 1.3× oRPC's, 1.7× Eden and 2.6× `hc`, which is a function around `fetch`. As expected for oRPC:
its schema is built from oRPC's own `RouterClient` type, so it cannot be cheaper than that client. The Hono schema
splits every path string. These are the integrations' types, not core, and they are the next round's list.

**After the fourth round:** tRPC and oRPC build each request once, with the client of the SDK, and cost 1.1× and 1.4×
the instantiations of their own clients at 1000 endpoints, against 1.5× and 1.7×. Hono is 1.2×, Elysia is unchanged at
1.4×. Building Hono's schema the same way saved under 3%.

## Not a speed problem, found on the way

- **A hook kept the id of every request it answered.** Fixed in the third round, with a spec.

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
