---
name: hyper-fetch-mcp
description:
  MCP (Model Context Protocol) adapter for HyperFetch (`@hyper-fetch/mcp`). Calls the tools and reads the resources of
  an MCP server over the stateless HTTP transport of revision 2026-07-28, typed through the regular `createSdk` of
  `@hyper-fetch/core`, with HyperFetch caching, deduplication, retries, progress, cancellation and React hooks, and
  listens to MCP notifications (`resources/updated`, `tools/list_changed`, `prompts/list_changed`,
  `resources/list_changed`) with `subscriptions/listen` on a `Socket`. Use when the user installs or configures
  `@hyper-fetch/mcp`, imports `McpAdapter`, `McpSchema`, `mcpSdkOptions`, `McpErrorType`, `McpErrorCodes`,
  `McpSocketAdapter`, `McpTopics`, `McpSubscriptionError`, `McpResourceUpdatedType` or `McpListChangedType`, writes
  `createSdk<typeof client, McpSchema<...>>`, calls `api.tools.x.$query` / `$mutation` or `api.resources.x.$read`, calls
  an MCP server from a browser, a React component or a server route, refetches a resource when the server says it
  changed, or asks about MCP tools, resources, progress, cancellation, `input_required`, `Mcp-Param` headers or
  replacing the MCP SDK client with HyperFetch.
---

# HyperFetch MCP adapter

`McpAdapter()` is a `@hyper-fetch/core` adapter that speaks MCP `2026-07-28` over HTTP without a session: every call is
one `POST` to the MCP endpoint with a JSON-RPC body, the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers,
and `_meta` with the protocol version, the client capabilities and `clientInfo`. It reads answers sent as JSON or as an
event stream. It does not use the MCP SDK.

The endpoint picks the call: `/tools/<name>` sends `tools/call` with the payload as the arguments, and
`/resources/<uri>` sends `resources/read`. Typing is a type helper, not a new client: `McpSchema<...>` goes into the
regular `createSdk` with `mcpSdkOptions(...)`, and every tool becomes `$query` and `$mutation`, every resource `$read`.

Notifications go through a `Socket` of `@hyper-fetch/sockets` with `McpSocketAdapter()` (see Notifications).

Read `hyper-fetch-core` for requests, cache and the SDK, `hyper-fetch-react` for hooks and `hyper-fetch-sockets` for
sockets and listeners.

## Install and set up

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/mcp
```

`@hyper-fetch/sockets` is a peer dependency, used by `McpSocketAdapter`.

```ts
// api/client.ts
import { createClient, createSdk } from "@hyper-fetch/core";
import { McpAdapter, mcpSdkOptions } from "@hyper-fetch/mcp";
import type { McpSchema } from "@hyper-fetch/mcp";

export const client = createClient({ url: "https://mcp.example.com/mcp" }).setAdapter(
  McpAdapter({ clientInfo: { name: "my-app", version: "1.0.0" } }),
);

type Docs = McpSchema<{
  tools: {
    // `name` is the tool name on the server when the key differs
    searchDocs: { name: "search_docs"; arguments: { query: string; locale?: string }; output: { results: string[] } };
    // no `output`: the data is the content blocks of the result
    summarize: { arguments: { url: string } };
  };
  resources: {
    // template URI: each `{slug}` written as `:slug`, which becomes a param
    page: { uri: "docs://pages/:slug" };
  };
}>;

export const api = createSdk<typeof client, Docs>(
  client,
  mcpSdkOptions({ pathSegments: { searchDocs: "search_docs", page: "docs://pages/:slug" } }),
);
```

`url` is the MCP endpoint of the server. `arguments` comes from the tool's `inputSchema`, `output` from its
`outputSchema`. Adapter options: `clientInfo` (`{ name, version, title? }`, left out of `_meta` when not set) and
`capabilities` (default `{}`, the client capabilities sent in `_meta`).

## Golden rules

1. **Always create the SDK with `mcpSdkOptions(...)`.** It keeps keys as written (no kebab-case) and maps `$read` to the
   `QUERY` method, which is cached and deduplicated.
2. **Map every key that differs from the tool name or URI in `pathSegments`**, also when `name` is set in the schema:
   the schema types the endpoint, `pathSegments` builds it at runtime.
3. **Arguments are the `payload`**: `setPayload(args)`, `send({ payload })`, `submit({ payload })`. Template variables
   are params: `$read.setParams({ slug })`.
4. **Pick the leaf by intent.** Every tool has `$query` (method `QUERY`, deduplicated and cached, for `useFetch`) and
   `$mutation` (method `MUTATION`, submit dispatcher, for `useSubmit`). They have different cache keys.
5. **Narrow `error` before reading MCP fields**: it is `McpErrorType` or the client's global `Error`. Check
   `"kind" in error`, then `error.kind`.
6. **Only revision `2026-07-28`.** Servers on older revisions resolve with code `-32022`
   (`McpErrorCodes.UnsupportedProtocolVersion`).
7. **Notifications live on a `Socket`, not on the client**: `new Socket({ url, adapter: McpSocketAdapter() })` with the
   same MCP endpoint.

## Core patterns

### Calling tools and reading resources

```ts
const { data, error, status } = await api.tools.searchDocs.$query.setPayload({ query: "cache" }).send();
data?.results; // string[], the structuredContent

const { data: blocks } = await api.tools.summarize.$mutation.send({ payload: { url: "https://example.com" } });
// [{ type: "text", text: "..." }] - a tool without `output` resolves with its content blocks

const { data: contents } = await api.resources.page.$read.setParams({ slug: "intro" }).send();
// [{ uri: "docs://pages/intro", mimeType: "text/markdown", text: "# Intro" }] - `text` or a base64 `blob`
```

`extra.result` is the whole JSON-RPC result (`_meta`, `ttlMs`, `cacheScope`), `extra.headers` the response headers.

### React hooks

```tsx
import { useFetch, useSubmit } from "@hyper-fetch/react";

import { api, client } from "./api/client";

export const Search = ({ query }: { query: string }) => {
  const { data, loading } = useFetch(api.tools.searchDocs.$query.setPayload({ query }));

  if (loading) return <p>Searching...</p>;
  return (
    <ul>
      {data?.results.map((result) => (
        <li key={result}>{result}</li>
      ))}
    </ul>
  );
};

export const Summarize = ({ url }: { url: string }) => {
  const { submit, submitting, data } = useSubmit(api.tools.summarize.$mutation);

  return (
    <button disabled={submitting} onClick={() => submit({ payload: { url } })}>
      Summarize
    </button>
  );
};
```

### Errors

`send()` and `submit()` resolve. `error.kind` tells the failures apart:

| `kind`           | When                                                                              | Fields                          |
| ---------------- | --------------------------------------------------------------------------------- | ------------------------------- |
| `protocol`       | JSON-RPC error, like `-32602` (`McpErrorCodes.InvalidParams`) for an unknown tool | `code`, `message`, `data`       |
| `tool`           | The tool ran and failed: its result has `isError: true`                           | `content`, `structuredContent`  |
| `input_required` | The server needs more input first (`resultType: "input_required"`)                | `inputRequests`, `requestState` |
| `transport`      | No JSON-RPC answer: network failure, `401`, timeout, an answer that isn't MCP     | `message`, `cause`              |

```ts
import { McpErrorCodes } from "@hyper-fetch/mcp";

const { error, status, extra } = await api.tools.searchDocs.$query.setPayload({ query: "cache" }).send();

if (error && "kind" in error) {
  if (error.kind === "tool") console.log(error.content); // the message is in the content blocks
  if (error.kind === "protocol" && error.code === McpErrorCodes.InvalidParams) console.log(error.message);
  if (error.kind === "transport" && status === 401) console.log(extra?.headers["www-authenticate"]);
}
```

A `tool` error has no `message`: read the `text` of its content blocks. Answering an `input_required` result with
`inputResponses` is not supported yet: it resolves as an error. Stop retrying on known errors:

```ts
const search = api.tools.searchDocs.$query
  .setRetry(3)
  .setRetryOnError(({ error }) => !(error && "kind" in error && error.kind === "protocol"));
```

### Progress and cancellation

`notifications/progress` sent for the call arrive as download progress (`loaded` is the progress, `total` the total when
the server sends one). `request.abort()` and the `timeout` close the stream, which cancels the call on the server.

```ts
const { data } = await api.tools.summarize.$mutation.send({
  payload: { url: "https://example.com/docs/cache" },
  onDownloadProgress: ({ loaded, total }) => console.log(`${loaded} of ${total}`),
});

api.tools.summarize.$mutation.abort(); // stops every running call of the tool, whatever its arguments
```

### Request options

Request `options` are `fetch` `RequestInit` fields (except `method`, `headers`, `body`, `signal`) plus:

- `timeout`: default `60000` ms (as the official SDK), `0` turns it off.
- `argumentHeaders`: arguments also sent as `Mcp-Param-{Name}` headers, for tools that mark them with `x-mcp-header`.
  Values that aren't plain ASCII are base64 encoded.

```ts
await api.tools.searchDocs.$query
  .setOptions({ argumentHeaders: { locale: "Locale" } })
  .send({ payload: { query: "cache", locale: "en" } }); // sends "Mcp-Param-Locale: en"
```

### Requests without the SDK

```ts
import type { McpErrorType } from "@hyper-fetch/mcp";

const searchDocs = client.createRequest<{
  response: { results: string[] };
  payload: { query: string };
  error: McpErrorType;
}>()({ endpoint: "/tools/search_docs", method: "QUERY" });

const readme = client.createRequest()({ endpoint: "/resources/file:///README.md" });
```

`QUERY` is the default method; `MUTATION` is the other one. An endpoint that is neither `tools/<name>` nor
`resources/<uri>` resolves with a `transport` error.

### Authorization and server routes

A server that needs a user answers `401` with `WWW-Authenticate`: it resolves as a `transport` error with status `401`,
and the header is in `extra.headers` when the server exposes it. The OAuth flow is not part of the adapter; send the
token you got:

```ts
client.onAuth((request) => request.setHeaders({ ...request.headers, Authorization: `Bearer ${getToken()}` }));
```

The spec doesn't define CORS, and many servers don't allow browser origins or `Mcp-Param-*` headers. Call those, and
servers that need a secret, from a server route with a client in `mode: "server"`, where only requests with a scope
(`setScope("public")`) are cached.

## Notifications

`McpSocketAdapter()` listens with `subscriptions/listen`. Topics are in `McpTopics`:

| Topic                    | `McpTopics` key        | Payload   |
| ------------------------ | ---------------------- | --------- |
| `tools/list_changed`     | `toolsListChanged`     | -         |
| `prompts/list_changed`   | `promptsListChanged`   | -         |
| `resources/list_changed` | `resourcesListChanged` | -         |
| `resources/updated`      | `resourceUpdated`      | `{ uri }` |

```ts
import { Socket } from "@hyper-fetch/sockets";
import { McpSocketAdapter, McpTopics } from "@hyper-fetch/mcp";
import type { McpListChangedType, McpResourceUpdatedPayloadType, McpResourceUpdatedType } from "@hyper-fetch/mcp";

export const socket = new Socket({
  url: "https://mcp.example.com/mcp",
  adapter: McpSocketAdapter({ clientInfo: { name: "my-app", version: "1.0.0" } }),
});

export const onResourceUpdated = socket.createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({
  topic: McpTopics.resourceUpdated,
});
export const onToolsChanged = socket.createListener<McpListChangedType>()({ topic: McpTopics.toolsListChanged });

// Refetch a resource when the server says it changed
const read = api.resources.page.$read.setParams({ slug: "intro" });
onResourceUpdated.setPayload({ uri: "docs://pages/intro" }).listen(({ data, extra }) => {
  data.uri; // "docs://pages/intro"
  extra.subscriptionId; // the id of the listen request
  client.cache.invalidate(read); // mounted useFetch(read) refetches
});
```

In React:
`const { onEvent } = useListener(onResourceUpdated.setPayload({ uri })); onEvent(() => client.cache.invalidate(read));`.

- A `resources/updated` listener needs `{ uri }` as its payload and gets only that URI's updates. A listener without it,
  or with an unknown topic, ends at once with `McpSubscriptionError`.
- All listeners of a socket share one listen request whose filter covers their topics and URIs. When listeners change, a
  new request replaces the old one after the server acknowledges it: nothing is missed, but a notification sent at that
  moment can arrive twice.
- `onStart` runs when the server acknowledges. Topics the acknowledgement leaves out (prompts on a server without
  prompts) end their listeners with `McpSubscriptionError`.
- No listeners, no request. A lost stream (network, `408`/`429`/`5xx`, a stream that ends, no acknowledgement within the
  socket's `connectionTimeout`) reconnects with backoff (`reconnect`, `reconnectTime`, `maxReconnectTime`). There is no
  resumption: refetch what you show on `socket.onReconnect` if you can't miss a notification.
- A refused request (a JSON-RPC error, `401`, `403`) ends the listeners it covered with `McpSubscriptionError` (`topic`,
  `uri`, `code` = the JSON-RPC code or the HTTP status, `data`) and is not retried. Call `listen()` again.
- `emit()` throws: the adapter only receives.
- Socket `adapterOptions`: `autoConnect` (default `true`), `headers` (e.g. `Authorization`), `fetch`, `fetchOptions`.

## Type safety

`McpSchema<{ tools, resources }>` → `createSdk<typeof client, McpSchema<...>>(client, mcpSdkOptions(...))` →
`api.tools.searchDocs.$query` (a core `Request`) → `send()`, `useFetch`, `useSubmit`.

| Request slot | Tool (`$query` / `$mutation`)                         | Resource (`$read`)          |
| ------------ | ----------------------------------------------------- | --------------------------- |
| `response`   | `output`, or `McpContentBlockType[]` without `output` | `McpResourceContentsType[]` |
| `payload`    | `arguments`, `undefined` without them                 | `undefined`                 |
| params       | -                                                     | each `:name` of the URI     |
| local error  | `McpErrorType`                                        | `McpErrorType`              |
| endpoint     | `` `/tools/${name ?? key}` ``                         | `` `/resources/${uri}` ``   |

The types are written by hand from the server's `inputSchema` and `outputSchema`; nothing checks them against the server
at runtime. Prompts, completions and the list methods (`tools/list`, `resources/list`) are not part of the shape.

## Cache, dedupe and cancel

- Cache and query keys hold the method, the endpoint, the arguments and the query params, so other arguments are another
  entry. `$query` and `$read` are deduplicated by default; `$mutation` is not.
- The abort key ignores the arguments: `abort()` stops every running call of the tool.
- A result may carry `ttlMs` and `cacheScope`; the adapter does not apply them. Read them in `extra.result` and set
  `setStaleTime(...)` yourself.

## Pitfalls

| Symptom                                                        | Cause                                                | Fix                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- |
| `-32602` for `searchDocs`                                      | Key sent as the name, `pathSegments` missing         | `mcpSdkOptions({ pathSegments: { searchDocs: "search_docs" } })` |
| Error code `-32022` with an empty `supported` list             | The server speaks an older revision, with sessions   | Use a server on `2026-07-28`                                     |
| `Property 'message' does not exist on type 'McpToolErrorType'` | Tool errors carry content, not a message             | Narrow on `error.kind`, read `error.content`                     |
| Browser call fails before reaching the server                  | CORS: the server doesn't allow the origin or headers | Call it from a server route; drop `argumentHeaders`              |
| `resources/updated` listener ends right away                   | No `{ uri }` payload, or the server can't subscribe  | `setPayload({ uri })`; the server needs `resources.subscribe`    |
| Notifications missed after a reconnect                         | The spec has no resumption                           | Refetch on `socket.onReconnect`                                  |

## Testing

`request.setMock(() => ({ data, status: 200 }))` skips the network for any adapter. For wire-level tests run a real
server built with `@modelcontextprotocol/server` (`createMcpHandler`) on port `0`. See the
[testing guide](https://hyperfetch.bettertyped.com/docs/guides/testing).

## Links

- Docs: https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/overview
- Notifications: https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/notifications
- Server routes: https://hyperfetch.bettertyped.com/docs/integrations/adapter-mcp/server-route
- Example: https://hyperfetch.bettertyped.com/examples/integrations/mcp
- Related skills: `hyper-fetch-core`, `hyper-fetch-react`, `hyper-fetch-sockets`.
