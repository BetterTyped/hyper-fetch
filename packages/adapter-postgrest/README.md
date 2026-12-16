<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-postgrest/overview"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/postgrest.png" alt="Hyper Fetch PostgREST. Postgres tables, collections in one call. Supabase, Neon and PostgREST as typed requests and db collections." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-postgrest/overview"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/db/postgrest">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/adapter-postgrest/Functions/PostgrestAdapter">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/postgrest"><img src="https://img.shields.io/npm/v/@hyper-fetch/postgrest?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/postgrest"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/postgrest&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/postgrest"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/postgrest&external=@hyper-fetch/core,@hyper-fetch/db" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://postgrest.org"><img src="https://img.shields.io/badge/PostgREST-12+-336791?logo=postgresql&logoColor=white" alt="PostgREST" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/postgrest` connects HyperFetch to PostgREST, the REST API over Postgres behind Supabase and Neon's Data
API. Its adapter sends PostgREST filters as written, and `postgrestCollection` turns a table into a `@hyper-fetch/db`
collection, so every view shares the same rows, optimistic writes and offline outbox.

## 🎯 Key Capabilities

- 🐘 **A Postgres table in one call** - `postgrestCollection` gives the db list loads, key reads and writes for a table
- 🎯 **Filters run on the server** - `eq`, `gt`, `inArray` and `orderBy` become PostgREST filters, never client scans
- 🧾 **The rows Postgres stored** - Writes return defaults, triggers and generated keys straight into your lists
- 🔗 **Related rows in one request** - `select: "*,author:users(*)"` embeds them, and `normalize` stores them once
- 🌍 **Every PostgREST server** - Supabase, Neon's Data API and self-hosted PostgREST with your own auth headers
- 🧮 **Repeated filters that work** - `[["age", "gte.18"], ["age", "lt.65"]]` sends both, as PostgREST expects

## 🚀 Quick Start

```bash
npm install @hyper-fetch/core @hyper-fetch/db @hyper-fetch/postgrest
```

```ts
import { Client } from "@hyper-fetch/core";
import { and, createDb, eq, gte } from "@hyper-fetch/db";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { postgrestCollection } from "@hyper-fetch/postgrest/db";

const client = new Client({ url: "https://<project>.supabase.co/rest/v1" })
  .setAdapter(PostgrestAdapter())
  .onAuth((request) => request.setHeaders({ ...request.headers, apikey: SUPABASE_ANON_KEY }));

const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id" });
const db = createDb({ post: Post });

// GET /posts?team_id=eq.1&likes=gte.3
const posts = db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 3)));
```

## 📚 Documentation

- **[PostgREST collections](https://hyperfetch.bettertyped.com/docs/db/postgrest)** - Queries, writes and embedded
  resources
- **[PostgREST adapter](https://hyperfetch.bettertyped.com/docs/integrations/adapter-postgrest/overview)** - Requests
  with PostgREST filters, without the db
- **[DB overview](https://hyperfetch.bettertyped.com/docs/db/overview)** - Collections, loaders and live queries
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/adapter-postgrest/Functions/PostgrestAdapter)** - Every
  function and type

## 💡 Examples

### Requests without the db

```ts
import type { PostgrestQueryParams } from "@hyper-fetch/postgrest";

const getPosts = client.createRequest<{ response: Post[]; queryParams: PostgrestQueryParams }>()({
  endpoint: "/posts",
});

const { data } = await getPosts.send({
  queryParams: [
    ["likes", "gte.3"],
    ["likes", "lt.8"],
    ["order", "likes.desc"],
  ],
});
```

### Inserts that take the database's key

```ts
// The schema lets inserts leave out the key and columns with defaults
const Post = postgrestCollection(PostSchema.partial({ id: true, likes: true }), { client, table: "posts", key: "id" });
const db = createDb({ post: Post });

const { success } = await db.post.insert({ team_id: 1, title: "New" });
// The row shows at once and takes the id Postgres generated when the response arrives
```

Without a schema, `rowType<Row, Insert>()` from `@hyper-fetch/db` gives the row and insert types, such as a Drizzle
table's, and rows are not validated:

```ts
const Post = postgrestCollection(rowType<typeof posts.$inferSelect, typeof posts.$inferInsert>(), {
  client,
  table: "posts",
  key: "id",
});
```

### Posts with their author

```ts
const User = collection(UserSchema, { key: "id" });
const Post = postgrestCollection(PostWithAuthorSchema, {
  client,
  table: "posts",
  key: "id",
  select: "*,author:users(*)",
}).normalize(User, (post) => (post.author ? [post.author] : []));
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
