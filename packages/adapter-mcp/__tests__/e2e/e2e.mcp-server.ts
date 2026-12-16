import type { McpHttpHandler } from "@modelcontextprotocol/server";
import {
  acceptedContent,
  createMcpHandler,
  inputRequired,
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { z } from "zod";

/** Lets a test hold a tool open for as long as it needs, without relying on timers */
export const createGate = () => {
  let markStarted = () => {};
  let release = () => {};
  let markAborted = () => {};

  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const aborted = new Promise<void>((resolve) => {
    markAborted = resolve;
  });

  return { started, released, aborted, markStarted, release, markAborted };
};

export type Gate = ReturnType<typeof createGate>;

export type RecordedRequest = { headers: Record<string, string>; body: unknown };

/**
 * An MCP server on the 2026-07-28 revision, built with the official TypeScript SDK. It serves only that revision,
 * like the servers the adapter is made for.
 */
const buildServer = (getGate: () => Gate) => {
  // `subscribe` lets clients watch resources with `subscriptions/listen`. No prompts, so their list changes are refused.
  const server = new McpServer(
    { name: "hyper-fetch-test", version: "1.0.0" },
    { capabilities: { resources: { subscribe: true, listChanged: true } } },
  );

  server.registerTool(
    "get_weather",
    {
      description: "Weather in a city",
      inputSchema: z.object({ city: z.string(), region: z.string().optional() }),
      outputSchema: z.object({ city: z.string(), temperature: z.number() }),
    },
    async ({ city }) => {
      const output = { city, temperature: 21 };
      return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
    },
  );

  server.registerTool("echo", { inputSchema: z.object({ text: z.string() }) }, async ({ text }) => ({
    content: [{ type: "text", text }],
  }));

  server.registerTool("ping", {}, async () => ({ content: [{ type: "text", text: "pong" }] }));

  server.registerTool("divide", { inputSchema: z.object({ a: z.number(), b: z.number() }) }, async ({ a, b }) => {
    if (b === 0) {
      return { isError: true, content: [{ type: "text", text: "Cannot divide by zero" }] };
    }
    return { content: [{ type: "text", text: String(a / b) }] };
  });

  server.registerTool("count", { inputSchema: z.object({ steps: z.number() }) }, async ({ steps }, ctx) => {
    const progressToken = ctx.mcpReq._meta?.progressToken;
    for (let step = 1; step <= steps; step += 1) {
      // eslint-disable-next-line no-await-in-loop
      await ctx.mcpReq.notify({
        method: "notifications/progress",
        params: { progressToken, progress: step, total: steps, message: `Step ${step}` },
      });
    }
    return { content: [{ type: "text", text: `Counted to ${steps}` }] };
  });

  server.registerTool("held", {}, async (ctx) => {
    const gate = getGate();
    ctx.mcpReq.signal.addEventListener("abort", () => gate.markAborted());
    gate.markStarted();
    await gate.released;
    return { content: [{ type: "text", text: "released" }] };
  });

  const confirmation = z.object({ confirm: z.boolean() });
  server.registerTool("deploy", { inputSchema: z.object({ env: z.string() }) }, async ({ env }, ctx) => {
    const answer = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmation);
    if (answer?.confirm !== true) {
      return inputRequired({
        inputRequests: {
          confirm: inputRequired.elicit({
            message: `Deploy to ${env}?`,
            requestedSchema: { type: "object", properties: { confirm: { type: "boolean" } }, required: ["confirm"] },
          }),
        },
        requestState: `deploy:${env}`,
      });
    }
    return { content: [{ type: "text", text: `Deployed to ${env}` }] };
  });

  server.registerResource(
    "repo",
    new ResourceTemplate("github://repos/{owner}/{repo}", { list: undefined }),
    { mimeType: "application/json" },
    async (uri, { owner, repo }) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ owner, repo }) }],
    }),
  );

  server.registerResource("readme", "file:///README.md", { mimeType: "text/markdown" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: "# Hello" }],
  }));

  server.registerResource("logo", "file:///logo.png", { mimeType: "image/png" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "image/png", blob: "iVBORw0KGgo=" }],
  }));

  return server;
};

/** Serves the MCP handler on a local port and records every request it gets */
export const createE2EMcpServer = (getGate: () => Gate) => {
  const requests: RecordedRequest[] = [];
  // Ids of the `subscriptions/listen` requests whose HTTP response is still open
  const openListens = new Set<string>();
  let handler: McpHttpHandler | undefined;

  const httpServer = createServer(async (req, res) => {
    // Registered first: a client that aborts while the body is read must still end the call on the server
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    const chunks: Uint8Array[] = [];
    // eslint-disable-next-line no-restricted-syntax
    for await (const chunk of req) {
      chunks.push(chunk as Uint8Array);
    }
    const body = Buffer.concat(chunks).toString();
    const headers: Record<string, string> = {};
    Object.entries(req.headers).forEach(([key, value]) => {
      headers[key] = Array.isArray(value) ? value.join(", ") : String(value);
    });
    const parsed = body ? JSON.parse(body) : undefined;
    requests.push({ headers, body: parsed });
    if (parsed?.method === "subscriptions/listen" && !res.destroyed) {
      openListens.add(parsed.id);
      res.on("close", () => openListens.delete(parsed.id));
    }

    const response = await handler!.fetch(
      new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers,
        body: req.method === "POST" ? body : undefined,
        signal: controller.signal,
      }),
    );

    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) {
      res.end();
      return;
    }
    const reader = response.body.getReader();
    // Like a real HTTP server, a client that went away cancels the stream. The abort signal alone can reach the
    // handler before it listens to it, and then a `subscriptions/listen` stream would stay subscribed forever.
    const cancel = () => {
      reader.cancel().catch(() => {});
    };
    if (controller.signal.aborted) {
      cancel();
    } else {
      controller.signal.addEventListener("abort", cancel, { once: true });
    }
    try {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        // eslint-disable-next-line no-await-in-loop
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        res.write(value);
      }
    } catch {
      // The client closed the stream
    }
    res.end();
  });

  const startServer = async () => {
    handler = createMcpHandler(() => buildServer(getGate), { legacy: "reject" });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const { port } = httpServer.address() as AddressInfo;
    return `http://127.0.0.1:${port}/mcp`;
  };

  const stopServer = async () => {
    await handler?.close();
    httpServer.closeAllConnections();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  };

  return { startServer, stopServer, requests, openListens, getHandler: () => handler! };
};
