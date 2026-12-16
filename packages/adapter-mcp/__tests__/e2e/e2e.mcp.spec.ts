/**
 * @vitest-environment node
 */
import type { ExtractParamsType, ParamType } from "@hyper-fetch/core";
import { createClient, createSdk } from "@hyper-fetch/core";

import type { McpContentBlockType, McpErrorType, McpResourceContentsType, McpSchema } from "../../src/adapter";
import { McpAdapter, McpErrorCodes, mcpSdkOptions } from "../../src/adapter";
import type { Gate } from "./e2e.mcp-server";
import { createE2EMcpServer, createGate } from "./e2e.mcp-server";

type TestServer = McpSchema<{
  tools: {
    getWeather: {
      name: "get_weather";
      arguments: { city: string; region?: string };
      output: { city: string; temperature: number };
    };
    echo: { arguments: { text: string } };
    ping: {};
    divide: { arguments: { a: number; b: number } };
    count: { arguments: { steps: number } };
    held: {};
    deploy: { arguments: { env: string } };
    missing: {};
  };
  resources: {
    repo: { uri: "github://repos/:owner/:repo" };
    readme: { uri: "file:///README.md" };
    logo: { uri: "file:///logo.png" };
  };
}>;

const pathSegments = {
  getWeather: "get_weather",
  repo: "github://repos/:owner/:repo",
  readme: "file:///README.md",
  logo: "file:///logo.png",
};

describe("McpAdapter [ E2E ]", () => {
  let gate: Gate = createGate();
  const { startServer, stopServer, requests } = createE2EMcpServer(() => gate);

  let baseUrl = "";
  let client = createClient({ url: "" }).setAdapter(McpAdapter());

  const createApi = () => createSdk<typeof client, TestServer>(client, mcpSdkOptions({ pathSegments }));

  beforeAll(async () => {
    baseUrl = await startServer();
  });

  beforeEach(() => {
    gate = createGate();
    requests.length = 0;
    client = createClient({ url: baseUrl, mode: "client" }).setAdapter(
      McpAdapter({ clientInfo: { name: "hyper-fetch-spec", version: "1.0.0" } }),
    );
  });

  afterEach(() => {
    gate.release();
    client.clear();
  });

  afterAll(async () => {
    await stopServer();
  });

  describe("when calling tools", () => {
    it("should resolve the structured content of a tool with an outputSchema", async () => {
      const response = await createApi().tools.getWeather.$query.send({ payload: { city: "Warsaw" } });

      expect(response.data).toStrictEqual({ city: "Warsaw", temperature: 21 });
      expect(response.error).toBeNull();
      expect(response.status).toBe(200);
      expect(response.success).toBeTrue();
      expect(response.extra?.result).toMatchObject({
        resultType: "complete",
        structuredContent: { city: "Warsaw", temperature: 21 },
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "hyper-fetch-test", version: "1.0.0" } },
      });
    });

    it("should send the MCP headers and the _meta of the 2026-07-28 revision", async () => {
      await createApi().tools.getWeather.$query.send({ payload: { city: "Warsaw" } });

      expect(requests).toHaveLength(1);
      const [{ headers, body }] = requests;
      expect(headers).toMatchObject({
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "get_weather",
      });
      expect(body).toStrictEqual({
        jsonrpc: "2.0",
        id: expect.any(String),
        method: "tools/call",
        params: {
          name: "get_weather",
          arguments: { city: "Warsaw" },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": { name: "hyper-fetch-spec", version: "1.0.0" },
            progressToken: (body as { id: string }).id,
          },
        },
      });
    });

    it("should resolve the content blocks of a tool without an outputSchema", async () => {
      const { data, error } = await createApi().tools.echo.$mutation.send({ payload: { text: "Hello" } });

      expect(data).toStrictEqual([{ type: "text", text: "Hello" }]);
      expect(error).toBeNull();
    });

    it("should call a tool without arguments", async () => {
      const { data } = await createApi().tools.ping.$query.send();

      expect(data).toStrictEqual([{ type: "text", text: "pong" }]);
      expect((requests[0].body as { params: Record<string, unknown> }).params).not.toHaveProperty("arguments");
    });

    it("should send arguments marked with x-mcp-header as Mcp-Param headers", async () => {
      await createApi()
        .tools.getWeather.$query.setOptions({ argumentHeaders: { region: "Region", city: "City" } })
        .send({ payload: { city: "Kraków", region: "EU" } });

      expect(requests[0].headers).toMatchObject({
        "mcp-param-region": "EU",
        "mcp-param-city": "=?base64?S3Jha8Ozdw==?=",
      });
    });

    it("should cache and deduplicate queries by their arguments", async () => {
      const api = createApi();

      const [first, second, other] = await Promise.all([
        api.tools.echo.$query.send({ payload: { text: "a" } }),
        api.tools.echo.$query.send({ payload: { text: "a" } }),
        api.tools.echo.$query.send({ payload: { text: "b" } }),
      ]);

      expect(first.data).toStrictEqual([{ type: "text", text: "a" }]);
      expect(second.data).toStrictEqual([{ type: "text", text: "a" }]);
      expect(other.data).toStrictEqual([{ type: "text", text: "b" }]);
      expect(requests).toHaveLength(2);
      expect(client.cache.get(api.tools.echo.$query.setPayload({ text: "a" }).cacheKey)?.data).toStrictEqual([
        { type: "text", text: "a" },
      ]);
    });
  });

  describe("when a call fails", () => {
    it("should resolve a tool error with its content", async () => {
      const { data, error, success, status } = await createApi().tools.divide.$query.send({
        payload: { a: 1, b: 0 },
      });

      expect(data).toBeNull();
      expect(success).toBeFalse();
      expect(status).toBe(200);
      expect(error).toStrictEqual({
        kind: "tool",
        content: [{ type: "text", text: "Cannot divide by zero" }],
        structuredContent: undefined,
      });
    });

    it("should resolve a protocol error for an unknown tool", async () => {
      const { error, success } = await createApi().tools.missing.$query.send();

      expect(success).toBeFalse();
      expect(error).toMatchObject({ kind: "protocol", code: McpErrorCodes.InvalidParams });
    });

    it("should resolve a request for input with its input requests and state", async () => {
      client = createClient({ url: baseUrl }).setAdapter(McpAdapter({ capabilities: { elicitation: { form: {} } } }));

      const { error, success, extra } = await createApi().tools.deploy.$mutation.send({ payload: { env: "prod" } });

      expect(success).toBeFalse();
      expect(error).toStrictEqual({
        kind: "input_required",
        inputRequests: {
          confirm: {
            method: "elicitation/create",
            params: expect.objectContaining({ mode: "form", message: "Deploy to prod?" }),
          },
        },
        requestState: "deploy:prod",
      });
      expect(extra?.result).toMatchObject({ resultType: "input_required" });
    });

    it("should resolve a protocol error when the server needs a capability the client didn't declare", async () => {
      const { error, status } = await createApi().tools.deploy.$mutation.send({ payload: { env: "prod" } });

      expect(status).toBe(400);
      expect(error).toMatchObject({ kind: "protocol", code: McpErrorCodes.MissingRequiredClientCapability });
    });

    it("should resolve a transport error for an endpoint that is not a tool or a resource", async () => {
      const request = client.createRequest()({ endpoint: "prompts/greeting" });

      const { error, status } = await request.send();

      expect(status).toBe(0);
      expect(error).toStrictEqual({
        kind: "transport",
        message: 'The endpoint "prompts/greeting" is not a tool ("tools/<name>") or a resource ("resources/<uri>")',
        cause: undefined,
      });
      expect(requests).toHaveLength(0);
    });
  });

  describe("when reading resources", () => {
    it("should read a resource template with its params", async () => {
      const { data, error } = await createApi().resources.repo.$read.send({
        params: { owner: "better typed", repo: "hyper-fetch" },
      });

      expect(error).toBeNull();
      expect(data).toStrictEqual([
        {
          uri: "github://repos/better%20typed/hyper-fetch",
          mimeType: "application/json",
          // The SDK server matches the template on the encoded URI
          text: JSON.stringify({ owner: "better%20typed", repo: "hyper-fetch" }),
        },
      ]);
      expect(requests[0].headers).toMatchObject({
        "mcp-method": "resources/read",
        "mcp-name": "github://repos/better%20typed/hyper-fetch",
      });
      expect((requests[0].body as { params: Record<string, unknown> }).params).toMatchObject({
        uri: "github://repos/better%20typed/hyper-fetch",
      });
    });

    it("should read text and blob resources through the fetch dispatcher", async () => {
      const api = createApi();
      const readme = api.resources.readme.$read;

      expect(readme.method).toBe("QUERY");

      const [first, second] = await Promise.all([readme.send(), readme.send()]);
      const { data: logo } = await api.resources.logo.$read.send();

      expect(first.data).toStrictEqual([{ uri: "file:///README.md", mimeType: "text/markdown", text: "# Hello" }]);
      expect(second.data).toStrictEqual(first.data);
      expect(logo).toStrictEqual([{ uri: "file:///logo.png", mimeType: "image/png", blob: "iVBORw0KGgo=" }]);
      expect(requests).toHaveLength(2);
      expect(client.fetchDispatcher.getQueue(readme.queryKey).requests).toHaveLength(0);
    });

    it("should resolve a protocol error for an unknown resource", async () => {
      const request = client.createRequest()({ endpoint: "resources/file:///missing.md" });

      const { error } = await request.send();

      expect(error).toMatchObject({ kind: "protocol", code: McpErrorCodes.InvalidParams });
    });
  });

  describe("when the server streams the answer", () => {
    it("should report notifications/progress as download progress", async () => {
      const onDownloadProgress = vi.fn();

      const { data } = await createApi().tools.count.$mutation.send({
        payload: { steps: 3 },
        onDownloadProgress,
      });

      expect(data).toStrictEqual([{ type: "text", text: "Counted to 3" }]);
      const progress = onDownloadProgress.mock.calls.map(([{ loaded, total }]) => ({ loaded, total }));
      expect(progress).toEqual(
        expect.arrayContaining([
          { loaded: 1, total: 3 },
          { loaded: 2, total: 3 },
          { loaded: 3, total: 3 },
        ]),
      );
    });

    it("should cancel the call on the server when the request is aborted", async () => {
      const request = createApi().tools.held.$mutation;

      const pending = request.send();
      await gate.started;
      request.abort();

      const { error } = await pending;
      await gate.aborted;

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).name).toBe("AbortError");
    });
  });

  describe("when typing the SDK", () => {
    it("should type data and errors from the schema", () => {
      const api = createApi();

      expectTypeOf(api.tools.getWeather.$query.send).returns.resolves.toHaveProperty("data").toEqualTypeOf<{
        city: string;
        temperature: number;
      } | null>();
      expectTypeOf(api.tools.echo.$query.send)
        .returns.resolves.toHaveProperty("data")
        .toEqualTypeOf<McpContentBlockType[] | null>();
      expectTypeOf(api.resources.repo.$read.send)
        .returns.resolves.toHaveProperty("data")
        .toEqualTypeOf<McpResourceContentsType[] | null>();
      expectTypeOf(api.tools.echo.$query.send)
        .returns.resolves.toHaveProperty("error")
        .toExtend<McpErrorType | Error | null>();
      expectTypeOf(api.tools.getWeather.$query.endpoint).toEqualTypeOf<"/tools/get_weather">();
      expectTypeOf<ExtractParamsType<typeof api.resources.repo.$read>>().toEqualTypeOf<{
        owner: ParamType;
        repo: ParamType;
      }>();

      // @ts-expect-error the arguments of the tool are required
      api.tools.getWeather.$query.send();
      // @ts-expect-error the params of the template are required
      api.resources.repo.$read.send();
    });
  });
});
