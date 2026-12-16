<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-convex/overview"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/convex.png" alt="Hyper Fetch Convex. Convex functions as typed requests, with cache, hooks, live queries and db collections." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-convex/overview"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-convex/overview">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/adapter-convex/Functions/ConvexAdapter">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/convex"><img src="https://img.shields.io/npm/v/@hyper-fetch/convex?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/convex"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/convex&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/convex"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/convex&external=@hyper-fetch/core,@hyper-fetch/sockets,@hyper-fetch/db,convex" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/convex` runs the query, mutation and action functions of a [Convex](https://www.convex.dev) deployment as
Hyper Fetch requests, and keeps query results live through `@hyper-fetch/sockets` listeners. `createConvexSdk` types
every function from Convex's generated `api`, so `useFetch`, `useSubmit` and `useListener` work on them as they do on
HTTP endpoints. `@hyper-fetch/convex/db` turns a query function into a live `@hyper-fetch/db` collection.

## 🎯 Key Capabilities

- 🧬 **Typed from your `api`** - Arguments, return values and function kinds come from `convex/_generated/api`
- 📡 **Live queries** - `$listener` subscribes to a query function with `ConvexClient.onUpdate`
- 💾 **Cached per arguments** - Each function and set of arguments is its own cache entry, and queries are deduplicated
- 🛡️ **Errors you can render** - A function that throws resolves with the error, `ConvexError` data included, and
  `send()` never throws
- 🗃️ **Live db collections** - `convexQueryCollection` makes a query function a collection with optimistic writes
- 🔌 **One connection** - Requests and listeners share the `ConvexClient` your app already creates

## 🚀 Quick Start

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/convex convex
```

```ts
import { createClient } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";
import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "@hyper-fetch/convex";
import { ConvexClient } from "convex/browser";

import { api } from "../convex/_generated/api";

const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
const client = createClient({ url: import.meta.env.VITE_CONVEX_URL }).setAdapter(ConvexAdapter(convex));
const socket = new Socket({ url: import.meta.env.VITE_CONVEX_URL, adapter: ConvexSocketAdapter(convex) });

export const sdk = createConvexSdk(api, { client, socket });

const { data, error } = await sdk.messages.list.$query.send({ payload: { channel: "general" } });
```

## 📚 Documentation

- **[Convex Adapter](https://hyperfetch.bettertyped.com/docs/integrations/adapter-convex/overview)** - Setup, the SDK,
  how functions map to requests, and limits
- **[DB Convex](https://hyperfetch.bettertyped.com/docs/db/convex)** - `convexQueryCollection` for live collections
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/adapter-convex/Functions/ConvexAdapter)** - Every
  adapter, function and type

## 💡 Examples

### Call a mutation

```ts
const { data: message, error } = await sdk.messages.send.$mutation.send({
  payload: { channel: "general", author: "Ada", body: "Hello" },
});
```

### Listen to a query

```ts
const stop = sdk.messages.list.$listener
  .setPayload({ channel: "general" })
  .listen(({ data }) => console.log(data.length, "messages"));
```

### Live collections with @hyper-fetch/db

```ts
import { createDb, eq } from "@hyper-fetch/db";
import { convexQueryCollection } from "@hyper-fetch/convex/db";

const db = createDb({
  message: convexQueryCollection(MessageSchema, {
    query: sdk.messages.list.$listener,
    where: { channel: "channel" },
    key: "_id",
  }),
});

const query = db.message.where((message) => eq(message.channel, "general")); // live through messages.list
```

### Use with React

```tsx
import { useFetch, useListener, useSubmit } from "@hyper-fetch/react";

const Channel = ({ channel }: { channel: string }) => {
  const { data } = useListener(sdk.messages.list.$listener.setPayload({ channel }));
  const { submit } = useSubmit(sdk.messages.send.$mutation);

  return (
    <button onClick={() => submit({ payload: { channel, author: "Ada", body: "Hi" } })}>
      Say hi to {data?.length ?? 0} messages
    </button>
  );
};
```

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
