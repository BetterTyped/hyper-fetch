<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/cli/commands/generate"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/cli.png" alt="Hyper Fetch CLI. OpenAPI schema in. Typed SDK out. One command turns an OpenAPI 3 schema into a typed SDK." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/cli/overview"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/cli/commands/generate">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/cli/Classes/OpenapiRequestGenerator">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/cli"><img src="https://img.shields.io/npm/v/@hyper-fetch/cli?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/cli"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/cli&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://hyperfetch.bettertyped.com/docs/cli/commands/generate"><img src="https://img.shields.io/badge/size-runs%20with%20npx-007ec6" alt="Runs with npx" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://hyperfetch.bettertyped.com/docs/cli/commands/generate"><img src="https://img.shields.io/badge/OpenAPI-3.x-6BA539?logo=openapiinitiative&logoColor=white" alt="OpenAPI" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

The Hyper Fetch CLI reads an OpenAPI 3 or Swagger 2.0 schema and writes a typed SDK built on `@hyper-fetch/core`. Every operation
becomes a typed request, with params, payloads, query params, responses and errors taken from the schema. The output is
one plain TypeScript file you own, so there is no runtime to adopt and nothing to eject from.

## 🎯 Key Capabilities

- 🪄 **One command, full SDK** - Point it at a schema and get a typed client for every endpoint
- 🔮 **Types you never write** - Params, payloads, query params, responses and errors come from the schema
- 🧭 **Paths become properties** - `GET /users/{userId}` is `sdk.users.$userId.$get` with typed `setParams()`
- 📡 **Remote or local schemas** - A URL or a local file, JSON or YAML, OpenAPI 3 or Swagger 2.0
- 🗂️ **Every SDK in one config** - List them in `hyper-fetch.config.ts` and run `hyper-fetch generate`
- 🧪 **Mocks from the schema** - `emit: { mocks: true }` writes a mock of every operation, from the schema's examples
- 🗃️ **Db collections from the schema** - `emit: { collections: true }` writes a `@hyper-fetch/db` collection for
  every REST resource, with a generated schema that validates its rows
- 🧭 **Interactive or scripted** - Run it bare for prompts, or use the config file in CI
- ⚡ **Vite plugin** - `@hyper-fetch/plugin-vite` regenerates the SDK when Vite starts and when the schema changes
- 🚨 **Breaking change reports** - `hyper-fetch diff` names every change that breaks SDK calls, for PRs and CI
- 🔓 **No lock-in** - The output is standard `@hyper-fetch/core` code you can read, edit and extend
- ⚡ **Every HyperFetch feature** - Cache, retries, deduplication, offline replay and React hooks on every endpoint

## 🚀 Quick Start

```bash
# 1. Create the api.json config and the output folder (default: src/api)
npx @hyper-fetch/cli init

# 2. Generate the SDK from your schema
npx @hyper-fetch/cli generate --url https://api.example.com/openapi.json
```

```ts
// 3. Use it
import { createClient } from "@hyper-fetch/core";

import { createSdk } from "./api/api.sdk";

const sdk = createSdk(createClient({ url: "https://api.example.com" }));

const { data: users } = await sdk.users.$get.send();
const { data: user } = await sdk.users.$userId.$get.setParams({ userId: 1 }).send();
```

## 📋 Commands

### `init`

Creates the `api.json` config at the project root and the directory for generated files.

```bash
npx @hyper-fetch/cli init
```

| Flag                 | Description                                         |
| -------------------- | --------------------------------------------------- |
| `-y`, `--yes`        | Skip prompts and use the defaults (`src/api/`)      |
| `-c`, `--cwd <path>` | Working directory (default: the current directory)  |

Without `--yes` it asks for the main directory (`src`, `app` or a custom path) and the API subdirectory (default `api`).

### `generate`

Reads an OpenAPI 3 or Swagger 2.0 schema, in JSON or YAML, and writes the SDK file.

```bash
npx @hyper-fetch/cli generate --url <schema> [options]
```

| Flag                      | Description                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| `-u`, `--url <url>`       | Schema source, a URL or a local file path relative to the cwd       |
| `-f`, `--fileName <name>` | Output file name (default: `api.sdk.ts`)                            |
| `-o`, `--overwrite`       | Overwrite an existing file without asking                           |
| `-c`, `--cwd <path>`      | Working directory (default: the current directory)                  |

Without flags the CLI generates every SDK of `hyper-fetch.config.ts` when the project has one, and otherwise prompts
for every option. `--template` still parses, and the format is read from the schema.

### `diff`

Compares two versions of a schema by SDK path and reports the changes that break SDK calls, such as a removed
operation or a new required field.

```bash
npx @hyper-fetch/cli diff openapi.previous.yaml openapi.yaml --fail-on breaking
```

| Flag                   | Description                                                            |
| ---------------------- | ---------------------------------------------------------------------- |
| `--format <format>`    | `text` (default), `md` for a pull request comment, or `json`           |
| `--fail-on breaking`   | Exit with code 1 when a change breaks SDK calls                        |
| `-c`, `--cwd <path>`   | Working directory the schema paths are relative to                     |

### `add`

Adds a public API from the HyperFetch registry. It downloads the API's pinned OpenAPI document, checks its sha256
hash, adds it to `hyper-fetch.config.ts` (or creates the file) and generates the SDK, then prints a client setup.

```bash
npx @hyper-fetch/cli add stripe
```

| Flag                      | Description                                                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| `[names...]`              | Registry names or manifest URLs. Without them, pick from a list                  |
| `-o`, `--output <dir>`    | Folder for the SDKs (default: the folder the config uses, or `src/api`)          |
| `-r`, `--registry <src>`  | `latest`, a registry URL or a local folder (default: the registry of this version) |
| `-y`, `--yes`             | Skip the confirmation                                                            |
| `-c`, `--cwd <path>`      | Working directory (default: the current directory)                               |

See the [registry](https://hyperfetch.bettertyped.com/docs/cli/registry/) for the APIs you can add. A document that
does not match its hash stops the command before anything is written. An existing config is edited
only when its `sdks` is a plain array, otherwise the entries are printed for you to paste.

## ⚙️ Configuration

### `hyper-fetch.config.ts`

List the SDKs of the project, then `npx @hyper-fetch/cli generate` writes all of them, without prompts. A file whose code
did not change is not written again.

```ts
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

| Field         | Description                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `name`        | Names the file `<name>.sdk.ts`                                                                               |
| `source`      | A URL, or a path relative to the config file. OpenAPI 3 or Swagger 2.0, JSON or YAML                         |
| `output`      | The folder the file is written to, relative to the config file                                               |
| `headers`     | Headers sent when `source` is a URL                                                                          |
| `integrity`   | Optional `sha256-<base64>` hash. Generation stops when the schema does not match                             |
| `emit`        | Files written next to the SDK. `mocks: true` adds `<name>.mocks.ts`, `collections: true` adds `<name>.db.ts` |
| `collections` | `validate: false` types rows without schemas; `resources` sets each collection's key, version and list       |

### Mocks

With `emit: { mocks: true }`, `generate` also writes `<name>.mocks.ts`: `mockData`, `mockErrors`, `createMocks` and
`mocks`. Data comes from the schema's examples first and is generated with a seed where there are none, so the file
only changes with the schema.

```ts
import { createMocks, mocks } from "./api/pets.mocks";

const sdk = createSdk(client).$configure(mocks);
const failing = createSdk(client).$configure(createMocks({ "pets.$petId.$get": 404 }, { responseTime: 500 }));
```

### Db collections

With `emit: { collections: true }`, `generate` also writes `<name>.db.ts`: `createCollections(sdk)`, a
[`@hyper-fetch/db`](https://hyperfetch.bettertyped.com/docs/db/overview) collection for every REST resource. A resource
is a `GET /posts/{postId}` that answers an object, and its list, writes and key come from the same paths. Resources the
CLI cannot derive are printed with the reason, and `collections.resources` in the config sets what the schema cannot
tell. Each collection validates its rows with a schema from `<name>.schemas.ts`, which has no runtime dependency;
`collections: { validate: false }` types them with `rowType<T>()` instead.

```ts
import { createDb } from "@hyper-fetch/db";
import { createCollections } from "./api/blog.db";

const db = createDb(createCollections(createSdk(client)));
```

### Vite plugin

`hyperFetch()` from [`@hyper-fetch/plugin-vite`](https://github.com/BetterTyped/hyper-fetch/tree/main/packages/plugin-vite)
generates the SDKs of `hyper-fetch.config.ts` whenever Vite starts, in dev and in build, and again in dev when a local
schema changes. It writes real files, only when their code changed.

```bash
npm install --save-dev @hyper-fetch/plugin-vite
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { hyperFetch } from "@hyper-fetch/plugin-vite";

export default defineConfig({
  plugins: [hyperFetch({ refresh: "30s", offline: "use-existing" })],
});
```

| Option    | Description                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------- |
| `sdks`    | The SDKs to generate, instead of reading `hyper-fetch.config.ts`                                |
| `refresh` | Fetch remote schemas again at this interval in dev, such as `"30s"`. Off by default             |
| `offline` | `"use-existing"` builds with the SDK on disk when a remote schema cannot be read. Default `"fail"` |

In dev a schema that cannot be read logs a warning and keeps the file on disk, and a regeneration that breaks SDK calls
prints the breaking changes in the terminal and the browser console.

### Collections from Postgres

An entry with `reader: "postgres"` reads the tables of a database from its catalog, over a connection string. It writes
`<name>.types.ts` with `Row`, `Insert` and `Update` per table, typed like `supabase gen types`, and with
`emit.collections`, `<name>.db.ts` with one `@hyper-fetch/db` collection per table and `<name>.schemas.ts` with the
generated schema each collection checks rows with. `validate: false` types the collections with `rowType` instead.

```ts
export default defineConfig({
  sdks: [
    {
      name: "app",
      reader: "postgres",
      source: process.env.DATABASE_URL,
      output: "src/db",
      emit: { collections: { preset: "supabase", tables: { posts: { version: "updated_at" } } } },
    },
  ],
});
```

The reader reads the system catalog only, never a row, so connect with a role that can only log in. Options such as
`version` and `stable` are never inferred, and tables without a single-column primary key are listed with the reason.
Without a database connection, `reader: "postgrest"` reads the document PostgREST serves at its root instead, with
`columns` for the identity, serial and generated columns the document does not mark.
See [Collections from Postgres](https://hyperfetch.bettertyped.com/docs/cli/database-collections).

### Collections from TrailBase

An entry with `reader: "trailbase"` takes the record APIs from the server's `traildepot/config.textproto` and reads each
one's schema from the running server. Each record API needs `SCHEMA` in its ACL. The schema does not mark the key, so
name it per record API to get a collection.

```ts
export default defineConfig({
  sdks: [
    {
      name: "trail",
      reader: "trailbase",
      source: "http://localhost:4000",
      output: "src/db",
      emit: { collections: { preset: "trailbase", tables: { todos: { key: "id" } } } },
    },
  ],
});
```

See [Collections from TrailBase](https://hyperfetch.bettertyped.com/docs/cli/trailbase-collections).

### `api.json`

`init` writes `api.json`, which the flags use to decide where the file goes.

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

| Field     | Description                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------- |
| `tsx`     | `true` generates `.ts` files, `false` generates `.js`                                             |
| `aliases` | Path aliases resolved through your `tsconfig.json` paths. They decide where the SDK file is written |

## 📁 What gets generated

One TypeScript file under your API directory, for example `src/api/api.sdk.ts`, with:

1. **Schema types** - an interface for every schema component
2. **Operation types** - `ResponseType`, `RequestBody`, `QueryParams`, `PathParams` and `ErrorType` per operation
3. **`SdkSchema`** - a tree that mirrors your paths, with a `$`-prefixed key per HTTP method (`$get`, `$post`, ...)
4. **`createSdk`** - a factory that binds the tree to your client

```ts
// Simplified output
import { createSdk as coreCreateSdk } from "@hyper-fetch/core";
import type { ClientInstance, RequestModel } from "@hyper-fetch/core";

declare namespace Components {
  namespace Schemas {
    export interface User {
      id: number;
      name: string;
    }
  }
}

export type GetUsersResponseType = Components.Schemas.User[];

export type SdkSchema = {
  users: {
    $get: RequestModel<{ response: GetUsersResponseType; endpoint: "/users" }>;
  };
};

export const createSdk = <Client extends ClientInstance>(
  client: Client,
  options?: Parameters<typeof coreCreateSdk>[1] | undefined,
) => {
  return coreCreateSdk<Client, SdkSchema>(client, options);
};
```

## ⚠️ Good to know

- **`operationId` is optional.** Operations without one get names from the method and path, for example
  `GetUsers$userIdResponseType` for `GET /users/{userId}`
- **JSON or YAML, OpenAPI 3 or Swagger 2.0.** Swagger 2.0 is converted to OpenAPI 3 before generating
- **Remote schemas are fetched with a plain GET.** Set `headers` in `hyper-fetch.config.ts` for protected schemas
- **Path params are converted.** `{userId}` becomes `:userId` in the endpoint and `$userId` in the SDK tree
- **Path segments are camelCased.** `/user-profiles` becomes `sdk.userProfiles`

## 📚 Documentation

- **[CLI Overview](https://hyperfetch.bettertyped.com/docs/cli/overview)** - What the CLI does and when to use it
- **[`generate`](https://hyperfetch.bettertyped.com/docs/cli/commands/generate)** - Every flag and the generated output
- **[`diff`](https://hyperfetch.bettertyped.com/docs/cli/commands/diff)** - Breaking change rules and a GitHub Actions recipe
- **[Vite plugin](https://hyperfetch.bettertyped.com/docs/cli/vite-plugin)** - Generate the SDKs whenever Vite starts
- **[`init`](https://hyperfetch.bettertyped.com/docs/cli/commands/init)** - Project setup and path aliases
- **[SDK](https://hyperfetch.bettertyped.com/docs/core/sdk)** - How `createSdk` turns a schema into requests
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/cli/Classes/OpenapiRequestGenerator)** - `OpenapiRequestGenerator` for scripts

## 💡 Examples

### Regenerate in CI with no prompts

```bash
npx @hyper-fetch/cli generate \
  --url https://api.example.com/openapi.json \
  --fileName api.sdk.ts \
  --overwrite
```

### Generate from a local file

```bash
npx @hyper-fetch/cli generate --url ./schemas/openapi.json --fileName billing.sdk.ts
```

### Add auth to every generated request

```ts
import { createClient } from "@hyper-fetch/core";

import { createSdk } from "./api/api.sdk";

const client = createClient({ url: "https://api.example.com" }).onAuth((request) =>
  request.setHeaders({ ...request.headers, Authorization: `Bearer ${getToken()}` }),
);

export const sdk = createSdk(client);

// Every SDK call now sends the header
const { data } = await sdk.users.me.$get.send();
```

### Use the generated SDK in React

```tsx
import { useFetch, useSubmit } from "@hyper-fetch/react";

const Pet = ({ petId }: { petId: number }) => {
  const { data, loading } = useFetch(sdk.pets.$petId.$get.setParams({ petId }));
  const { submit, submitting } = useSubmit(sdk.pets.$petId.$delete.setParams({ petId }));

  if (loading) return <Spinner />;
  return <PetCard pet={data} onDelete={() => submit()} deleting={submitting} />;
};
```

### Run the generator from a script

```ts
import { generateSdk } from "@hyper-fetch/cli";

// Writes src/api/pets.sdk.ts, only when its code changed
const { path, format, changed } = await generateSdk({
  name: "pets",
  source: "./openapi.yaml",
  output: "src/api",
  cwd: process.cwd(),
});
```

> The generator is inspired by [openapi-client-axios](https://www.npmjs.com/package/openapi-client-axios).

## 🧩 Hyper Fetch Ecosystem

One typed client for every backend. Swap the adapter and keep the same `createRequest()` everywhere.

<table align="center">
  <tr>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/core"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-hyper-fetch.svg" width="36" height="36" alt="" /><br /><sub><b>Core</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/react"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-react.svg" width="36" height="36" alt="" /><br /><sub><b>React</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/sockets"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-sockets.svg" width="36" height="36" alt="" /><br /><sub><b>Sockets</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/db"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-hyper-fetch.svg" width="36" height="36" alt="" /><br /><sub><b>DB</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/cli"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-openapi.svg" width="36" height="36" alt="" /><br /><sub><b>OpenAPI CLI</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-graphql"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-graphql.svg" width="36" height="36" alt="" /><br /><sub><b>GraphQL</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-trpc"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-trpc.svg" width="36" height="36" alt="" /><br /><sub><b>tRPC</b></sub></a></td>
  </tr>
  <tr>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-orpc"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-orpc-dark.svg" /><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-orpc.svg" width="36" height="36" alt="" /></picture><br /><sub><b>oRPC</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-mcp"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-mcp-dark.svg" /><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-mcp.svg" width="36" height="36" alt="" /></picture><br /><sub><b>MCP</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/hono"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-hono.svg" width="36" height="36" alt="" /><br /><sub><b>Hono</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/elysia"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-elysia.svg" width="36" height="36" alt="" /><br /><sub><b>Elysia</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-firebase"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-firebase.svg" width="36" height="36" alt="" /><br /><sub><b>Firebase</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-axios"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-axios.svg" width="36" height="36" alt="" /><br /><sub><b>Axios</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-postgrest"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-rest.svg" width="36" height="36" alt="" /><br /><sub><b>PostgREST</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-trailbase"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-trailbase.svg" width="36" height="36" alt="" /><br /><sub><b>TrailBase</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-supabase"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-supabase.svg" width="36" height="36" alt="" /><br /><sub><b>Supabase</b></sub></a></td>
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/hyper-flow"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/hyper-flow.svg" width="36" height="36" alt="" /><br /><sub><b>HyperFlow</b></sub></a></td>
  </tr>
</table>

## 💖 Sponsors

<p align="center">
  <a href="https://github.com/sponsors/prc5">
    <img src="https://raw.githubusercontent.com/prc5/sponsors/main/packages/other/sponsorkit/sponsors.svg?raw=true" alt="Sponsors" />
  </a>
</p>

## License

[Apache-2.0](https://github.com/BetterTyped/hyper-fetch/blob/main/License.md)
