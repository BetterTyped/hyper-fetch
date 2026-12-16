<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-supabase/overview"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/supabase.png" alt="Hyper Fetch Supabase. Supabase tables, live in every list. Realtime changes as socket events, and db collections that PostgREST loads and Realtime keeps current." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-supabase/overview"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/db/supabase">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/adapter-supabase/Functions/SupabaseSocketAdapter">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/supabase"><img src="https://img.shields.io/npm/v/@hyper-fetch/supabase?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/supabase"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/supabase&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/supabase"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/supabase&external=@hyper-fetch/core,@hyper-fetch/sockets,@hyper-fetch/db,@hyper-fetch/postgrest,@supabase/supabase-js" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://supabase.com/docs/guides/realtime"><img src="https://img.shields.io/badge/supabase--js-2.50+-3ECF8E?logo=supabase&logoColor=white" alt="supabase-js" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/supabase` connects HyperFetch to Supabase Realtime. Its socket adapter turns a table's inserts, updates
and deletes into listener events over the supabase-js client your app already has, and `supabaseCollection` turns a
table into a live `@hyper-fetch/db` collection: PostgREST loads and writes the rows, and Realtime keeps every list
current.

## 🎯 Key Capabilities

- ⚡ **Live tables in one call** - `supabaseCollection` gives the db loads, key reads, writes and Realtime syncs
- 🎯 **Lists that stay correct** - A row that stops matching a list leaves it, and one that starts matching joins it
- 📡 **Filtered channels** - Lists listen to `team_id=eq.1` on Realtime when you declare `team_id` stable
- 🔐 **Your own client** - Realtime runs on your supabase-js client, with its key, session and row level security
- 🔁 **Reconnects that catch up** - A lost channel reconnects, and the lists it keeps live reload what they missed
- 🧩 **Typed changes without the db** - `SupabaseChange<Row>` types each insert, update and delete a listener hears

## 🚀 Quick Start

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/db @hyper-fetch/postgrest @hyper-fetch/supabase @supabase/supabase-js
```

```ts
import { createClient } from "@supabase/supabase-js";
import { Client } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";
import { createDb, eq } from "@hyper-fetch/db";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";
import { supabaseCollection } from "@hyper-fetch/supabase/db";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const client = new Client({ url: `${SUPABASE_URL}/rest/v1` })
  .setAdapter(PostgrestAdapter())
  .onAuth((request) => request.setHeaders({ ...request.headers, apikey: SUPABASE_PUBLISHABLE_KEY }));
const socket = new Socket({ url: SUPABASE_URL, adapter: SupabaseSocketAdapter(supabase) });

const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
const db = createDb({ post: Post });

// Loads team 1 through PostgREST, then hears team_id=eq.1 on Realtime
const posts = db.post.where((post) => eq(post.team_id, 1));
```

## 📚 Documentation

- **[Supabase collections](https://hyperfetch.bettertyped.com/docs/db/supabase)** - Live lists, stable fields and what
  Realtime sends
- **[Supabase Realtime adapter](https://hyperfetch.bettertyped.com/docs/integrations/adapter-supabase/overview)** -
  Table changes as listener events, without the db
- **[PostgREST collections](https://hyperfetch.bettertyped.com/docs/db/postgrest)** - Queries, writes and embedded
  resources
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/adapter-supabase/Functions/SupabaseSocketAdapter)** -
  Every function and type

## 💡 Examples

### Changes without the db

```ts
import type { SupabaseChange, SupabaseChangesPayload } from "@hyper-fetch/supabase";

const onPostChange = socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload | undefined>()({
  topic: "posts",
});

const stop = onPostChange
  .setPayload({ event: "INSERT", filter: "team_id=eq.1" })
  .listen(({ data }) => notify(`New post: ${data.new.title}`));
```

### A live list with filters on the client

```ts
// team_id is stable, so the list listens to team_id=eq.1. likes can change, so it is checked on the client:
// a post that drops below 10 likes leaves the list, one that reaches 10 joins it
const popular = db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 10)));
const unsubscribe = popular.subscribe(() => render(popular.getSnapshot().data));
```

### Posts with their author

```ts
// With select, every inserted or updated row is loaded by key, so the author arrives with it
const Post = supabaseCollection(PostWithAuthorSchema, {
  client,
  socket,
  table: "posts",
  key: "id",
  stable: ["team_id"],
  select: "*,author:users(*)",
});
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
    <td align="center" width="110"><a href="https://github.com/BetterTyped/hyper-fetch/tree/main/packages/adapter-postgrest"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/documentation/static/img/integration-rest.svg" width="36" height="36" alt="" /><br /><sub><b>PostgREST</b></sub></a></td>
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
