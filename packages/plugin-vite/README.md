<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/cli/vite-plugin"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/plugin-vite.png" alt="Hyper Fetch Vite Plugin. Save the schema. The SDK follows. Vite generates your typed SDKs on every start and build, and again in dev the moment a local schema changes." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/cli/vite-plugin"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/cli/vite-plugin">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/plugin-vite/Functions/hyperFetch">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/plugin-vite"><img src="https://img.shields.io/npm/v/@hyper-fetch/plugin-vite?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/plugin-vite"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/plugin-vite&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/plugin-vite"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/plugin-vite&external=@hyper-fetch/cli,vite" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://hyperfetch.bettertyped.com/docs/cli/vite-plugin"><img src="https://img.shields.io/badge/Vite-5%2B-646CFF" alt="Integration" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/plugin-vite` is the Vite plugin of the Hyper Fetch CLI. It generates the typed SDKs of
`hyper-fetch.config.ts` whenever Vite starts, in dev and in build, and again in dev when a local schema changes, so the
SDK never drifts from the API and nobody has to remember `hyper-fetch generate`.

## 🎯 Key Capabilities

- 🔁 **Save the schema, get the SDK** - Local OpenAPI files are watched and the SDK is rewritten on every save
- 🚨 **Breaking changes in sight** - A change that breaks SDK calls is printed in the terminal and the browser console
- 📄 **Real files, not a virtual module** - Editors, `tsc` and specs see the types without Vite running
- 🔇 **No HMR for nothing** - A file is written only when its code changed
- 🌐 **Remote schemas too** - Fetched once at start, or polled with `refresh: "30s"` while you work
- ✈️ **Builds that survive an outage** - `offline: "use-existing"` builds with the SDK on disk when the API is down
- 🧭 **One config for everything** - Reads the same `hyper-fetch.config.ts` as `hyper-fetch generate`

## 🚀 Quick Start

```bash
npm install -D @hyper-fetch/plugin-vite @hyper-fetch/cli
```

```ts
// hyper-fetch.config.ts
import { defineConfig } from "@hyper-fetch/cli";

export default defineConfig({
  sdks: [{ name: "petstore", source: "./openapi.yaml", output: "src/api" }],
});
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { hyperFetch } from "@hyper-fetch/plugin-vite";

export default defineConfig({
  plugins: [hyperFetch()],
});
```

Start Vite and the terminal shows `[hyper-fetch] src/api/petstore.sdk.ts written`. Requires Vite 5 or newer.

## 📚 Documentation

- **[Vite plugin](https://hyperfetch.bettertyped.com/docs/cli/vite-plugin)** - When it generates, breaking change
  reports, polling and offline builds
- **[Config file](https://hyperfetch.bettertyped.com/docs/cli/commands/generate#generate-from-a-config-file)** - The
  `sdks` list the plugin and the CLI share
- **[diff](https://hyperfetch.bettertyped.com/docs/cli/commands/diff)** - The rules that decide what counts as breaking
- **[Example](https://hyperfetch.bettertyped.com/examples/integrations/openapi-vite-plugin)** - A runnable app with a
  local `openapi.yaml`
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/plugin-vite/Functions/hyperFetch)** - `hyperFetch()` and
  its options

## 💡 Examples

### Use the generated SDK

```ts
// src/api/index.ts
import { createClient } from "@hyper-fetch/core";
import { createSdk } from "./petstore.sdk";

export const sdk = createSdk(createClient({ url: "https://petstore3.swagger.io/api/v3" }));

const { data, error } = await sdk.pet.$petId.$get.setParams({ petId: 1 }).send();
```

### Poll a schema served by your backend

```ts
// vite.config.ts
export default defineConfig({
  plugins: [hyperFetch({ refresh: "30s" })],
});
```

The schema is fetched again every 30 seconds while the dev server runs. A failed poll warns once and keeps the files.

### Build in CI without reaching the API

```ts
// vite.config.ts
export default defineConfig({
  plugins: [hyperFetch({ offline: "use-existing" })],
});
```

`vite build` fails by default when a remote schema cannot be read. With `"use-existing"` it warns and builds with the
committed SDK instead.

### Skip the config file

```ts
// vite.config.ts
export default defineConfig({
  plugins: [
    hyperFetch({
      sdks: [{ name: "petstore", source: "./openapi.yaml", output: "src/api" }],
    }),
  ],
});
```

Paths are relative to the Vite root. When `sdks` is set, `hyper-fetch.config.ts` is not read.

### Move over from `@hyper-fetch/cli/vite`

```diff
- import { hyperFetch } from "@hyper-fetch/cli/vite";
+ import { hyperFetch } from "@hyper-fetch/plugin-vite";
```

Up to 10.16 the plugin shipped inside the CLI. Install `@hyper-fetch/plugin-vite`; the options are the same.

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
