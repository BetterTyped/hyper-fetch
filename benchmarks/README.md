# HyperFetch benchmarks

Speed, memory and type checking cost of HyperFetch next to the libraries people compare it with: axios, ky, ofetch,
wretch and got for HTTP; TanStack Query, SWR, RTK Query, Apollo Client and urql for data fetching; tRPC, oRPC and Hono
RPC for typed APIs.

The point is to find where HyperFetch is slow or heavy and fix it, so every number is measured the same way for every
library, and HyperFetch gets no special treatment.

## Run

The benchmarks have their own install, so their dependencies never touch the monorepo lockfile. HyperFetch is linked
from `packages/*/dist`, so build it first.

```bash
pnpm exec nx run-many -t build -p core,react,graphql,axios,sockets,trpc,orpc,hono,elysia,db
```

```bash
cd benchmarks
pnpm install
```

```bash
pnpm bench                      # every suite, then: pnpm render
pnpm bench runtime data         # some suites
pnpm bench react --only=hyper-fetch,tanstack-query
ROUNDS=5 pnpm bench runtime     # more rounds, steadier medians
pnpm render                     # results/*.json -> images/*.png
```

The React suite drives Google Chrome. Set `CHROME_PATH` when Chrome is not in its default location.

## Suites

| Suite       | What it measures                                                                                    | Where                     |
| ----------- | --------------------------------------------------------------------------------------------------- | ------------------------- |
| `runtime`   | HTTP clients: cost per GET, POST and list read with `fetch` answering from memory, then real HTTP   | Node, process per library |
| `data`      | Data layers: one request, 200 at once, deduplication, cache reads and writes, heap per entry, leaks | Node, process per library |
| `startup`   | Data layers: import, client setup and first response in a fresh process                             | Node, process per sample  |
| `types`     | `tsc` check time, instantiations and memory, and tsserver autocomplete, hover and diagnostics       | TypeScript 5.9            |
| `react`     | Mounting 1000 components, refetch, cache pushes, renders, unmount, leaks; also with React Compiler  | Chrome, production React  |
| `clients`   | Typed clients on their own backend (tRPC, oRPC, Hono, Elysia): the `types` measurements, one call   | TypeScript 5.9, Node      |
| `db`        | Client databases, HyperFetch DB and TanStack DB: live queries, joins, writes, rollback, React list  | Node, Chrome for React    |
| `internals` | HyperFetch's hot paths, with the change against the previous run                                    | Node                      |

## What is compared with what

A chart only puts libraries next to each other when they do the same job. What each library has decides where it goes:

| Library                   | HTTP transport        | Cache and deduplication | Request queues | Hooks            |
| ------------------------- | --------------------- | ----------------------- | -------------- | ---------------- |
| HyperFetch                | yes, its adapter      | yes                     | yes            | separate package |
| RTK Query                 | yes, `fetchBaseQuery` | yes                     | no             | built in         |
| Apollo Client             | yes, GraphQL only     | yes, normalized         | no             | built in         |
| urql                      | yes, GraphQL only     | by document             | no             | separate package |
| TanStack Query            | no                    | yes                     | no             | separate package |
| SWR                       | no                    | yes                     | no             | hooks only       |
| axios, ky, ofetch, wretch | yes                   | no                      | no             | no               |

Each kind has its own charts:

| Kind                  | Rows                                                                                           | What every row does                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| HTTP clients          | HyperFetch's HTTP adapter, axios, ky, ofetch, wretch, got, and `fetch` as the floor            | Sends the request, parses JSON, returns the data                        |
| REST data layers      | HyperFetch `request.send()`, TanStack Query, SWR, RTK Query                                    | Sends through the library, caches by key, deduplicates concurrent reads |
| GraphQL clients       | HyperFetch with the GraphQL adapter, Apollo Client, urql                                       | The same, with one query document                                       |
| React hooks, REST     | HyperFetch `useFetch`, TanStack Query, SWR, RTK Query                                          | A component reads a user with the library's hook and renders it         |
| React hooks, GraphQL  | HyperFetch `useFetch` with the GraphQL adapter, Apollo Client, urql                            | The same component, with the same query document                        |
| Types written by hand | HyperFetch `createRequest` and `createSdk`, openapi-fetch, tRPC and Hono with typed validators | The API types are TypeScript types                                      |
| Types from zod        | HyperFetch with `z.infer`, tRPC, oRPC and Hono with zod validators                             | The API types are inferred from the same zod schemas                    |

Two rules decide the rows of a chart:

- **A timing compares one operation that every row can do.** Sending a request, reading the cache, mounting 1000
  components. A feature a row does not use during that operation costs nothing, unless the library makes it cost
  something, and that is what the chart shows.
- **Memory once loaded and cold start compare everything a library brings along.** A row that lacks half of the features
  is light for that reason, so those charts are built from stacks that do the same job.

What follows from them:

- **An HTTP client is an adapter.** axios, ky and the others are what HyperFetch calls an adapter, so in the HTTP client
  charts HyperFetch is its adapter called on its own, the way the dispatcher calls it: no queue, cache or deduplication
  (`src/suites/runtime/clients.ts`). `request.send()` is timed in the data layer charts, against the libraries that have
  a cache and deduplication too.
- **TanStack Query and SWR have no HTTP client, so they are given one.** That is `fetch`, the fastest thing they can be
  given, and the row says so. HyperFetch is measured with its own HTTP adapter. No chart puts a library on top of axios:
  such a row measures axios.
- **SWR is on every chart TanStack Query is on.** It reads data with `useSWR`, so in the data layer charts, which run
  without React, it is driven with the calls it has for that: `preload` starts a request and shares it between the
  callers of a key, `mutate` writes a result into the cache, and a cached read comes from its default cache
  (`src/suites/data/stores.ts`). `preload` does nothing where there is no `window`, so its process is given one.
- **urql is shown as it comes and with what the others have built in.** Its default cache stores whole documents and it
  has no retries. The memory and cold start charts add a second row with Graphcache and the retry exchange.
- **Counts are shared, timings are not.** How many requests reach the server and how often a component renders do not
  depend on the transport, so REST and GraphQL libraries share those two charts.

Where a difference cannot be removed, the row says so under its name: axios runs on its fetch adapter when `fetch` is
stubbed. Apollo Client normalizes its cache while urql and HyperFetch cache by document; that is each library's default
and is left as it is.

Apollo Client's React numbers are far from the others for a reason that is its own: every cache write is broadcast to
every mounted query, so mounting grows with the square of the number of queries (0.24 s for 125 different queries, 13 s
for 1000). The charts run 1000 components for every library, which is where that shows. With `REACT_N=100` the libraries
are much closer.

## How it stays fair

- **Idiomatic code only.** Each library is used the way its docs show, with its defaults. The code is in
  `src/suites/*/clients.ts`, `stores.ts`, `page/libs/*.tsx` and `types/generate.ts`.
- **The React suite runs every library on its defaults.** No hook is given a cache time, so each keeps data the way it
  ships: HyperFetch treats data as fresh for 5 minutes, TanStack Query treats it as stale at once, and SWR deduplicates
  the reads of a key within 2 seconds. Where that changes how many requests a page sends, the chart shows the library as
  it is installed.
- **SWR outside React is drawn, not ranked.** Its retries, deduplication and revalidation live in `useSWR`, so in the
  `data` suite, which runs without React, it is its cache around `fetch` (`src/suites/data/stores.ts`). Its rows there
  say "cache and fetch, no request pipeline" under the name and carry `compare: false` (`src/shared/harness.ts`), which
  keeps them out of "the best other library" in the standings and in a chart's "faster than" callout. In the `react`
  suite SWR runs with `useSWR` and is a full competitor.
- **Same bytes for everyone.** One set of fixtures feeds the local server and the in-memory `fetch`
  (`src/shared/fixtures.ts`).
- **Results are checked before they are timed.** Every client has to return the right user. A cached read that reaches
  the server fails the run, and so does a cache write that a read does not return.
- **Isolation.** Each library runs in a fresh Node process or a fresh browser page, the server runs in its own process,
  and rounds alternate the library order.
- **A collected heap before every timed phase of a page.** The React suite times a phase once per page, so it runs a
  full garbage collection before each one. Without it a collection made due by the mount is charged to the refetch or to
  the cache push, whichever it happens to land in.
- **Medians, with the spread shown.** The median round is reported, and the chart prints how far a typical round was
  from it (`±4%`, the median absolute deviation) next to it, plus the distance to the best row (`2.3×`). There is no
  chart of sequential requests over real HTTP: each one waits on the local server, which varies more between rounds than
  the clients differ.
- **Library overhead vs real HTTP.** The `stub` runs replace `fetch` with an in-memory one, which isolates the library's
  own work. The `network` runs hit a real local server.
- **Leaks are a check, not a chart.** The heap is measured after a full GC across 20 000 requests and across 12 remounts
  of 500 components. Run ten times longer, every library here levels off, and what is left in the measured window is a
  few hundred KB that changes order from run to run, so ranking it would rank noise. A library passes under 1 MB
  (requests) or 512 KB (remounts), a library above it fails the suite, and the numbers are in `results/data.json` and
  `results/react.json` under `raw`.
- **React Compiler is a second set of charts, not a replacement.** Every page of the `react` suite is also built with
  its components compiled (`reactCompiler` in `src/shared/esbuild.ts`), and the charts of that build end in `-compiled`.
  The compiler memoizes what a component hands to its hook (a request, a query key, an options object), which helps the
  charts where components render again and not a first mount. It compiles the page only: the libraries ship built, as
  they do in an app. A page whose component the compiler left alone fails the build, and a library that sends more
  requests or renders more once compiled fails the suite.
- **Real types.** Every generated typed API compiles with zero errors, and each usage function carries a
  `@ts-expect-error` on a field that does not exist, so a library whose types silently became `any` fails the run.
- **Typed clients are compared on one backend.** In the `clients` suite the clients of a backend import the same
  generated tRPC router, oRPC router, Hono app or Elysia app and make the same calls, and all are answered by that
  backend's own fetch handler in the same process. The client a backend ships is the first row, HyperFetch typed from
  the same backend the second. Run `pnpm exec tsx src/suites/clients/check.ts` to compile every client and make one call
  through each.
- **Typed clients are also timed the way apps use them.** An app calls tRPC, oRPC, Hono's `hc` or Eden through TanStack
  Query, so the one call chart has a third row per backend: "tRPC + TanStack Query" and the others, a `QueryClient` from
  `@tanstack/query-core` calling the shipped client with `fetchQuery({ queryKey, queryFn, staleTime: 0 })`. In that
  chart HyperFetch runs in client mode (`createClient({ url, mode: "client" })`), the mode a browser gets, so it keeps a
  cache as that row does; Node alone would pick server mode, which caches nothing. The bare shipped client stays as the
  floor: it keeps no cache, says so under its name and carries `compare: false`, so like `fetch` in the other suites it
  is drawn but never the best other library. The type charts keep two rows, since the TanStack row has the shipped
  client's types.
- **Client databases load and write through a server.** `@hyper-fetch/db` sends every write, so TanStack DB is set up
  as query collections with write handlers, not as a local-only collection, and both talk to one server in the same
  process. The cases follow TanStack DB's own benchmark (issues and their authors, at 100, 1,000 and 10,000 rows) where
  both libraries can express them; its aggregates are left out because HyperFetch DB has none. TanStack DB has two rows,
  as installed and with `autoIndex: "eager"`. `DB_CHECK=1 pnpm bench db` runs every case once at 100 rows and checks
  that all three rows return the same rows in the same order.
- **One copy of shared packages.** React, graphql, axios and the backends of the `clients` suite resolve to a single
  copy on every page and in every Node process, so nobody pays for a duplicate and every library runs on the same
  version (`src/shared/esbuild.ts`, `src/shared/single-copies.hook.mjs`).

## Finding out why

When a chart shows HyperFetch behind, these say where the time or the bytes go:

```bash
pnpm exec tsx src/profile/profile.ts dedup          # V8 CPU profile of a scenario: send, send:network, dedup, burst, cache.set, cache-first, setParams
pnpm exec tsx src/profile/react.ts hyper-fetch unmount   # Chrome CPU profile of the React page, by package and function
pnpm exec tsx src/profile/stages.ts                 # one send() split into stages, in microseconds, next to plain fetch
pnpm exec tsx src/profile/compare.ts <core dist>    # this build of core against another one, taking turns in one process
pnpm exec tsx src/profile/compare-react.ts <core dist> <react dist>   # the same for the hooks, in one browser
pnpm exec tsx src/profile/compiled-hooks.ts <dir>   # the built hooks run through React Compiler, and which of them it memoized
pnpm exec tsx src/profile/events.ts                 # listeners, events and timers one request creates
pnpm exec tsx src/profile/emitter.ts                # the emitter against a Map of Sets as subscribers grow
pnpm exec tsx src/profile/body-read.ts              # response.json() against the stream reader the adapter uses
pnpm exec tsx src/profile/bundle-analyze.ts app.ts  # what the bundle of an entry file is made of
pnpm exec tsx src/profile/bundle-whatif.ts          # bundle sizes if the packages were side-effect free, or built one file per source file
```

`pnpm bench internals` times HyperFetch's hot paths one by one and prints the change against the previous run, so it is
the quickest check of whether a change helped.

On a busy machine two runs differ by more than most changes gain. `compare.ts` runs the build from before a change and
the current one in the same process, round by round, so both see the same load: copy `packages/core/dist` aside before
the change, build, and pass the copy. `compare-react.ts` does the same for the hooks with the page and the phases of the
`react` suite, and takes the copies of both `packages/core/dist` and `packages/react/dist`. It also prints how often a
component renders on mount, on a refetch and on a cache push. To try an idea before changing the hooks, write a page of
your own next to the suite's and pass it as `CURRENT_PAGE` (or `OTHER_PAGE`); `react.ts` profiles one with `PAGE`.

## Results

`results/*.json` holds the raw numbers and the environment of the last run. `pnpm render` draws every metric to
`images/<metric>.png` at 3200×1800, ready for posts: one bar per library, or one bar per library and size where a metric
is measured at several API sizes. The images are committed with the results they were drawn from, so render again
whenever `results/` changes.

Timings move with whatever else the machine is doing. The runner warns when the load is high, and each result stores the
load it ran under. Run the numbers you publish on an idle machine, with `ROUNDS=5` or more. Request counts, renders and
type instantiations do not depend on the load.

A chart where every row has the same value is not drawn, because it compares nothing: when every library sends one
request for 1000 identical reads, the number stays in `results/*.json` and in the standings, and the chart comes back
when a row differs. A row marked `chart: false` is kept the same way without being drawn.

A callout ("1.9× faster than …") is drawn only where HyperFetch leads by 1.3× or more: a smaller lead is within what two
runs of the same chart differ by. `pnpm standings` prints where HyperFetch stands in every chart of the last run.
