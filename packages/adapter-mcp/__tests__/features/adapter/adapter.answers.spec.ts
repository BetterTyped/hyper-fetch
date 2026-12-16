/**
 * @vitest-environment node
 */
import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { http, HttpResponse } from "msw";

import { McpAdapter, McpErrorCodes, mcpExtra } from "../../../src/adapter";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

const url = "http://localhost:3000/mcp";

/** A response of the JSON-RPC call with the id the adapter sent */
const respond = (answer: (id: string) => Response, onRequest?: (request: Request) => void) => {
  server.use(
    http.post(url, async ({ request }) => {
      const body = (await request.clone().json()) as { id: string };
      onRequest?.(request);
      return answer(body.id);
    }),
  );
};

const result = (id: string, value: Record<string, unknown>) => ({ jsonrpc: "2.0", id, result: value });

/** A `text/event-stream` answer sent in the given chunks */
const stream = (chunks: string[], { close = true }: { close?: boolean } = {}) => {
  const encoder = new TextEncoder();
  return new HttpResponse(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        if (close) {
          controller.close();
        }
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
};

const event = (message: unknown) => `event: message\ndata: ${JSON.stringify(message)}\n\n`;

describe("McpAdapter [ Answers ]", () => {
  let client = createClient({ url }).setAdapter(McpAdapter());

  const createTool = () =>
    client.createRequest<{ response: unknown; payload: Record<string, unknown> }>()({ endpoint: "tools/run" });

  beforeAll(() => {
    startServer();
  });

  beforeEach(() => {
    client = createClient({ url }).setAdapter(McpAdapter());
  });

  afterEach(() => {
    resetMocks();
    client.clear();
  });

  afterAll(() => {
    stopServer();
  });

  describe("when the answer is an event stream", () => {
    it("should read a result split across chunks, after keep-alive comments and other notifications", async () => {
      const onDownloadProgress = vi.fn();
      respond((id) => {
        const message = JSON.stringify(result(id, { content: [{ type: "text", text: "done" }] }));
        return stream([
          ": keep-alive\n\n",
          `data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { data: "log" } })}\r\n\r`,
          `\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: "other", progress: 9 } })}\n\n`,
          `data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: id, progress: 5 } })}\n\n`,
          `data:${message.slice(0, 20)}`,
          `${message.slice(20)}\n\n`,
        ]);
      });

      const { data, error } = await createTool().send({ payload: {}, onDownloadProgress });

      expect(error).toBeNull();
      expect(data).toStrictEqual([{ type: "text", text: "done" }]);
      const reported = onDownloadProgress.mock.calls.map(([{ loaded }]) => loaded);
      expect(reported).toContain(5);
      expect(reported).not.toContain(9);
    });

    it("should join the data lines of one message", async () => {
      respond((id) => {
        const message = JSON.stringify(result(id, { structuredContent: { ok: true }, content: [] }), null, 1);
        return stream([
          `${message
            .split("\n")
            .map((line) => `data: ${line}`)
            .join("\n")}\n\n`,
        ]);
      });

      const { data } = await createTool().send({ payload: {} });

      expect(data).toStrictEqual({ ok: true });
    });

    it("should stop reading once the result came, even when the stream stays open", async () => {
      respond((id) => stream([event(result(id, { content: [] }))], { close: false }));

      const { data } = await createTool().send({ payload: {} });

      expect(data).toStrictEqual([]);
    });

    it("should resolve the result when closing the open stream fails", async () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(event(result("1", { content: [] }))));
        },
        cancel() {
          throw new Error("Cannot close");
        },
      });
      const spy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/event-stream" } }));

      const { data, error } = await createTool().send({ payload: {} });

      expect(error).toBeNull();
      expect(data).toStrictEqual([]);
      spy.mockRestore();
    });

    it("should resolve a transport error when the stream ends before the result", async () => {
      respond((id) =>
        stream([
          event({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: id, progress: 1 } }),
        ]),
      );

      const { error, status } = await createTool().send({ payload: {} });

      expect(status).toBe(200);
      expect(error).toMatchObject({
        kind: "transport",
        message: "The event stream ended before the result of the call",
      });
    });

    it("should resolve a transport error for data that is not JSON", async () => {
      respond(() => stream(["data: {not json\n\n"]));

      const { error } = await createTool().send({ payload: {} });

      expect(error).toMatchObject({ kind: "transport", cause: expect.any(SyntaxError) });
    });
  });

  describe("when the server answers with an error", () => {
    it("should resolve the code, message and data of a JSON-RPC error", async () => {
      respond((id) =>
        HttpResponse.json({
          jsonrpc: "2.0",
          id,
          error: { code: McpErrorCodes.InvalidParams, message: "Bad", data: { field: "a" } },
        }),
      );

      const { error, status, extra } = await createTool().send({ payload: {} });

      expect(status).toBe(200);
      expect(error).toStrictEqual({
        kind: "protocol",
        code: McpErrorCodes.InvalidParams,
        message: "Bad",
        data: { field: "a" },
      });
      expect(extra?.result).toBeNull();
    });

    it("should fill a JSON-RPC error without a code or message", async () => {
      respond((id) => HttpResponse.json({ jsonrpc: "2.0", id, error: {} }));

      const { error } = await createTool().send({ payload: {} });

      expect(error).toStrictEqual({
        kind: "protocol",
        code: McpErrorCodes.InternalError,
        message: "",
        data: undefined,
      });
    });

    it("should pass the unsupported version error of a server on another revision", async () => {
      const data = { supported: ["2027-01-01"], requested: "2026-07-28" };
      respond((id) =>
        HttpResponse.json(
          {
            jsonrpc: "2.0",
            id,
            error: { code: McpErrorCodes.UnsupportedProtocolVersion, message: "Unsupported protocol version", data },
          },
          { status: 400 },
        ),
      );

      const { error, status } = await createTool().send({ payload: {} });

      expect(status).toBe(400);
      expect(error).toStrictEqual({
        kind: "protocol",
        code: McpErrorCodes.UnsupportedProtocolVersion,
        message: "Unsupported protocol version",
        data,
      });
    });

    it.each([
      {
        name: "a legacy error code",
        status: 400,
        body: { jsonrpc: "2.0", id: null, error: { code: -32_000, message: "Mcp-Session-Id header is required" } },
        reason: ": Mcp-Session-Id header is required",
      },
      { name: "a plain text body", status: 404, body: "Not Found", reason: ": Not Found" },
      { name: "an empty body", status: 405, body: "", reason: "" },
    ])("should report a server before 2026-07-28 answering with $name", async ({ status, body, reason }) => {
      respond(() =>
        typeof body === "string" ? new HttpResponse(body, { status }) : HttpResponse.json(body, { status }),
      );

      const { error } = await createTool().send({ payload: {} });

      expect(error).toStrictEqual({
        kind: "protocol",
        code: McpErrorCodes.UnsupportedProtocolVersion,
        message: `The server does not support MCP 2026-07-28${reason}`,
        data: { supported: [], requested: "2026-07-28" },
      });
    });

    it("should keep the WWW-Authenticate header of a 401 in the extra", async () => {
      const challenge = 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource"';
      respond(() => new HttpResponse(null, { status: 401, headers: { "WWW-Authenticate": challenge } }));

      const { error, status, extra } = await createTool().send({ payload: {} });

      expect(status).toBe(401);
      expect(error).toStrictEqual({ kind: "transport", message: "The server answered with HTTP 401", cause: "" });
      expect(extra?.headers["www-authenticate"]).toBe(challenge);
    });

    it("should resolve a transport error for a JSON answer that is not JSON-RPC", async () => {
      respond(() => HttpResponse.json({ hello: "world" }));

      const { error } = await createTool().send({ payload: {} });

      expect(error).toStrictEqual({
        kind: "transport",
        message: "The server answer is not a JSON-RPC response",
        cause: { hello: "world" },
      });
    });

    it("should resolve a transport error for a successful answer that is not JSON", async () => {
      respond(() => new HttpResponse("hello"));

      const { error, status } = await createTool().send({ payload: {} });

      expect(status).toBe(200);
      expect(error).toStrictEqual({
        kind: "transport",
        message: "The server answer is not a JSON-RPC response",
        cause: "hello",
      });
    });

    it("should resolve a transport error for an unknown resultType", async () => {
      respond((id) => HttpResponse.json(result(id, { resultType: "later" })));

      const { error, extra } = await createTool().send({ payload: {} });

      expect(error).toMatchObject({ kind: "transport", message: 'Unknown resultType "later"' });
      expect(extra?.result).toStrictEqual({ resultType: "later" });
    });

    it("should resolve a tool error with its structured content", async () => {
      respond((id) => HttpResponse.json(result(id, { isError: true, structuredContent: { reason: "quota" } })));

      const { error } = await createTool().send({ payload: {} });

      expect(error).toStrictEqual({ kind: "tool", content: [], structuredContent: { reason: "quota" } });
    });

    it("should resolve a transport error when the network fails", async () => {
      respond(() => HttpResponse.error());

      const { error, status, extra } = await createTool().send({ payload: {} });

      expect(status).toBe(0);
      expect(extra).toStrictEqual(mcpExtra);
      expect(error).toMatchObject({ kind: "transport", message: "Failed to fetch", cause: expect.any(TypeError) });
    });

    it("should resolve a transport error with the text of a thrown value that is not an error", async () => {
      const spy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce("offline");

      const { error } = await createTool().send({ payload: {} });

      expect(error).toStrictEqual({ kind: "transport", message: "offline", cause: "offline" });
      spy.mockRestore();
    });
  });

  describe("when sending", () => {
    it("should append the query params to the client url", async () => {
      let requestUrl = "";
      respond(
        (id) => HttpResponse.json(result(id, { content: [] })),
        (request) => {
          requestUrl = request.url;
        },
      );

      await createTool().send({ payload: {}, queryParams: { apiKey: "secret" } });

      expect(requestUrl).toBe(`${url}?apiKey=secret`);
    });

    it("should not let the request headers change the MCP headers", async () => {
      let headers: Headers | undefined;
      respond(
        (id) => HttpResponse.json(result(id, { content: [] })),
        (request) => {
          headers = request.headers;
        },
      );

      await createTool()
        .setHeaders({ Authorization: "Bearer token", "mcp-method": "tools/list", "Mcp-Name": "other" })
        .send({ payload: {} });

      expect(headers?.get("authorization")).toBe("Bearer token");
      expect(headers?.get("mcp-method")).toBe("tools/call");
      expect(headers?.get("mcp-name")).toBe("run");
    });

    it("should abort a call that takes longer than the timeout", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      server.use(http.post(url, () => new Promise<Response>(() => {})));

      const pending = createTool().setOptions({ timeout: 100 }).send({ payload: {} });
      await vi.advanceTimersByTimeAsync(100);
      const { error } = await pending;
      vi.useRealTimers();

      expect((error as Error).name).toBe("TimeoutError");
    });

    it("should send without a timeout when it is 0", async () => {
      respond((id) => HttpResponse.json(result(id, { content: [] })));
      const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

      const { success } = await createTool().setOptions({ timeout: 0 }).send({ payload: {} });

      expect(success).toBeTrue();
      expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === 0)).toBeFalse();
      setTimeoutSpy.mockRestore();
    });
  });
});
