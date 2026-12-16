---
name: hyper-fetch-cli
description:
  Using @hyper-fetch/cli (the hyper-fetch binary) to generate a fully typed HyperFetch SDK from an OpenAPI 3 or Swagger
  2.0 schema in JSON or YAML. Covers hyper-fetch.config.ts (defineConfig, sdks with name, source, output and headers),
  the init command and api.json config (aliases, tsx, tsconfig paths), the generate command and its exact flags (--url
  remote URL or local path, --fileName, --overwrite, --cwd, --template kept for compatibility), the generateSdk
  function, non-interactive and CI usage, regenerating and keeping types in sync with the backend, what the generated
  file contains (Components and Paths namespaces, per-operation ResponseType, RequestBody, QueryParams, PathParams and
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

| Field     | Meaning                                                                         |
| --------- | ------------------------------------------------------------------------------- |
| `name`    | File name `<name>.sdk.ts`; letters, digits, `.`, `_`, `-`                       |
| `source`  | URL or path relative to the config file; OpenAPI 3 or Swagger 2.0, JSON or YAML |
| `output`  | Folder relative to the config file                                              |
| `headers` | Optional headers sent when `source` is a URL (protected schemas)                |

- Looked up in `--cwd` as `hyper-fetch.config.ts`, `.mts`, `.js`, `.mjs`, in that order. TypeScript is transpiled.
- Used only when none of `--url`, `--fileName`, `--template` is passed; any of them switches to single-schema mode.
- Needs no `api.json` and never prompts, so it is the right choice for scripts and CI.
- A file whose code did not change is not rewritten (`unchanged` in the output), so watchers stay quiet.
- SDKs run in list order; the first failure stops the run with a non-zero exit code.
- A wrong config fails with `Invalid config in <file>:` and one line per field to fix.

The same generation is available as a function: `generateSdk({ name, source, output, cwd, headers })` from
`@hyper-fetch/cli` resolves to `{ path, format: "openapi" | "swagger", changed }`.

## Collections from a Postgres database

An entry with `reader: "postgres"` reads tables from the Postgres catalog (PostgREST, Supabase, Neon) instead of a
schema document:

```ts
{
  name: "app",
  reader: "postgres",
  source: process.env.DATABASE_URL, // connection string; undefined fails with "Set it to a connection string"
  schema: "public", // default
  output: "src/db",
  emit: {
    collections: {
      preset: "supabase", // or "postgrest"
      include: ["*"], exclude: ["audit_*"], // names or globs (* and ?)
      tables: { posts: { version: "updated_at", stable: ["team_id"] }, post_titles: { key: "id" } },
    },
  },
}
```

- Writes `<name>.types.ts`: `Json`, one union per enum, and `<Table>Row`, `<Table>Insert`, `<Table>Update` per table
  and view (PascalCase: `post_titles` -> `PostTitlesRow`). Types match `supabase gen types`: `int8`/`numeric` ->
  `number`, `json`/`jsonb` -> `Json`, unknown types such as `inet` -> `unknown`; inserts make columns with a default,
  identity or `NULL` optional; generated and `GENERATED ALWAYS` columns are `?: never`. View columns are all nullable
  (unlike `supabase gen types`).
- With `emit.collections`, writes `<name>.db.ts`: `createCollections({ client })` (postgrest) or
  `createCollections({ client, socket })` (supabase) returning `{ [table]: preset(rowType<Row, Insert>(), { table, key, ...config }) }`.
  Use it as `createDb(createCollections({ client, socket }))`. Rows are not validated.
- Table and key come from the schema. `version`, `stable` (supabase only), `select` and `gcTime` come only from
  `tables.<name>` and are never inferred. `compare` cannot be written by the config: spread `createCollections(...)`
  and declare that table by hand with the generated types.
- Views, tables without a primary key, composite keys and non-string/number keys get types but no collection; the
  command prints `<table>: no collection, <reason>`. `tables.<name>.key` fills the key in.
- Unknown tables or columns in `tables`, and options the preset does not take, fail the run with the option's path.
- Connect with a role that can only log in: the reader reads `pg_catalog` only, never rows. It uses no prepared
  statements, so Supabase's poolers work. The password is never printed.
- Without a connection, `reader: "postgrest"` reads PostgREST's root document (Swagger 2.0, URL or saved file) and
  writes the same files: `{ name, reader: "postgrest", source: "http://localhost:3000/", headers?, output,
  columns?: { posts: { readOnly: ["id"], hasDefault: ["tags"] } }, emit }`. Keys come from the `<pk/>` notes. The
  document does not mark identity, serial or generated columns, nor `'{}'` defaults: fill them in with `columns`, or
  inserts require them. `Accept-Profile` in `headers` picks a schema other than the first. Views get the key of their
  table.

## Collections from a TrailBase server

An entry with `reader: "trailbase"` reads the record APIs of a running TrailBase server:

```ts
{
  name: "trail",
  reader: "trailbase",
  source: "http://localhost:4000", // undefined fails with "Set it to the server's URL"
  config: "traildepot/config.textproto", // default; its record_apis are the APIs read
  headers: { Authorization: "Bearer <token>" }, // optional, for SCHEMA granted in acl_authenticated
  output: "src/db",
  emit: { collections: { preset: "trailbase", tables: { todos: { key: "id", version: "updated_at", pageSize: 100 } } } },
}
```

- Each record API needs `SCHEMA` in `acl_world` (or `acl_authenticated` plus `headers`). One that refuses gets no
  types; the command prints `<api>: not read, <reason>`. The run fails only when none can be read.
- Writes `<Api>Row`, `<Api>Insert`, `<Api>Update` per record API, columns sorted by name: `INTEGER`/`REAL` ->
  `number`, `TEXT`/`BLOB`/UUID -> `string`, `jsonschema(...)` columns -> `Json`, `ANY` -> `unknown`. Inserts make
  columns optional unless the Insert schema requires them (defaults, nullable columns and the `INTEGER` key are optional).
- The schema does not mark the key: `tables.<api>.key` is required for a collection, otherwise
  `<api>: no collection, the backend does not say which column is its primary key`.
- `<name>.db.ts` exports `createCollections({ client, socket })`, `socket` optional; only record APIs with
  `enable_subscriptions: true` get it. Options: `key`, `version`, `pageSize`.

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

Docs: https://hyperfetch.bettertyped.com/docs/cli/overview, https://hyperfetch.bettertyped.com/docs/cli/commands/init,
https://hyperfetch.bettertyped.com/docs/cli/commands/generate, https://hyperfetch.bettertyped.com/docs/core/sdk
