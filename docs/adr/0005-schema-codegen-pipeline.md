# 0005 - Schema codegen: one pipeline, more inputs, more outputs, a Vite plugin

- Status: proposed
- Date: 2026-12-16
- Area: `packages/cli`, `@hyper-fetch/core` SDK defaults, `@hyper-fetch/sockets` SDK, `@hyper-fetch/db` resources

API names in this record are working names. The rules behind them are the decision.

## Context

`@hyper-fetch/cli` turns an OpenAPI document into one SDK file. `hyper-fetch generate` asks for a template, a URL and a
file name, reads the document, and `OpenapiRequestGenerator` writes the models, one `RequestModel` per operation, the
`SdkSchema` type and a `createSdk` wrapper with `sdkPathSegments`.

What it does today has gaps:

- **Swagger 2.0 is a label, not a format.** `--template swagger` runs the same code as `openapi`, and the generator only
  knows `OpenAPIV3` and `OpenAPIV3_1` types. A real 2.0 document (`definitions`, `consumes`, `in: body` parameters) does
  not generate correct types. Go's swaggo, springfox and many older .NET and enterprise APIs still publish 2.0.
- **JSON only.** Local files are read with `JSON.parse`, and a URL is expected to return JSON. Many teams commit
  `openapi.yaml`.
- **Generation is manual.** The command is interactive, ends with `process.exit`, and needs `api.json`. Nobody reruns it
  when the backend changes, so the SDK drifts until a request fails.
- **The generator is welded to the command.** `generateFile` reads paths from the CLI `Config`, formats with prettier
  and writes. Nothing else, such as a build plugin, can reuse it.
- **One output.** The same document could also produce mocks and db collections, and the user writes those by hand.

Other generators (orval, kubb, hey-api, openapi-typescript) are OpenAPI-first and offer Swagger 2.0, YAML, mocks and
watch modes. None of them generate collections for a client db, socket definitions from AsyncAPI, or typed requests for
MCP servers.

Backends in other languages need no generator of their own. FastAPI, NestJS, Fastify, Spring (springdoc), ASP.NET Core
9+, huma, ogen, utoipa, aide, drf-spectacular, Scramble, rswag and TypeSpec all publish OpenAPI. Hono, Elysia, oRPC and
tRPC apps need no codegen at all, because their SDK schemas are inferred from the server's type.

## Decision

Split codegen into **readers**, one **API model** and **emitters**. Readers turn a document into the API model. Emitters
turn the API model into files. The CLI, the Vite plugin and `diff` call the same pipeline.

```
OpenAPI 3.x ─┐                      ┌─ SDK (requests)          *.sdk.ts
Swagger 2.0 ─┤                      ├─ socket SDK              *.sockets.ts
AsyncAPI ────┼─► API model ─────────┼─ mocks                   *.mocks.ts
MCP (0007) ──┘                      ├─ db collections          *.db.ts
                                    └─ diff report             (no file)
```

### The API model

- Operations: id, method, path, path params, query params, body, responses by status, tags, deprecation.
- Channels (AsyncAPI): address, params, the messages the client receives and the messages it sends.
- Models: every named schema, as JSON Schema 2020-12, which OpenAPI 3.1, AsyncAPI 3 and MCP all use. Readers of older
  formats convert to it.
- The model is plain data with no TypeScript in it. Emitters print types from it through one shared type printer, so the
  SDK, mocks and collections name the same types the same way.
- Generated names stay as they are today (`createTypeBaseName`, `normalizeOperationId`), so regenerating an existing SDK
  changes no import.

### Readers

| Reader     | Accepts                                | How                                                       |
| ---------- | -------------------------------------- | --------------------------------------------------------- |
| `openapi`  | OpenAPI 3.0 and 3.1, JSON or YAML      | The current code, moved behind the reader interface       |
| `swagger`  | Swagger 2.0, JSON or YAML              | Converted to OpenAPI 3.0 on load, then the `openapi` path |
| `asyncapi` | AsyncAPI 3.0, and 2.6 converted to 3.0 | New (see Socket SDK)                                      |
| `mcp`      | A live MCP server's lists              | ADR 0007                                                  |

- The reader is detected from the document (`openapi`, `swagger` or `asyncapi` field), so `--template` becomes optional.
  It stays accepted for compatibility.
- A source is a URL or a path. YAML is detected by extension or content type, then by content.
- Remote `$ref`s resolve through `@apidevtools/json-schema-ref-parser`, as today.

### Configuration

One config file, `hyper-fetch.config.ts`, shared by the CLI and the Vite plugin:

```ts
import { defineConfig } from "@hyper-fetch/cli";

export default defineConfig({
  sdks: [
    {
      name: "petstore",
      source: "./openapi.yaml",
      output: "src/api/petstore",
      emit: { sdk: true, mocks: true, collections: true },
    },
    { name: "chat", source: "https://api.example.com/asyncapi.json", output: "src/api/chat" },
  ],
});
```

- `output` is a directory. Each emitter writes its own file in it, named after `name`: `petstore.sdk.ts`,
  `petstore.mocks.ts`, `petstore.db.ts`, and `petstore.schemas.ts` when collections validate rows.
- `hyper-fetch generate` with no flags generates every entry, without prompts. With flags it keeps today's behavior.
- `api.json` keeps working. When there is no config file, `aliases.api` is the default output directory.
- Options that cannot be read from a document (a collection's `version` field, a list's cursor) are set per entry in the
  config. Explicit config wins over every inference.

### Emitter: SDK

The current output, unchanged in shape. Two additions:

- A header comment with the source, its hash and the CLI version, so a stale file is visible in review and the Vite
  plugin can skip writing an unchanged one.
- The emitter returns a string and never writes. Writing, formatting and comparing with the file on disk belong to the
  caller.

### Emitter: mocks

`petstore.mocks.ts` holds one success mock per operation, as an SDK configuration map:

```ts
import { createConfiguration } from "@hyper-fetch/core";
import type { SdkSchema } from "./petstore.sdk";

export const mockData = {
  "pet.$petId.$get": { id: 1, name: "Rex", status: "available", tags: [] },
  // ...
} as const satisfies MockData<SdkSchema>;

export const mocks = createConfiguration<SdkSchema>()({
  "pet.$petId.$get": (request) => request.setMock(() => ({ data: mockData["pet.$petId.$get"], status: 200 })),
  // ...
});
```

```ts
const sdk = createSdk(client, { defaults: import.meta.env.DEV ? mocks : {} });
```

- It is built on what core already has: `createSdk`'s `defaults` accepts `(request) => request`, and `setMock` attaches
  the handler. Core does not change.
- Data comes from the schema's `example` and `examples` first. Where there are none, values are generated from the
  schema: enums take their first value, `format` picks a realistic value (`email`, `uuid`, `date-time`, `uri`),
  `minimum`, `maxLength` and the like are respected, and arrays get two items.
- Generated values are **literals in the file**, made with a seed taken from the operation id. There is no faker at
  runtime, the bundle only pays for the mocks it imports, and regenerating an unchanged schema gives an identical file.
- `mockData` is exported on its own, so specs can assert against the same objects the mocks return.
- Error mocks: `mockErrors["pet.$petId.$get"][404]` holds one response for each documented error status that has a
  schema. `createMocks({ "pet.$petId.$get": 404 })` returns a configuration map with those operations switched to that
  status.
- `requestTime` and `responseTime` from `MockerConfigType` are one option on `createMocks`, so loading states can be
  seen.

### Emitter: db collections

`petstore.db.ts` holds collections for the resources the document describes, built on `.resource()` from ADR 0002:

```ts
import { collection } from "@hyper-fetch/db";
import { petSchema, orderSchema } from "./petstore.schemas";

export const createCollections = <Sdk extends PetstoreSdk>(sdk: Sdk) => ({
  pet: collection(petSchema, { key: "id" }).resource(sdk.pet, {
    item: "$petId",
    list: { where: ["status"] },
  }),
  order: collection(orderSchema, { key: "id" }).resource(sdk.store.order, { item: "$orderId", list: false }),
});
```

```ts
const db = createDb(createCollections(sdk));
```

- A **resource** is a path `P` with `GET P/{param}` returning an object. `GET P` returning a list of the same schema,
  and `POST P`, `PATCH` or `PUT P/{param}` and `DELETE P/{param}`, add a list loader and mutations, as `.resource()`
  already derives them.
- `key` is the first string or number row field of: the config's `key`, the `x-hyperfetch-key` extension on the read
  operation or the row schema, the field of the param's own name (`slug` for `/tags/{slug}`), then `id` when the param
  ends in `id` (`petId`). An explicit key that is not such a field is not replaced by a guess. Without a key the
  resource is skipped and the command lists it with the reason. Explicit values come first so they can correct a guess,
  and the param's own field comes before `id` because the key is what the read sends as that param:
  `GET /user/{username}` on a row with both `id` and `username` needs `username`. _Amended in phase 5: the first version
  read `id` first and the config last._
- `list` is emitted only when the list's item schema is the item's schema, by `$ref` or after dereferencing. A list of
  another shape is `list: false`, and the command says the summary collection has to be declared by hand. Generating
  linked summary collections is left for later.
- `list.where` holds the list's query params that are row fields of the same name and type. This is the part the runtime
  cannot read, because query params do not exist at runtime, so codegen adds most here.
- A wrapped list (`{ items, next }`) gets `rows` only when exactly one array property holds the item schema. `cursor`,
  `page` and `version` are never guessed. They come from the config:

```ts
{ collections: { resources: { pet: { version: "updatedAt", list: { rows: "items", cursor: "meta.next" } } } } }
```

The per-collection options sit under `resources`, next to `validate`, so a collection named `validate` stays
configurable.

- Rows are validated by default with **generated schemas** (see "Generated schemas" below), so the file adds no
  validation library and still checks every row. `validate: false` in the entry's `collections` config writes
  `rowType<T>()` instead: rows are typed but not checked, and the output is smaller. Either way a user can replace the
  first argument with a schema of their own, and the rest of the chain stays.
- The emitter only writes what `.resource()` accepts. When `.resource()` gains an option, the emitter follows. It never
  emits `.load()` or `.mutate()` chains that bypass it.

### Generated schemas

Amended 2026-12-16: generated collections validate rows by default, and the user chooses per entry.

```ts
// petstore.schemas.ts, written next to the collections
export const petSchema: StandardSchemaV1<PetInput, Pet> = {
  "~standard": { version: 1, vendor: "hyper-fetch", validate: (value) => validatePet(value) },
};
```

- `@hyper-fetch/db` takes any [Standard Schema](https://standardschema.dev). Standard Schema is an interface, not a
  library, so the generator writes the object itself: plain TypeScript with no runtime dependency.
- The emitter is shared. It takes a JSON Schema (an OpenAPI schema here, a table model or a TrailBase record schema in
  ADR 0008) and prints a `validate` that checks types, nullability, enums, `const`, arrays, nested objects, required
  fields and the string formats it can check cheaply, and reports each issue with its path.
- The schema's input type is the insert type and its output type is the row type, so inserts may leave out what the
  server fills in without a hand-written `.partial()`.
- No transforms in the first version: values keep the types the SDK prints (a `date-time` stays a string), so the SDK
  and the collections agree.
- The choice is per entry, `collections: { validate: true }` by default. `validate: false` writes
  `rowType<Row, Insert>()`, for apps that trust the server and want the smaller file.

### Emitter: socket SDK (AsyncAPI)

`chat.sockets.ts` holds a socket SDK schema and a `createSocketSdk` wrapper, the counterpart of the request SDK:

```ts
const sockets = createSocketSdk(socket);

sockets.rooms.$roomId.messages.$listener.setParams({ roomId: "general" }).listen(({ data }) => {});
sockets.rooms.$roomId.messages.$emitter.setParams({ roomId: "general" }).emit({ payload: { text: "hi" } });
```

- A channel's `address` becomes the topic, with `{roomId}` written as `:roomId`, the params listeners and emitters
  already type.
- AsyncAPI describes operations from the side of the application the document is about, which is usually the server. A
  server `send` becomes a client `$listener`, and a server `receive` a client `$emitter`. `perspective: "client"` in the
  config flips it for documents written from the client's side.
- Message payloads in JSON Schema or the AsyncAPI schema format are typed. Avro, Protobuf and other formats are skipped
  with a warning.
- Many WebSocket APIs send every message on one connection and tell them apart by a field such as `type`. When the
  messages of a channel carry such a field as a `const`, the emitter writes a `decode` and `encode` pair for the
  WebSocket adapter, which already takes them for servers that do not send `{ topic, data }`.
- Which adapter the socket uses stays the user's choice. AsyncAPI bindings are not read in the first version.

### `hyper-fetch diff`

```bash
hyper-fetch diff --base ./openapi.previous.json --head ./openapi.json
hyper-fetch diff --base origin/main   # the sources in the config, at that git ref
```

- Both sides are read into the API model and compared by operation and SDK path.
- **Breaking:** a removed operation, a new required param, query param or body field, a removed or retyped response
  field, a narrowed enum, a removed channel or message.
- **Non-breaking:** additions, newly optional fields, deprecations.
- Output is text, Markdown (`--format md`, for a PR comment) or JSON. `--fail-on breaking` exits with an error, for CI.
- The report names SDK paths (`sdk.pet.$petId.$get`), not JSON pointers, because that is what users search for.

### Vite plugin

Amended 2026-12-17: the plugin is its own package, `@hyper-fetch/plugin-vite`, instead of the `@hyper-fetch/cli/vite`
subpath that shipped in 10.14 to 10.16.

```ts
// vite.config.ts
import { hyperFetch } from "@hyper-fetch/plugin-vite";

export default defineConfig({ plugins: [hyperFetch()] });
```

- It reads `hyper-fetch.config.ts`, or takes the same `sdks` array as an option.
- It writes real files, never a virtual module, so editors, `tsc` and specs see the types without Vite running, and the
  files can be committed and reviewed.
- It generates on `buildStart` in dev and in build, and writes only files whose content changed, so it does not start
  HMR or the watcher for nothing.
- Local sources are watched. A change regenerates, and HMR picks up the new files.
- Remote sources are fetched once at start. `refresh: "30s"` polls, opt-in.
- After regenerating it runs `diff` against the previous API model and prints breaking changes in the terminal and the
  browser console.
- When a remote source fails, dev warns and keeps the files on disk. Build fails, unless `offline: "use-existing"` is
  set for CI that cannot reach the API.
- It is the `@hyper-fetch/plugin-vite` package, named like the other plugins so people find it on npm, with `vite` and
  `@hyper-fetch/cli` as peer dependencies. It runs the pipeline through the CLI's main entry (`generateSdk`,
  `createApiModel`, `diffApiModels`, `loadConfigFile`), so the generator stays in one place. The CLI does not re-export
  the plugin: that would make the two packages depend on each other, so the subpath was removed and the docs say to
  change the import.

## Consequences

### Positive

- One reader serves every output, so Swagger 2.0, YAML and AsyncAPI support reaches SDKs, mocks, collections and diffs
  together.
- Generation stays current without anyone running a command, and breaking backend changes show up the moment they land.
- Mocks need no core change and no runtime dependency.
- Collections fill in the query param filters `.resource()` cannot read at runtime.
- Backends in any language are supported through the document they already publish.

### Negative

- The refactor touches every line of `OpenapiRequestGenerator`. Snapshot specs of generated files have to prove the SDK
  output does not change.
- Generated mocks and collections are new public output. Their shape is a promise to users, like an exported type.
- Swagger 2.0 conversion and AsyncAPI parsing add dependencies to the CLI.
- Heuristics (resource detection, `const` discriminators) will miss some documents. Every miss is reported with its
  reason, and the config can fill it in.

## Rejected alternatives

- **A virtual module from the Vite plugin.** Types would exist only while Vite runs, so `tsc`, editors outside Vite and
  specs would not see them.
- **Prebuilt hooks per operation** (`usePetQuery`). Hooks stay agnostic and take SDK requests
  (`useFetch(sdk.pet.$get)`), and SDK members are not aliased or re-exported.
- **Generated response validators.** Validating every request response is not what HyperFetch wants to own. Generated
  schemas are written only for collection rows, which `@hyper-fetch/db` already validates with Standard Schema.
- **Generated schemas in a validation library** (Zod, Valibot). Every generated project would depend on that library,
  and the CLI would keep one printer per library. A library target can be added later as an option.
- **Faker at runtime.** It adds a large dependency to the bundle and gives different data on every load.
- **A generator per backend language.** Every one of those backends publishes OpenAPI.
- **A subpath of the CLI, `@hyper-fetch/cli/vite`.** Shipped first, since people already install the CLI and a new
  package needs its own first publish. It was hard to find next to the other `plugin-*` packages, and it made `vite` an
  optional peer of a command-line tool.
- **A package that only re-exports the CLI's subpath.** Two import paths for one plugin, with the code still in the
  CLI.

## Plan

Every phase ships with specs, TSDoc, docs pages under `documentation/docs/cli` and an update to the CLI skill in
`skills/`. Generated files are checked by snapshot specs and by type-checking them against the fixture schemas.

### Phase 0: spikes

- Can `@anttiviljami/dtsgenerator` print JSON Schema 2020-12 (OpenAPI 3.1 type arrays, `$defs`, `const`, `prefixItems`)?
  If not, choose a printer that can, since MCP and AsyncAPI 3 need it too.
- Pick the Swagger 2.0 converter and the AsyncAPI parser and converter. Check size, maintenance and licence.
- Collect fixtures: Petstore 2.0 and 3.0, a 3.1 document with type arrays, one FastAPI, one springdoc, one ASP.NET and
  one swaggo document, and two AsyncAPI documents (one with a `type` discriminator).

### Phase 1: pipeline and inputs

- Reader interface, API model, type printer. Move the OpenAPI code behind it with no change to SDK output.
- YAML, Swagger 2.0 conversion, reader detection.
- `getSchemaFromUrl` takes a `cwd`. `generateFile` becomes emit (string) and write (caller).
- `hyper-fetch.config.ts` with `defineConfig`, and a non-interactive `generate`.

### Phase 2: Vite plugin

- `@hyper-fetch/plugin-vite` (first shipped as `@hyper-fetch/cli/vite`), with specs that run it through Vite's `createServer` and `build` on fixtures: generate, write
  only on change, regenerate on a schema change, remote failure in dev and in build.
- A docs example in `examples/` that runs against a local `openapi.yaml`.

### Phase 3: `diff`

- The classifier, the three formats and `--fail-on`, then the Vite plugin's report.
- A GitHub Actions recipe in the docs.

### Phase 4: mocks

- `mockData`, `mocks`, `mockErrors`, `createMocks`, and the deterministic value generator.
- Specs: every fixture's mocks type-check against its SDK, and two runs give identical files.

### Phase 5: db collections

- Resource detection, key and list rules, `where` from query params, config overrides, and skip reasons.
- The shared schema emitter (JSON Schema to a dependency-free Standard Schema) and `validate`, default `true`. Specs
  check that every fixture's schemas accept its mock data and reject wrong types, missing required fields and bad enum
  values with the right paths.
- Specs that build a db from the generated collections on the Petstore fixture and run list, find, insert, update and
  delete against mocks from phase 4.

### Phase 6: AsyncAPI socket SDK

- AsyncAPI 3 reader, 2.6 conversion, the socket SDK emitter, `perspective`, and the generated codec.
- `diff` for channels and messages.

### Order across ADRs 0005 to 0007

1. 0005 phases 0 and 1. Everything else needs the pipeline and the config file.
2. Then three tracks that touch different files and can run in parallel:
   - 0005 phases 2 and 3 (Vite plugin, `diff`).
   - 0007 phase 1 (the MCP adapter needs no codegen).
   - 0006 phases 1 and 2 (registry and `add`).
3. 0005 phase 4 (mocks), then phase 5 (collections), whose specs use the mocks.
4. 0007 phase 2 (the `mcp` reader), once `diff` exists.
5. 0005 phase 6 (AsyncAPI), 0007 phases 3 and 4, 0006 phases 3 to 5.

`feat` commits publish every package, so each phase lands as its own PR with its docs.

## Open questions

- Should the config also accept a JSON file for projects that do not run TypeScript configs?
- Should `refresh` polling use the schema server's `ETag`, or compare hashes after a full download?
- Should a source that changes from Swagger 2.0 to OpenAPI 3 in place regenerate silently, or report the format change?
- Collections for lists of summaries: emit a linked `petSummary` collection once ADR 0002's links are built, or leave
  them to the user?
