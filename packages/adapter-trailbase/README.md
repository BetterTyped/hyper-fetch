<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/db/trailbase"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/trailbase.png" alt="Hyper Fetch TrailBase. TrailBase records, live in one call. Record APIs as live db collections." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/db/trailbase"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/db/trailbase">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/adapter-trailbase/Functions/TrailBaseSocketAdapter">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/trailbase"><img src="https://img.shields.io/npm/v/@hyper-fetch/trailbase?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/trailbase"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/trailbase&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/trailbase"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/trailbase&external=@hyper-fetch/core,@hyper-fetch/sockets,@hyper-fetch/db" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://trailbase.io"><img src="https://img.shields.io/badge/TrailBase-0.37+-0273aa" alt="TrailBase" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/trailbase` connects HyperFetch to [TrailBase](https://trailbase.io), the single-binary backend on
SQLite. `trailbaseCollection` turns a record API into a live `@hyper-fetch/db` collection, and
`TrailBaseSocketAdapter` streams its changes to any listener, so every view shares the same rows, optimistic writes and
offline outbox.

## 🎯 Key Capabilities

- 🗃️ **A record API in one call** - `trailbaseCollection` gives the db list loads, key reads, writes and live changes
- 🎯 **Filters run on the server** - `eq`, `gt`, `inArray` and `orderBy` become TrailBase's `filter[...]` and `order`
- 📡 **Changes from every client** - One subscription keeps each loaded list current, also when a row leaves a filter
- 🧷 **No missed event goes unnoticed** - A gap in the sequence numbers reconnects and reloads the lists
- 📜 **Pages in any order** - `fetchNextPage` loads after the last row, sorted by any field, not only the key
- ✍️ **Writes that show at once** - Inserts, updates and deletes are optimistic and wait in the outbox while offline

## 🚀 Quick Start

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/db @hyper-fetch/trailbase
```

```ts
import { Client } from "@hyper-fetch/core";
import { createDb, eq } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { TrailBaseSocketAdapter } from "@hyper-fetch/trailbase";
import { trailbaseCollection } from "@hyper-fetch/trailbase/db";
import { z } from "zod";

const TodoSchema = z.object({ id: z.number().optional(), title: z.string(), done: z.number() });

const client = new Client({ url: "http://localhost:4000" });
const socket = new Socket({ url: "http://localhost:4000", adapter: TrailBaseSocketAdapter() });

const db = createDb({ todo: trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id" }) });

// GET /api/records/v1/todos?filter[$and][0][done][$eq]=0&order=id&limit=50
const open = db.todo.where((todo) => eq(todo.done, 0));
```

## 📚 Documentation

- **[TrailBase collections](https://hyperfetch.bettertyped.com/docs/db/trailbase)** - Queries, pages, writes and live
  changes
- **[DB overview](https://hyperfetch.bettertyped.com/docs/db/overview)** - Collections, loaders and live queries
- **[Listeners](https://hyperfetch.bettertyped.com/docs/sockets/listener)** - Listening to a topic, and what a
  listener receives
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/adapter-trailbase/Functions/TrailBaseSocketAdapter)** -
  Every function and type

## 💡 Examples

### Signed-in users

```ts
const client = new Client({ url }).onAuth((request) => request.setHeaders({ ...request.headers, authorization: `Bearer ${session.auth_token}` }));
const socket = new Socket({
  url,
  adapter: TrailBaseSocketAdapter(),
  adapterOptions: { headers: { authorization: `Bearer ${session.auth_token}` } },
});
```

### Changes without the db

```ts
import type { TrailBaseChangeEvent } from "@hyper-fetch/trailbase";

const onTodo = socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" });

const stop = onTodo.listen(({ data, extra }) => {
  if ("Insert" in data) console.log(extra.seq, "added", data.Insert.title);
  if ("Delete" in data) console.log(extra.seq, "removed", data.Delete.id);
});
```

### A feed that pages by date

```ts
const feed = db.todo.orderBy((todo) => todo.created, "desc").infinite({ pageSize: 20 });

feed.subscribe(() => render(feed.getSnapshot().pages));
await feed.fetchNextPage(); // the 20 todos created before the last one shown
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
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-trailbase"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-trailbase.svg" width="36" height="36" alt="" /><br /><sub><b>TrailBase</b></sub></a></td>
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
