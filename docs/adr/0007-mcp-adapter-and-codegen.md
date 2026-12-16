# 0007 - `@hyper-fetch/mcp`: MCP servers as typed APIs

- Status: proposed
- Date: 2026-12-16
- Area: new package `@hyper-fetch/mcp`, the `mcp` reader in `packages/cli` (ADR 0005)

API names in this record are working names. The rules behind them are the decision.

## Context

MCP servers expose **tools**: named operations with a JSON Schema for their input and, optionally, for their output.
GitHub, Linear, Sentry, Notion, Stripe and many internal services run one. They are built for agents, but every tool is
also a typed remote call that an app could make: an internal dashboard, a back-office screen, a script, a spec that
tests the server, or an app that wants the same operations its agent uses.

The 2026-07-28 MCP specification made this a close fit for HyperFetch:

- **No session.** The `initialize` handshake and `Mcp-Session-Id` are gone. Every request is an independent JSON-RPC
  POST to one endpoint, carrying the protocol version and client info in `params._meta`. One MCP call is one HyperFetch
  request.
- **Routable headers.** Every request sends `MCP-Protocol-Version` and `Mcp-Method`, and `tools/call`, `resources/read`
  and `prompts/get` also send `Mcp-Name`. A tool can declare arguments that also travel as `Mcp-Param-{Name}` headers
  (`x-mcp-header`).
- **Full JSON Schema.** `inputSchema` and `outputSchema` are JSON Schema 2020-12. `inputSchema` has an object root.
  `structuredContent` can be any JSON value and should match `outputSchema`.
- **Two kinds of failure.** A protocol error is a JSON-RPC `error` (`-32602` for an unknown tool). A tool error is a
  normal result with `isError: true`, meant for a model to correct itself.
- **Plain JSON or SSE.** The server answers each call with `application/json`, or with `text/event-stream` when it sends
  `notifications/progress` before the result. Clients must accept both.
- **Cancel by closing.** On Streamable HTTP, closing the response stream cancels the call.
- **Cache hints.** List results and `resources/read` carry `ttlMs` and `cacheScope` (`public` or `private`).
- **Change stream.** `subscriptions/listen` is a POST whose SSE response carries `notifications/tools/list_changed`,
  `notifications/resources/list_changed` and `notifications/resources/updated` for the URIs asked for.
- **Auth.** OAuth 2.1 with a Bearer token on every request, discovered through `WWW-Authenticate` and Protected Resource
  Metadata (RFC 9728). Tokens are requested with a `resource` indicator (RFC 8707).

There is no static document listing a server's tools. `server/discover` and `tools/list` are calls to the running
server. Types also cannot be inferred from a TypeScript MCP server the way they are from a Hono app, because a server
built with `registerTool` does not carry its tools in its type.

Limits worth stating:

- Many tools have no `outputSchema` and return text content written for a model. Their input is typed, but their output
  is content blocks, not data.
- Tool names and descriptions are tuned for models and change more often than REST APIs do.
- Browsers send a CORS preflight for the MCP headers, and many servers do not allow browser origins. Server-side use
  (Node, Bun, edge functions) works everywhere.

## Decision

Build `@hyper-fetch/mcp`, an adapter that sends MCP calls as HyperFetch requests, and an `mcp` reader in the CLI that
generates an SDK from a server's lists.

### Adapter

```ts
import { createClient, createSdk } from "@hyper-fetch/core";
import { McpAdapter } from "@hyper-fetch/mcp";
import { createSdk as createLinearSdk } from "./api/linear.sdk"; // generated

const client = createClient({ url: "https://mcp.linear.app/mcp" })
  .setAdapter(McpAdapter({ clientInfo: { name: "backoffice", version: "1.0.0" } }))
  .onAuth((request) => request.setHeaders({ Authorization: `Bearer ${getToken()}` }));

const sdk = createLinearSdk(client);

const { data, error } = await sdk.tools.listIssues.$query.send({ payload: { team: "ENG", limit: 20 } });
```

- The endpoint is the MCP method and name: `tools/listIssues`, `resources/<uri template>`. The adapter turns it into the
  JSON-RPC body, `_meta` and the `Mcp-*` headers. Users never write JSON-RPC.
- The payload is the tool's `arguments`. Arguments a tool marks with `x-mcp-header` are also sent as `Mcp-Param-*`
  headers. The generated SDK hands the adapter that mapping, the same way it hands `createSdk` its `pathSegments`.
- Every tool has `$query` and `$mutation`, as oRPC procedures do. `$query` goes through the fetch dispatcher, so it is
  deduplicated and cached. `$mutation` goes through the submit dispatcher. The user picks. `readOnlyHint` and
  `destructiveHint` are untrusted hints by the spec, so they only appear in the generated TSDoc.
- **Response data** is `structuredContent` when the tool has an `outputSchema`, typed from it. Otherwise it is the
  `content` array, typed as MCP content blocks. The whole result, `_meta` included, is in `extra`.
- **Failures go through the response**, as everywhere in HyperFetch. `isError: true` resolves with `success: false` and
  the tool's content as the error. A JSON-RPC error resolves with its `code`, `message` and `data`. HTTP 401 resolves
  with the status and the `WWW-Authenticate` value in `extra`, so the app can start its own OAuth flow.
- **Progress:** the adapter sends the request id as `progressToken`, and `notifications/progress` from an SSE answer
  becomes the request's download progress (`loaded` is `progress`, `total` is `total`). The message is in the event's
  `extra`.
- **Abort** closes the response stream, which is the spec's cancellation on Streamable HTTP. HyperFetch's `abort`,
  `cancelable` and `signal` need nothing new.
- `resultType: "input_required"` (the server asks for more input) resolves as a failure with `inputRequests` and
  `requestState` in the error. Answering it is left for later.
- The adapter speaks only the 2026-07-28 version and later. Servers on older versions answer with a protocol version
  error, which the adapter reports as such.
- **Auth** is the Client's: `onAuth`, headers or a plugin. The adapter does not run OAuth. A helper for the discovery
  steps can come later, once real apps show what they need.

### Resources

- A resource template `github://repos/{owner}/{repo}` becomes `sdk.resources.repo.$read`, with `owner` and `repo` as
  params. A static resource becomes `sdk.resources.<name>.$read` with no params.
- `$read` goes through the fetch dispatcher. Data is the `contents` array: `text`, or `blob` as base64.
- **Prompts are not part of the SDK.** They return messages for a chat with a model, not data an app uses.

### Change stream

`McpSocketAdapter` opens `subscriptions/listen` for `@hyper-fetch/sockets`:

```ts
const socket = createSocketClient({ url: "https://mcp.example.com/mcp", adapter: McpSocketAdapter() });

socket.createListener<{ uri: string }>()({ topic: "resources/updated" }).setPayload({ uris: [repoUri] }).listen(...);
```

- Topics are `tools/list_changed`, `resources/list_changed` and `resources/updated`. A listener's payload sets the
  stream's `notifications` filter and `resourceSubscriptions`.
- The use is invalidation: a `resources/updated` event invalidates the cache of that resource's `$read`, or feeds a
  `@hyper-fetch/db` sync.
- It is built on the reconnection engine (ADR 0001), like the SSE adapter.

### Codegen: the `mcp` reader

```ts
// hyper-fetch.config.ts
export default defineConfig({
  sdks: [
    {
      name: "linear",
      reader: "mcp",
      source: "https://mcp.linear.app/mcp",
      headers: { Authorization: `Bearer ${process.env.LINEAR_TOKEN}` },
      output: "src/api/linear",
    },
  ],
});
```

- The reader calls `tools/list`, `resources/templates/list` and `resources/list`, following `nextCursor`, and builds the
  ADR 0005 API model from them. Each tool is an operation whose body is `inputSchema` and whose response is
  `outputSchema`, or content blocks.
- It writes a **snapshot** of those lists, `linear.mcp.json`, next to the SDK. The snapshot is what the SDK was made
  from. It is committed, so builds without network, `diff`, the Vite plugin's offline mode and review all work the same
  as with an OpenAPI file. `source` can point at a snapshot instead of a server.
- Tool names may hold characters a property cannot, such as `.` and `-`. Keys are camelCase, and the SDK keeps the
  mapping back to the real name, the way `sdkPathSegments` does for paths.
- `diff` compares tools, not descriptions: a removed tool, a new required argument, a changed `outputSchema`, a tool
  that lost its `outputSchema`. Description changes are not reported.
- Mocks come from `outputSchema` like any other response. Collections are not emitted for MCP.

## Consequences

### Positive

- Any MCP server becomes a typed API with HyperFetch's cache, deduplication, retries, abort, progress, mocks and
  devtools, without a hand-written client.
- The stateless protocol maps onto requests one to one, so the adapter is small and needs no session handling.
- The snapshot gives MCP servers the same review and CI story as OpenAPI documents.
- It reuses the ADR 0005 pipeline, so the type printer, mocks, `diff` and the Vite plugin come for free.

### Negative

- A new package, with its own first publish and trusted publishing setup.
- Tools without `outputSchema` give untyped content. That is the server's choice, but users will see it as ours.
- Browser use depends on each server's CORS policy.
- The protocol is young. A new spec version can change headers or result shapes, and the adapter has to follow.

## Rejected alternatives

- **Wrapping the official TypeScript MCP SDK.** It brings its own transport and session handling, which HyperFetch
  already does, and it would not run through dispatchers, mocks or plugins.
- **Types inferred from a TypeScript server**, as with Hono. A server built with `registerTool` does not carry its tools
  in its type.
- **One method per tool chosen from `readOnlyHint`.** The spec calls annotations untrusted, and a wrong hint would put a
  destructive call in the cache and the deduplication path.
- **Supporting versions before 2026-07-28.** They need the `initialize` handshake and session ids. Servers are moving to
  the new version, and supporting both would double the adapter.
- **Prompts in the SDK.** They are input for models, not data for apps.
- **Generating MCP servers from an SDK** (exposing an app's API to agents). Not wanted now.

## Plan

### Phase 0: spike

- Call three public servers with a hand-written request: one with `outputSchema`, one without, one answering with SSE
  progress. Confirm the headers, `_meta` and both answer formats against the spec.
- Check the CORS answers of those servers from a browser.

### Phase 1: adapter

- `McpAdapter`: the JSON-RPC body, `_meta`, the `Mcp-*` headers, JSON and SSE answers, the three failure kinds, progress
  and abort.
- Specs against a local server built with the official TypeScript SDK in the test setup only, and against mocked answers
  for SSE, errors and `input_required`.
- Package setup, first publish and trusted publishing (the `publish-new-package` skill).

### Phase 2: codegen

- The `mcp` reader, the snapshot, tool name mapping, the `x-mcp-header` mapping, resource templates and `diff` rules.
- Needs ADR 0005 phase 1.

### Phase 3: change stream

- `McpSocketAdapter` on the reconnection engine, and a docs recipe that invalidates resource reads.

### Phase 4: docs and examples

- An integration page, a guide for calling an MCP server from a server route, the CORS caveat and the OAuth steps the
  app owns.
- An example in `examples/` against a small local MCP server.
- A public skill in `skills/` for the package.

## Open questions

- Should `resources/read`'s `ttlMs` set the response's `staleTime`? Core reads `staleTime` from the request, not the
  response, so this needs a way for an adapter to pass freshness back.
- Should `add` (ADR 0006) list public MCP servers, with a pinned snapshot instead of a document?
- Answering `input_required`: resend with `inputResponses` and `requestState` through a request setter, or leave it to
  the user?
- stdio servers: a Node-only `@hyper-fetch/mcp/stdio` adapter that starts a local process, or leave stdio to the
  official SDK?
