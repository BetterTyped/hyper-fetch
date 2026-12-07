# 0003 - Core package layout: one file, side effects and entry points

- Status: proposed
- Date: 2026-12-07
- Area: build output and `package.json` of `packages/core`, `packages/react`, `packages/sockets` and the adapters

## Context

The bundle charts in `benchmarks/` put HyperFetch behind TanStack Query and SWR: a `useFetch` app ships 97.8 KB minified
(28.5 KB gzip) of HyperFetch, where the data layer of TanStack Query is under 8 KB gzip. The first reading of those
charts blamed the package layout: core ships as one pre-bundled `dist/index.mjs`, has no `exports` map and no
`sideEffects` field, so "nothing in core can be tree-shaken".

Before changing a build that every package depends on, the layout was measured. `benchmarks/src/suites/bundle/whatif.ts`
bundles the same app three ways: as the packages ship today, with the packages marked side-effect free, and from the
sources with every source file marked side-effect free, which is what one output file per source file
(`preserveModules`) plus `"sideEffects": false` would give a bundler.

| App imports          | Today   | Side-effect free | One file per source file |
| -------------------- | ------- | ---------------- | ------------------------ |
| Only the `Time` enum | 20.3 KB | 20.3 KB          | 0 KB                     |
| `createClient`       | 76.7 KB | 76.7 KB          | 76.4 KB                  |
| One request          | 76.8 KB | 76.8 KB          | 76.5 KB                  |
| `useFetch`           | 97.8 KB | 97.8 KB          | 97.5 KB                  |

Minified, before compression. What the `useFetch` app is made of once unused files are gone:

| Part                      | Minified |
| ------------------------- | -------- |
| `core` dispatcher         | 15.6 KB  |
| `core` request            | 14.0 KB  |
| `react` helpers           | 12.6 KB  |
| `core` adapter            | 9.4 KB   |
| `core` managers           | 9.3 KB   |
| `core` cache              | 7.9 KB   |
| `core` client             | 6.3 KB   |
| `react` hooks             | 6.0 KB   |
| `core` optimistic updates | 5.8 KB   |
| `core` fetch adapter      | 3.9 KB   |
| `core` utils              | 3.1 KB   |
| `react` utils             | 1.4 KB   |
| `core` mocker             | 1.1 KB   |

What the numbers say:

- **The single file is not the problem.** A bundler already drops unused functions and constants from one ES module.
  Infinite queries, the SDK builder and the plugin class are gone from the app today. Splitting the output into files
  saves 0.3 KB.
- **`createClient` reaches almost everything.** `Client` creates the dispatchers, the cache and the managers in its
  constructor, and they are what a request runs through. 76 of the 97 KB is code this app executes.
- **Two features are carried without being used:** optimistic updates (5.8 KB) and the mocker (1.1 KB), 7% of the app.
  They are reached through static imports on the request path: `sendRequest` and the dispatcher import the optimistic
  helpers, the adapter imports the mocker.
- **An import of one constant costs 20.3 KB today and nothing with one file per source file.** Classes with field
  initializers (`Request`, `OptimisticOperation`, the error classes) cannot be proven pure inside one file. This is what
  a package that only needs a helper or an enum from core pays.

Other facts about the published packages:

- `events` was the only runtime dependency of core and sockets. It was removed with the emitter rewrite, so core and
  sockets have no dependencies to externalize.
- `@hyper-fetch/react` lists `@better-hooks/lifecycle` and `@better-hooks/performance` under `dependencies`, and the
  build inlines them, because only peer dependencies are external (`scripts/vite-lib-externals-from-package.ts`). Every
  user installs two packages their app never loads.
- `core`, `sockets`, `axios`, `firebase-admin` and `plugin-devtools` have no `exports` map. The packages that have one
  point the `require` condition at the same ES module as `import`. Only `hono` and `elysia` set `sideEffects`.

## Decision

Keep the single-file build. The size of HyperFetch is in the code a request runs, so it is reduced by making that code
smaller, not by rearranging files. The five changes that were on the table, with what each one gives and breaks:

### 1. One output file per source file (`preserveModules`): no

- Gives: 0.3 KB for an app with a client. 20.3 KB for a package that imports one constant from core.
- Breaks: the order in which source files run starts to matter. Inside one file it does not. The folders import each
  other through their index files, and a cycle with a value that is read while the modules load fails at runtime. It
  happened once during the performance work, in the test runner, which loads the sources file by file: `useFetch` read
  its default options through the hooks index before they existed. Every such cycle would have to be found, removed and
  kept out.
- Also: hundreds of files in the tarball and more work for bundlers that do not concatenate modules.

Revisit only if a package that needs one helper from core becomes a real case. Then a second small entry point is
cheaper than changing the whole build.

### 2. `"sideEffects": false` in every published package: yes, with the next minor

- Gives: nothing measurable today, as the table shows. It is the truth about the packages (no module registers anything
  at import), and it lets a bundler drop a whole package that is imported and not used.
- Breaks: nothing, as long as no module starts doing work at import. A spec that imports each package and asserts that
  no global was touched keeps it true.

### 3. `exports` maps for the packages that have none: at the next major

- Gives: one documented way in, and room for entry points later.
- Breaks: an `exports` map closes the package. `@hyper-fetch/core/dist/...` and any other deep import stops resolving.
  Nobody is told to import that way, but it works today, so it is a breaking change.
- With it: drop the `require` condition that points at an ES module, or ship a real CommonJS build. Today it only works
  where `require` of ES modules is supported.

### 4. Dependencies of `@hyper-fetch/react`: keep them inlined, move them to `devDependencies`

- Gives: two packages fewer in every install. The published code does not change.
- Breaks: nothing at runtime. An app that imported `@better-hooks/*` without declaring it, relying on the copy
  HyperFetch brought, would have to add it.
- Externalizing them instead would let an app share one copy, and would make every HyperFetch app depend on how those
  packages are published. They are small and only this package uses them.

### 5. Entry points for the mocker and optimistic updates: no

- Gives: 6.9 KB minified, 7% of a `useFetch` app, for the apps that use neither.
- Breaks: how the features are reached. `request.setMock()` and the `optimistic` option work on any request today.
  Moving the code out means it has to be registered first (`client.use(...)` or an import for its side effect), and a
  request with a mock or an optimistic update fails or is ignored when the registration is missing. Dynamic imports are
  not allowed in `packages/*/src`.
- `setMock()` is how users mock requests, and it has to stay one call.

### What reduces the size instead

The work goes where the bytes are, measured with `pnpm bench bundle` and `whatif.ts` after each change:

- The request manager writes out every event three or four times: for everyone, by request id, by cache key and by query
  key, each with its own key builder, emit line and listener helper. One table of events instead of the copies.
- `Dispatcher` (15.6 KB) and `Request` (14.0 KB) hold the debug log messages and option handling inline.
- `react` helpers (12.6 KB) are loaded by `useFetch` whole, including the by-id listeners only `useSubmit` uses.

Each of these is an ordinary `perf` or `refactor` change with its own measurement. None needs a decision here.

## Consequences

### Positive

- No build change, so no risk for the packages that resolve each other through `dist/`.
- `setMock()` and optimistic updates keep working on any request without setup.
- The bundle goal is stated in the terms that move it: bytes of code on the request path.

### Negative

- A package that imports one constant from core keeps paying 20.3 KB minified.
- The 6.9 KB of the mocker and optimistic updates stays in every app.
- HyperFetch stays several times larger than TanStack Query and SWR in the bundle charts until the request path itself
  shrinks. Those libraries do less per request: no queue, no offline handling, no progress, no retries in the
  dispatcher.

## Rejected alternatives

- **Lazy loading the optional features.** It needs dynamic imports, which the library does not use, and it would make
  the first mocked or optimistic request asynchronous in a new way.
- **A "lite" client without the dispatcher features.** Two clients mean two sets of behavior to document and test, and
  the features are the reason to pick HyperFetch.

## Open questions

- Is 7% of the bundle worth a registration step for optimistic updates at the next major, if `setMock()` stays as it is?
- Should the next major ship a CommonJS build, or declare the packages ESM-only in `exports`?
