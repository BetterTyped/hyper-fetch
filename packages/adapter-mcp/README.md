<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview"><img src="https://raw.githubusercontent.com/BetterTyped/hyper-fetch/main/.github/assets/packages/mcp.png" alt="Hyper Fetch MCP. MCP tools. Called from your app. Tools and resources of MCP servers as typed requests, cached by their arguments, with progress, cancellation and typed failures." /></a>
</p>

<p align="center">
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview"><b>Quick Start</b></a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview">Documentation</a> ·
  <a href="https://hyperfetch.bettertyped.com/docs/api/adapter-mcp/Functions/McpAdapter">API Reference</a> ·
  <a href="https://github.com/BetterTyped/hyper-fetch">GitHub</a> ·
  <a href="https://discord.gg/7upC2kVmyM">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/github/stars/BetterTyped/hyper-fetch?style=flat&logo=github&color=333" alt="GitHub stars" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/mcp"><img src="https://img.shields.io/npm/v/@hyper-fetch/mcp?logo=npm&color=e76f51" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@hyper-fetch/mcp"><img src="https://api.maciejpyrc.com/portfolio/npm/downloads.svg?packages=@hyper-fetch/mcp&color=fbc646" alt="Monthly downloads" /></a>
  <a href="https://bundlejs.com/?q=@hyper-fetch/mcp"><img src="https://api.maciejpyrc.com/portfolio/npm/size.svg?package=@hyper-fetch/mcp&external=@hyper-fetch/core,@hyper-fetch/sockets" alt="Bundle size" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview"><img src="https://img.shields.io/badge/MCP-2026--07--28-18181B" alt="Integration" /></a>
  <a href="https://github.com/BetterTyped/hyper-fetch/blob/main/License.md"><img src="https://img.shields.io/github/license/BetterTyped/hyper-fetch?color=blue" alt="License" /></a>
</p>

## 📖 About

`@hyper-fetch/mcp` calls the tools and reads the resources of [MCP](https://modelcontextprotocol.io) servers as Hyper
Fetch requests, over the stateless HTTP transport of the `2026-07-28` revision. It is for apps that call an MCP server
themselves, such as a docs search box or a dashboard, and want typed data, caching and hooks instead of a hand-written
JSON-RPC client.

## 🎯 Key Capabilities

- 🔮 **Types from the tool schemas** - Arguments and `structuredContent` typed from `inputSchema` and `outputSchema`
- 💾 **Cache per argument** - `$query` calls are cached and deduplicated by their arguments
- 📄 **Resources and templates** - `$read` any resource, with template variables as typed params
- 🛡️ **Failures you can switch on** - Protocol errors, failed tools and `input_required` resolve with a typed `kind`
- 📶 **Progress and cancellation** - `notifications/progress` as progress events, `abort()` closes the stream on the server
- 🪶 **No MCP SDK needed** - One `POST` per call with the headers and `_meta` the spec asks for, JSON or event stream answers
- 🔔 **Refresh on change** - `McpSocketAdapter` listens to `resources/updated` and list changes with `subscriptions/listen`
- ⚛️ **React hooks** - `useFetch` on `$query`, `useSubmit` on `$mutation`

## 🚀 Quick Start

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/mcp
```

```ts
import { createClient, createSdk } from "@hyper-fetch/core";
import { McpAdapter, mcpSdkOptions } from "@hyper-fetch/mcp";
import type { McpSchema } from "@hyper-fetch/mcp";

const client = createClient({ url: "https://mcp.example.com/mcp" }).setAdapter(McpAdapter());

type Docs = McpSchema<{
  tools: {
    searchDocs: {
      name: "search_docs";
      arguments: { query: string };
      output: { results: { title: string; url: string }[] };
    };
  };
  resources: {
    page: { uri: "docs://pages/:slug" };
  };
}>;

// pathSegments maps a key to the tool name or the resource URI when they differ
const api = createSdk<typeof client, Docs>(
  client,
  mcpSdkOptions({ pathSegments: { searchDocs: "search_docs", page: "docs://pages/:slug" } }),
);

const { data, error } = await api.tools.searchDocs.$query.setPayload({ query: "cache" }).send();
```

## 📚 Documentation

- **[MCP Adapter](https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview)** - Setup, mapping, options, errors, CORS and authorization
- **[Notifications](https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/notifications)** - Resource updates and list changes over `subscriptions/listen`
- **[Server Routes](https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/server-route)** - Call MCP servers from your backend
- **[SDK](https://hyperfetch.bettertyped.com/docs/core/sdk)** - How `createSdk` turns a schema into requests
- **[API Reference](https://hyperfetch.bettertyped.com/docs/api/adapter-mcp/Functions/McpAdapter)** - Adapter, schema and types

## 💡 Examples

### Read a resource template

```ts
const { data } = await api.resources.page.$read.send({ params: { slug: "intro" } });

// [{ uri: "docs://pages/intro", mimeType: "text/markdown", text: "# Intro..." }]
console.log(data);
```

### Tell failures apart

```ts
const { error, status } = await api.tools.searchDocs.$query.setPayload({ query: "" }).send();

// `error` also includes the global error of the client, so check for the MCP shape first
if (error && "kind" in error) {
  if (error.kind === "tool") console.log("The tool failed:", error.content);
  if (error.kind === "protocol") console.log(error.code, error.message);
  if (error.kind === "transport" && status === 401) console.log("Sign in first");
}
```

### Follow a long call

```ts
const { data } = await api.tools.searchDocs.$mutation.send({
  payload: { query: "offline queue" },
  onDownloadProgress: ({ loaded, total }) => console.log(`${loaded} of ${total}`),
});
```

### Send an argument as a header

```ts
// For arguments the tool marks with x-mcp-header: sends "Mcp-Param-Query: cache"
const { data } = await api.tools.searchDocs.$query
  .setOptions({ argumentHeaders: { query: "Query" } })
  .send({ payload: { query: "cache" } });
```

### Refetch a resource when it changes

```ts
import { Socket } from "@hyper-fetch/sockets";
import { McpSocketAdapter, McpTopics } from "@hyper-fetch/mcp";
import type { McpResourceUpdatedPayloadType, McpResourceUpdatedType } from "@hyper-fetch/mcp";

const socket = new Socket({ url: "https://mcp.example.com/mcp", adapter: McpSocketAdapter() });
const onResourceUpdated = socket.createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({
  topic: McpTopics.resourceUpdated,
});

const read = api.resources.page.$read.setParams({ slug: "intro" });
onResourceUpdated.setPayload({ uri: "docs://pages/intro" }).listen(() => client.cache.invalidate(read));
```

### Search from React

```tsx
import { useFetch } from "@hyper-fetch/react";

const Search = ({ query }: { query: string }) => {
  const { data, loading } = useFetch(api.tools.searchDocs.$query.setPayload({ query }));

  if (loading) return <p>Searching...</p>;
  return (
    <ul>
      {data?.results.map((result) => (
        <li key={result.url}>{result.title}</li>
      ))}
    </ul>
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
