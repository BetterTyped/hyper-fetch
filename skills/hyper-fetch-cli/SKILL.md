---
name: hyper-fetch-cli
description:
  Using @hyper-fetch/cli (the hyper-fetch binary) to generate a fully typed HyperFetch SDK from an OpenAPI 3 or Swagger
  2.0 schema in JSON or YAML. Covers hyper-fetch.config.ts (defineConfig, sdks with name, source, output, headers and
  emit), generated mocks (<name>.mocks.ts with mockData, mockErrors, createMocks and mocks), generated db collections
  (<name>.db.ts with createCollections(sdk) for @hyper-fetch/db, resource detection, collections overrides) and the
  <name>.schemas.ts row schemas they validate with (collections.validate), the init
  command and api.json config (aliases, tsx, tsconfig paths), the generate command and its exact flags (--url remote URL
  or local path, --fileName, --overwrite, --cwd, --template kept for compatibility), the generateSdk function,
  non-interactive and CI usage, regenerating and keeping types in sync with the backend, what the generated file
  contains (Components and Paths namespaces, per-operation ResponseType, RequestBody, QueryParams, PathParams and
  ErrorType aliases, the SdkSchema of RequestModel entries, a createSdk factory), how it plugs into createSdk generics,
  $configure, send(), useFetch and useSubmit, and type tests for generated SDKs. Use when a user wants to generate a
  HyperFetch client or SDK from OpenAPI/Swagger, asks about npx @hyper-fetch/cli, hyper-fetch.config.ts, api.json, YAML
  schemas, protected schema URLs, sdk.$get / $post paths, regenerating an API client, or codegen in CI.
---

# @hyper-fetch/cli: OpenAPI to typed SDK

The CLI reads an OpenAPI 3.x or Swagger 2.0 document, in JSON or YAML, and writes one TypeScript file with every schema
type, every operation's request/response types, an `SdkSchema` type and a `createSdk(client)` factory. You keep the
`Client` in your own code (base URL, auth, adapters, plugins); the generated file contributes only types plus a thin
wrapper over `createSdk` from `@hyper-fetch/core`. Runtime behavior is plain HyperFetch, so everything from the
`hyper-fetch-core` and `hyper-fetch-react` skills applies to the generated requests.

## Install and run

```bash
npm install -D @hyper-fetch/cli
npm install @hyper-fetch/core
```

The binary is `hyper-fetch`. Without a command it opens an interactive picker; `npx @hyper-fetch/cli@latest <command>`
works without installing. Pin the version in projects and CI so regenerated output is reproducible.

Requirements in the working directory (`--cwd`, default `process.cwd()`): a `package.json` and a `tsconfig.json`.
`generate` exits with an error without them.

## `hyper-fetch.config.ts`

The simplest setup for a project: list every SDK in a config file and run `hyper-fetch generate` with no options.

```ts
// hyper-fetch.config.ts
import { defineConfig } from "@hyper-fetch/cli";

export default defineConfig({
  sdks: [
    { name: "pets", source: "./openapi.yaml", output: "src/api" },
    {
      name: "billing",
      source: "https://billing.example.com/openapi.json",
      output: "src/api",
      headers: { Authorization: `Bearer ${process.env.BILLING_SCHEMA_TOKEN}` },
    },
  ],
});
```

```bash
npx hyper-fetch generate   # writes src/api/pets.sdk.ts and src/api/billing.sdk.ts
```

| Field         | Meaning                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| `name`        | File name `<name>.sdk.ts`; letters, digits, `.`, `_`, `-`                                               |
| `source`      | URL or path relative to the config file; OpenAPI 3 or Swagger 2.0, JSON or YAML                         |
| `output`      | Folder relative to the config file                                                                      |
| `headers`     | Optional headers sent when `source` is a URL (protected schemas)                                        |
| `emit`        | Optional files next to the SDK: `mocks: true` → `<name>.mocks.ts`, `collections: true` → `<name>.db.ts` |
| `collections` | Optional: `validate` (default `true`) and `resources` overrides by name (see Generated db collections)  |

- Looked up in `--cwd` as `hyper-fetch.config.ts`, `.mts`, `.js`, `.mjs`, in that order. TypeScript is transpiled.
- Used only when none of `--url`, `--fileName`, `--template` is passed; any of them switches to single-schema mode.
- Needs no `api.json` and never prompts, so it is the right choice for scripts and CI.
- A file whose code did not change is not rewritten (`unchanged` in the output), so watchers stay quiet.
- SDKs run in list order; the first failure stops the run with a non-zero exit code.
- A wrong config fails with `Invalid config in <file>:` and one line per field to fix.

The same generation is available as a function: `generateSdk({ name, source, output, cwd, headers, emit, collections })`
from `@hyper-fetch/cli` resolves to `{ path, format: "openapi" | "swagger", changed, files, skipped }`, where `files`
lists every written file as `{ emitter: "sdk" | "mocks" | "collections" | "schemas", path, changed }` and `skipped`
holds one line per resource or list that got no collection, with the reason. The `CollectionsConfig` and
`CollectionOverrides` types are exported too.

## Generated mocks

`emit: { mocks: true }` writes `<name>.mocks.ts` next to `<name>.sdk.ts`. It imports `SdkSchema` from the SDK file and
only types from `@hyper-fetch/core`, so it costs nothing until imported.

```ts
import { createMocks, mockData, mockErrors, mocks } from "./api/pets.mocks";

// Every operation answers its success mock through request.setMock()
const sdk = createSdk(client).$configure(mocks);

// getPet answers its documented 404, every mock waits 300 ms on each side
const failing = createSdk(client).$configure(
  createMocks({ "pets.$petId.$get": 404 }, { requestTime: 300, responseTime: 300 }),
);

mockData["pets.$petId.$get"]; // typed as the operation's response, the same object the mock returns
mockErrors["pets.$petId.$get"][404]; // typed as the operation's error
```

- Keys are SDK paths (`"pets.$petId.$get"`), the keys `$configure` accepts.
- The success mock uses the first 2xx with a body, else the first 2xx, else `default` as 200. No body is `null`.
- `mockErrors` holds only 4xx/5xx statuses that have a schema; `createMocks` accepts only those statuses.
- Data: media `example` / first `examples`, then the schema's `const`, `example`, `examples[0]`, `default`, first
  `enum`, then generated values (formats, limits, two array items), seeded by the operation id. Two runs give the same
  file; never edit it by hand, change the schema's examples instead.

## Generated db collections

`emit: { collections: true }` writes `<name>.db.ts`: `createCollections(sdk: SdkInstance<SdkSchema>)` returns one
`@hyper-fetch/db` collection per REST resource, each
`collection(postsSchema, { key }).resource(sdk.x, { item: "$param", ... })`. The project needs `@hyper-fetch/db`
installed.

- `<name>.schemas.ts` holds one dependency-free Standard Schema per collection (`<collection>Schema`), typed
  `StandardSchemaV1<ReadResponseType, ReadResponseType>` and generated from the `GET P/{param}` response. It checks
  types, nullability, `enum`, `const`, required fields, nested objects and arrays, and the `email`, `uuid`, `date`,
  `date-time`, `time`, `uri` and `ipv4` formats; not lengths, ranges or patterns. Collections keep db's default
  `validate: "client"`, so inserts and updates are validated and server rows are not. An invalid write resolves
  `{ success: false, error: issues }` and is never sent.
- `collections: { validate: false }` writes `collection(rowType<ReadResponseType>(), { key })` and no schemas file.

```ts
import { createDb, eq } from "@hyper-fetch/db";
import { createCollections } from "./api/blog.db";
import { mocks } from "./api/blog.mocks";

const db = createDb(createCollections(createSdk(client)));
const offline = createDb(createCollections(createSdk(client).$configure(mocks))); // runs on the generated mocks

await db.posts.where((post) => eq(post.status, "published")).get();
```

- Resource: a path `P` whose `GET P/{param}` answers an object. Name: last static segment (`posts`); on a clash, all
  static segments joined (`adminPosts`).
- Key, first that is a string or number row field: config `key`, `x-hyperfetch-key` on the operation or row schema, the
  field named like the path param (`slug`), then `id` when the param ends in `id`. No key: the resource is skipped.
- List: `GET P` answering an array of the item schema, or an object with exactly one such array property (emitted as
  `rows`). Anything else gets `list: false` and a printed reason; declare the summaries collection by hand.
- `list.where`: query params of `GET P` that are row fields of the same type. Path params of `P` are required filters.
- Writes come from `.resource()` (`$post`, `$patch` else `$put` with `method: "$put"`, `$delete`);
  `onSuccess: "refetch"` is emitted when the response is not the full row.
- Overrides in the `sdks` entry:
  `collections: { resources: { feed: { key, version: "updatedAt", list: { rows: "data.entries", cursor: "meta.next", cursorParam: "cursor", where: ["status"] } }, tags: { list: false } } }`.
  Config wins over the schema.
- `generate` prints every skipped resource or list under the written files. Do not edit `<name>.db.ts` or
  `<name>.schemas.ts`; fix the schema or the config.

## `init`

```bash
npx hyper-fetch init            # asks for the main directory (src, app, other) and the API folder name (api)
npx hyper-fetch init --yes      # defaults: src/api
```

| Flag           | Meaning                                        |
| -------------- | ---------------------------------------------- |
| `-y`, `--yes`  | Skip prompts, use `src` + `api`                |
| `-c`, `--cwd`  | Working directory (default: current directory) |
| `-h`, `--help` | Print options                                  |

It creates the API directory and writes `api.json`:

```json
{
  "tsx": true,
  "aliases": {
    "api": "@/api",
    "hooks": "@/hooks",
    "ui": "@/components/ui",
    "components": "@/components",
    "lib": "@/lib"
  }
}
```

- The alias prefix (`@`) is detected from `tsconfig.json` `compilerOptions.paths` (for example `"@/*": ["./src/*"]`).
  Without `paths` the aliases have no prefix (`"api": "api"`).
- `generate` writes into `aliases.api` **resolved through tsconfig paths / baseUrl**. Check that the alias points to the
  folder you expect; `"@/*": ["./src/*"]` with `"api": "@/api"` writes to `src/api`.
- `tsx: true` gives a `.ts` file, `false` a `.js` file (when `--fileName` has no extension).
- Running `generate` without an `api.json` auto-initializes with the `--yes` defaults first.
- Only `api` is used by `generate` today; the other aliases are reserved.

## `generate`

```bash
npx hyper-fetch generate \
  --url https://api.example.com/openapi.json \
  --fileName api.sdk.ts \
  --overwrite
```

| Flag                      | Meaning                                                                     |
| ------------------------- | --------------------------------------------------------------------------- |
| `-u`, `--url <source>`    | `http(s)` URL fetched with a plain GET, or a local path relative to `--cwd` |
| `-f`, `--fileName <name>` | File name inside the `api` directory (default prompt value `api.sdk.ts`)    |
| `-t`, `--template <name>` | Kept for compatibility, ignored: the format is read from the schema         |
| `-o`, `--overwrite`       | Replace an existing file without asking                                     |
| `-c`, `--cwd <dir>`       | Working directory (default: current directory)                              |
| `-h`, `--help`            | Print options                                                               |

- There is **no `--output` flag** and `-o` means `--overwrite`. The output location comes from `api.json`; `--fileName`
  is only the file name.
- Any missing value is asked interactively. Pass `-u`, `-f` and `-o` in scripts and CI so it never prompts, or use a
  config file.
- The format comes from the document: `openapi: 3.x` is used as is, `swagger: "2.0"` is converted to OpenAPI 3 first
  (body and formData parameters become the `payload`). AsyncAPI and other documents fail with a message naming the
  source.
- `.yaml`/`.yml` sources are YAML; other sources are JSON when they start with `{`, YAML otherwise.
- The flags send no auth headers. For protected schemas set `headers` in `hyper-fetch.config.ts`.
- Operations without `operationId` are included; their type names are derived from method and path
  (`GET /users/{userId}/posts-list` gives `GetUsers$userIdPostsList...`).

## What gets generated

For the path `/users/{userId}/posts-list` with `get` (query `page` required, 200 and 404 responses) and `post`
(`operationId: createPost`):

```ts
import { createSdk as coreCreateSdk } from "@hyper-fetch/core";
import type { ClientInstance, RequestModel } from "@hyper-fetch/core";

declare namespace Components {
  namespace Schemas {
    export interface User {
      id?: string;
    }
  }
}
declare namespace Paths {
  /* request bodies, parameters and responses per operation */
}

export type GetUsers$userIdPostsListPathParams = Paths.Users$UserIdPostsList.PathParameters;
export type GetUsers$userIdPostsListQueryParams = Paths.Users$UserIdPostsList.Get.QueryParameters;
export type GetUsers$userIdPostsListErrorType = Paths.Users$UserIdPostsList.Get.Responses.$404;
export type GetUsers$userIdPostsListResponseType = Paths.Users$UserIdPostsList.Get.Responses.$200;
export type CreatePostRequestBody = Paths.CreatePost.RequestBody;
export type CreatePostErrorType = undefined;
export type CreatePostResponseType = Paths.CreatePost.Responses.$201;

export type SdkSchema = {
  users: {
    $userId: {
      postsList: {
        $get: RequestModel<{
          response: GetUsers$userIdPostsListResponseType;
          queryParams: GetUsers$userIdPostsListQueryParams;
          error: GetUsers$userIdPostsListErrorType;
          endpoint: "/users/:userId/posts-list";
        }>;
        $post: RequestModel<{
          response: CreatePostResponseType;
          payload: CreatePostRequestBody;
          error: CreatePostErrorType;
          endpoint: "/users/:userId/posts-list";
        }>;
      };
    };
  };
};

export type { Components };

export const createSdk = <Client extends ClientInstance>(
  client: Client,
  options?: Parameters<typeof coreCreateSdk>[1] | undefined,
) => {
  return coreCreateSdk<Client, SdkSchema>(client, options);
};
```

How schema parts map to types:

| OpenAPI                | Generated                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `components.schemas.X` | `Components.Schemas.X` (exported namespace)                                                          |
| 2xx responses          | `<Op>ResponseType` (union of all 2xx bodies; `any` when none is described)                           |
| 4xx / 5xx responses    | `<Op>ErrorType` (union; `undefined` when none, so only the client's global error applies)            |
| `requestBody`          | `<Op>RequestBody` → `payload`                                                                        |
| query parameters       | `<Op>QueryParams` → `queryParams` (required key if any query param is required, else `queryParams?`) |
| path parameters        | `<Op>PathParams` (exported for your use; `params` itself is typed from the `endpoint` string)        |
| path `/a/{id}/b-c`     | endpoint `"/a/:id/b-c"`, SDK keys `a.$id.bC`                                                         |
| HTTP method            | `$get`, `$post`, `$put`, `$patch`, `$delete`, ... on the path node                                   |
| root path `/`          | `sdk.$get` at the top level                                                                          |

The `SdkSchema` is the generic that drives every SDK type: `createSdk` calls `coreCreateSdk<Client, SdkSchema>`, and
each `RequestModel<{...}>` becomes a fully typed `Request` bound to your client. Kebab-case path segments become
camelCase keys and `createSdk` (with its default `camelCaseToKebabCase: true`) maps them back to the URL. Method keys
are upper-cased by the default `methodTransform`.

## Using the generated SDK

```ts
// src/api/sdk.ts
import { createClient } from "@hyper-fetch/core";
import { createSdk } from "./api.sdk";

export const client = createClient<{ error: { message: string } }>({ url: "https://api.example.com" });

export const sdk = createSdk(client).$configure({
  "*": { retry: 2 },
  "users.$userId.postsList.$get": { staleTime: 60_000 },
});
```

```ts
const { data, error, status } = await sdk.users.$userId.postsList.$get.send({
  params: { userId: "1" },
  queryParams: { page: 1 },
});
// data: Components.Schemas.User | null - send() resolves, errors come through `error`

await sdk.users.$userId.postsList.$post.send({ params: { userId: "1" }, payload: { id: "2" } });
```

```tsx
import { useFetch, useSubmit } from "@hyper-fetch/react";

export function Posts({ userId }: { userId: string }) {
  const { data, loading } = useFetch(
    sdk.users.$userId.postsList.$get.setParams({ userId }).setQueryParams({ page: 1 }),
  );
  const { submit, submitting } = useSubmit(sdk.users.$userId.postsList.$post.setParams({ userId }));

  if (loading) return <p>Loading...</p>;
  return (
    <button type="button" disabled={submitting} onClick={() => submit({ payload: { id: "2" } })}>
      Add ({data?.id})
    </button>
  );
}
```

- Configure endpoints with `sdk.$configure({...})`, not with the `options.defaults` argument of the generated
  `createSdk`: `$configure` keys are type-checked against `SdkSchema` (typos fail to compile), the generated `options`
  parameter is typed loosely and accepts any key.
- Every property access (`sdk.users.$get`) creates a new request. Store it in a variable if you need the same instance
  (for example to attach a mock); see the [testing guide](https://hyperfetch.bettertyped.com/docs/guides/testing) for
  mocking SDK endpoints with `$configure`.
- Auth, base URL per environment, interceptors and plugins belong on the client, never in the generated file.

## Golden rules

1. **Never edit the generated file by hand.** The next `generate --overwrite` erases the edit. Customize through the
   client, `$configure`, response mappers on the request, or wrapper modules that import the generated types.
2. **Regenerate instead of patching types.** When the backend changes, update the schema and rerun `generate`; let `tsc`
   show every call site that broke. That is the point of generated types.
3. **Commit the generated file** (or generate it before `tsc` in every build) so type checks always run against the
   schema the code was written for.
4. **Pin the CLI version** (`@hyper-fetch/cli@<version>` in devDependencies), since generator changes alter output.
5. **Exclude the generated file from formatters and lint autofix** and do not lint it for style. Its `RequestModel`
   schema is not checked by `hyper-fetch-eslint` / `hyper-fetch-oxlint` (they check `createRequest` / `createClient`
   generics), so cover it with type tests instead.
6. **Keep the schema accurate.** Missing 2xx bodies become `any` responses and missing 4xx/5xx bodies leave only the
   global error type; fix the OpenAPI document rather than casting in app code.

## Keeping types in sync

```json
{
  "scripts": {
    "api:generate": "hyper-fetch generate",
    "api:check": "npm run api:generate && git diff --exit-code -- src/api"
  }
}
```

CI job:

```yaml
- run: npm ci
- run: npm run api:check # fails when the committed SDK is stale
- run: npx tsc --noEmit # fails when app code no longer matches the schema
```

`api:generate` reads `hyper-fetch.config.ts`. For a remote schema, consider committing a copy
(`curl -fsSL "$SCHEMA_URL" -o openapi.json`) and pointing `source` at it, so the job is deterministic and reviewable.

Add type tests for critical endpoints so a schema change that silently widens a type (for example a response turning
into `any`) is caught:

```ts
import type { ExtractPayloadType, ExtractResponseType } from "@hyper-fetch/core";
import { expectTypeOf } from "vitest";
import type { Components, GetUsers$userIdPostsListResponseType } from "src/api/api.sdk";
import { sdk } from "src/api/sdk";

it("matches the API contract", () => {
  expectTypeOf<
    ExtractResponseType<typeof sdk.users.$userId.postsList.$get>
  >().toEqualTypeOf<GetUsers$userIdPostsListResponseType>();
  expectTypeOf<ExtractPayloadType<typeof sdk.users.$userId.postsList.$post>>().toEqualTypeOf<Components.Schemas.User>();
});
```

## Pitfalls

| Problem                                                 | Cause and fix                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `error: unknown option '--output'`                      | No such flag. Set the folder in `api.json` (`aliases.api`), pass the name with `-f`                                               |
| File written to an unexpected folder                    | `aliases.api` resolves through tsconfig `paths`; fix the alias or the paths mapping                                               |
| `Failed to load tsconfig.json`                          | Add a `tsconfig.json` to `--cwd`                                                                                                  |
| CI hangs or fails on a prompt                           | A flag is missing; pass `-u`, `-f` and `-o`, or use `hyper-fetch.config.ts`                                                       |
| Existing SDK replaced without a prompt                  | The overwrite prompt checks `<cwd>/<fileName>`, not the `api` folder. Always decide with `-o` explicitly and keep the file in git |
| `Cannot reach the server`                               | Schema URL unreachable; download it and use a local path                                                                          |
| Protected schema URL returns 401/403                    | Set `headers` for that SDK in `hyper-fetch.config.ts`                                                                             |
| `... is not an OpenAPI 3 or Swagger 2.0 document`       | The source has no `openapi`/`swagger` field; check the URL returns the schema, not an HTML page                                   |
| Config file ignored                                     | `-u`, `-f` or `-t` was passed, or the file is not in `--cwd`                                                                      |
| `Schema validation failed ... cannot end with '/'`      | Broken `$ref` in the schema; fix the document                                                                                     |
| Docs or README show `sdk.users.get` or `sdk.users.list` | Generated keys are `$get`, `$post`, ... on path nodes: `sdk.users.$get`                                                           |

## Related

- `hyper-fetch-core`: `createSdk`, `$configure`, requests and the client.
- `hyper-fetch-react`: `useFetch`, `useSubmit` with SDK requests.
- `hyper-fetch-db`: `collection`, `.resource()`, `createDb` and live queries on the generated collections.

Docs: https://hyperfetch.bettertyped.com/docs/cli/overview, https://hyperfetch.bettertyped.com/docs/cli/commands/init,
https://hyperfetch.bettertyped.com/docs/cli/commands/generate, https://hyperfetch.bettertyped.com/docs/cli/mocks,
https://hyperfetch.bettertyped.com/docs/cli/collections, https://hyperfetch.bettertyped.com/docs/core/sdk
