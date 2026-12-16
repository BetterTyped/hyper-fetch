import { McpSocketAdapter, McpSubscriptionError, McpTopics } from "../../../src";
import type { ControlledStreamCall } from "../../utils/controlled-fetch";
import { createControlledFetch, flushPromises } from "../../utils/controlled-fetch";
import { createMcpSocket, socketUrl } from "../../utils/mcp-socket";

const readme = "file:///README.md";
const logo = "file:///logo.png";

describe("McpSocketAdapter [ Listen ]", () => {
  let server = createControlledFetch();
  let setup = createMcpSocket();

  const recreate = async (options: Parameters<typeof createMcpSocket>[0]) => {
    await setup.socket.disconnect();
    setup = createMcpSocket(options);
    await flushPromises();
  };

  const advance = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await flushPromises();
  };

  /** Opens the event stream of the last request and acknowledges it */
  const acknowledge = async (call: ControlledStreamCall = server.last()) => {
    call.open();
    call.ack();
    await flushPromises();
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    server = createControlledFetch();
    setup = createMcpSocket({ reconnectTime: 100, connectionTimeout: 1000 });
    await flushPromises();
  });

  afterEach(async () => {
    await setup.socket.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("when there are no listeners", () => {
    it("should be connected without a request", async () => {
      expect(setup.socket.adapter.connected).toBeTrue();
      expect(server.calls).toHaveLength(0);
    });
  });

  describe("when listening", () => {
    it("should send one subscriptions/listen request with the filter of the listener", async () => {
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      const call = server.last();
      expect(call.url).toBe(socketUrl);
      expect(call.init.method).toBe("POST");
      expect(call.headers).toMatchObject({
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "subscriptions/listen",
      });
      expect(call.headers).not.toHaveProperty("mcp-name");
      expect(call.body).toStrictEqual({
        jsonrpc: "2.0",
        id: expect.any(String),
        method: "subscriptions/listen",
        params: {
          notifications: { resourceSubscriptions: [readme] },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      });
    });

    it("should send the clientInfo, capabilities, headers and query params", async () => {
      await recreate({
        adapter: McpSocketAdapter({
          clientInfo: { name: "app", version: "1.0.0" },
          capabilities: { elicitation: { form: {} } },
        }),
        adapterOptions: {
          headers: { Authorization: "Bearer token", "Mcp-Method": "tools/call" },
          fetchOptions: { credentials: "include" },
        },
      });
      setup.socket.setQueryParams({ team: "core" });
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();

      const call = server.last();
      expect(call.url).toBe(`${socketUrl}?team=core`);
      expect(call.init.credentials).toBe("include");
      expect(call.headers).toMatchObject({ authorization: "Bearer token", "mcp-method": "subscriptions/listen" });
      expect(call.body.params._meta).toStrictEqual({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
        "io.modelcontextprotocol/clientInfo": { name: "app", version: "1.0.0" },
      });
    });

    it("should share one request between listeners that start together", async () => {
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo } });
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      setup.toolsListChanged.listen(vi.fn());
      setup.promptsListChanged.listen(vi.fn());
      setup.resourcesListChanged.listen(vi.fn());
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      expect(server.last().body.params.notifications).toStrictEqual({
        toolsListChanged: true,
        promptsListChanged: true,
        resourcesListChanged: true,
        resourceSubscriptions: [readme, logo],
      });
    });

    it("should start the listeners when the server acknowledges the request", async () => {
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();
      expect(onStart).not.toHaveBeenCalled();

      await acknowledge();

      expect(onStart).toHaveBeenCalledOnce();
      expect(setup.errors).toStrictEqual([]);
    });

    it("should start a listener that joins a running subscription at once", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();

      expect(onStart).toHaveBeenCalledOnce();
      expect(server.calls).toHaveLength(1);
    });

    it("should keep the waiting request for a listener of the same subscription", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      await acknowledge();
      expect(onStart).toHaveBeenCalledOnce();
    });

    it("should ignore a second acknowledgement", async () => {
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.ack({});
      await flushPromises();

      expect(onStart).toHaveBeenCalledOnce();
      expect(setup.errors).toStrictEqual([]);
    });
  });

  describe("when the server sends notifications", () => {
    it("should deliver resources/updated only to the listeners of that URI", async () => {
      const onReadme = vi.fn();
      const onLogo = vi.fn();
      setup.resourceUpdated.listen(onReadme, { payload: { uri: readme } });
      setup.resourceUpdated.listen(onLogo, { payload: { uri: logo } });
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.notify("notifications/resources/updated", { uri: readme, title: "README" });
      await flushPromises();

      expect(onLogo).not.toHaveBeenCalled();
      expect(onReadme).toHaveBeenCalledOnce();
      expect(onReadme.mock.calls[0][0]).toMatchObject({
        data: {
          uri: readme,
          title: "README",
          _meta: { "io.modelcontextprotocol/subscriptionId": call.id },
        },
        extra: { subscriptionId: call.id },
      });
    });

    it("should deliver the list changes to their listeners", async () => {
      const onTools = vi.fn();
      const onPrompts = vi.fn();
      const onResources = vi.fn();
      setup.toolsListChanged.listen(onTools);
      setup.promptsListChanged.listen(onPrompts);
      setup.resourcesListChanged.listen(onResources);
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.notify("notifications/tools/list_changed");
      call.notify("notifications/resources/list_changed");
      call.notify("notifications/resources/list_changed");
      await flushPromises();

      expect(onTools).toHaveBeenCalledOnce();
      expect(onPrompts).not.toHaveBeenCalled();
      expect(onResources).toHaveBeenCalledTimes(2);
    });

    it("should accept notifications without a subscription id and without params", async () => {
      const callback = vi.fn();
      setup.toolsListChanged.listen(callback);
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      await flushPromises();

      expect(callback).toHaveBeenCalledOnce();
      expect(callback.mock.calls[0][0].data).toStrictEqual({});
    });

    it("should skip notifications it can't deliver", async () => {
      const callback = vi.fn();
      setup.resourceUpdated.listen(callback, { payload: { uri: readme } });
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      // Another subscription, unknown methods, another URI, no URI, nobody listening to tools
      call.send({
        jsonrpc: "2.0",
        method: "notifications/resources/updated",
        params: { uri: readme, _meta: { "io.modelcontextprotocol/subscriptionId": "other" } },
      });
      call.notify("notifications/message", { level: "info" });
      call.send({ jsonrpc: "2.0", id: "other", result: {} });
      call.send(["not", "a", "message"]);
      call.notify("notifications/resources/updated", { uri: logo });
      call.notify("notifications/resources/updated", { uri: 42 });
      call.notify("notifications/tools/list_changed");
      call.write(": keep-alive\n\n");
      await flushPromises();

      expect(callback).not.toHaveBeenCalled();
      expect(setup.errors).toStrictEqual([]);
      expect(call.aborted).toBeFalse();
    });

    it("should report data that is not JSON and keep the stream", async () => {
      const callback = vi.fn();
      setup.toolsListChanged.listen(callback);
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.write("data: {oops\n\n");
      call.notify("notifications/tools/list_changed");
      await flushPromises();

      expect(setup.errors.map(({ message }) => message)).toStrictEqual([
        "The server sent a notification that is not JSON: {oops",
      ]);
      expect(callback).toHaveBeenCalledOnce();
    });

    it("should report an error thrown by a listener and keep delivering", async () => {
      const callback = vi.fn().mockImplementationOnce(() => {
        throw new Error("Listener failed");
      });
      setup.toolsListChanged.listen(callback);
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.notify("notifications/tools/list_changed");
      call.notify("notifications/tools/list_changed");
      await flushPromises();

      expect(callback).toHaveBeenCalledTimes(2);
      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["Listener failed"]);
    });

    it("should report a non-Error thrown by a listener as an Error", async () => {
      setup.toolsListChanged.listen(() => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw "failed";
      });
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.notify("notifications/tools/list_changed");
      await flushPromises();

      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["failed"]);
    });
  });

  describe("when the listeners change", () => {
    it("should replace the request once the server acknowledged the new one", async () => {
      const onReadme = vi.fn();
      setup.resourceUpdated.listen(onReadme, { payload: { uri: readme } });
      await flushPromises();
      const first = server.last();
      await acknowledge(first);

      const onLogo = vi.fn();
      setup.resourceUpdated.listen(onLogo, { payload: { uri: logo } });
      await flushPromises();

      expect(server.calls).toHaveLength(2);
      const second = server.last();
      expect(second.body.params.notifications).toStrictEqual({ resourceSubscriptions: [readme, logo] });
      // The old request keeps delivering until the new one is acknowledged
      expect(first.aborted).toBeFalse();
      first.notify("notifications/resources/updated", { uri: readme });
      await flushPromises();
      expect(onReadme).toHaveBeenCalledOnce();

      await acknowledge(second);
      expect(first.aborted).toBeTrue();

      // Notifications of the replaced request are not delivered twice
      first.notify("notifications/resources/updated", { uri: readme });
      second.notify("notifications/resources/updated", { uri: readme });
      second.notify("notifications/resources/updated", { uri: logo });
      await flushPromises();
      expect(onReadme).toHaveBeenCalledTimes(2);
      expect(onLogo).toHaveBeenCalledOnce();
    });

    it("should replace a request that waits for its acknowledgement", async () => {
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      await flushPromises();
      const first = server.last();

      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo } });
      await flushPromises();

      expect(first.aborted).toBeTrue();
      expect(server.calls).toHaveLength(2);
      await acknowledge();
      expect(setup.socket.adapter.connected).toBeTrue();
      expect(setup.errors).toStrictEqual([]);
    });

    it("should replace the request when a URI is swapped for another", async () => {
      const remove = setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      await flushPromises();
      await acknowledge();

      remove();
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo } });
      await flushPromises();

      expect(server.calls).toHaveLength(2);
      expect(server.last().body.params.notifications).toStrictEqual({ resourceSubscriptions: [logo] });
    });

    it("should start a listener added while the acknowledgement is read with the next request", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();
      server.last().break();
      await flushPromises();
      await advance(100);

      // The reconnected socket reports the connection on the acknowledgement, before it starts the listeners
      const onStart = vi.fn();
      setup.socket.onConnected(() => {
        setup.promptsListChanged.listen(vi.fn(), { onStart });
      });
      await acknowledge();

      expect(onStart).not.toHaveBeenCalled();
      expect(server.calls).toHaveLength(3);
      await acknowledge();
      expect(onStart).toHaveBeenCalledOnce();
    });

    it("should ignore the answer of a request that was replaced meanwhile", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();
      server.last().respond({ status: 401, body: "" });
      setup.promptsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();

      expect(onEnd).not.toHaveBeenCalled();
      expect(server.calls).toHaveLength(2);
    });

    it("should narrow the request when a subscription has no listeners anymore", async () => {
      const removeReadme = setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo } });
      await flushPromises();
      await acknowledge();

      removeReadme();
      await flushPromises();

      expect(server.calls).toHaveLength(2);
      expect(server.last().body.params.notifications).toStrictEqual({ resourceSubscriptions: [logo] });
    });

    it("should keep the request while other listeners of the subscription remain", async () => {
      const remove = setup.toolsListChanged.listen(vi.fn());
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      remove();
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      expect(server.last().aborted).toBeFalse();
    });

    it("should close the request when the last listener leaves", async () => {
      const remove = setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      remove();
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      expect(server.last().aborted).toBeTrue();
      expect(setup.socket.adapter.connected).toBeTrue();
    });

    it("should close a request that waits when the last listener leaves", async () => {
      const remove = setup.toolsListChanged.listen(vi.fn());
      await flushPromises();

      remove();
      await flushPromises();

      expect(server.last().aborted).toBeTrue();
      expect(setup.socket.adapter.connected).toBeTrue();
      expect(setup.errors).toStrictEqual([]);
    });
  });

  describe("when the server doesn't send a topic", () => {
    it("should end the listeners the acknowledgement leaves out", async () => {
      const onToolsEnd = vi.fn();
      const onPromptsEnd = vi.fn();
      const onPromptsStart = vi.fn();
      const onLogoEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd: onToolsEnd });
      setup.promptsListChanged.listen(vi.fn(), { onStart: onPromptsStart, onEnd: onPromptsEnd });
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo }, onEnd: onLogoEnd });
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme } });
      await flushPromises();
      const call = server.last();
      call.open();
      call.ack({ toolsListChanged: true, resourceSubscriptions: [readme], extra: true });
      await flushPromises();

      expect(onToolsEnd).not.toHaveBeenCalled();
      expect(onPromptsStart).not.toHaveBeenCalled();
      expect(onPromptsEnd).toHaveBeenCalledOnce();
      const [{ error }] = onPromptsEnd.mock.calls[0];
      expect(error).toBeInstanceOf(McpSubscriptionError);
      expect(error).toMatchObject({
        message: "The server does not send notifications/prompts/list_changed notifications",
        topic: McpTopics.promptsListChanged,
        uri: undefined,
      });
      expect(onLogoEnd.mock.calls[0][0].error).toMatchObject({
        message: `The server does not send notifications/resources/updated notifications for ${logo}`,
        topic: McpTopics.resourceUpdated,
        uri: logo,
      });
      expect(setup.errors).toHaveLength(2);

      // A narrower request follows, without the topics the server doesn't send
      expect(server.calls).toHaveLength(2);
      expect(server.last().body.params.notifications).toStrictEqual({
        toolsListChanged: true,
        resourceSubscriptions: [readme],
      });
    });

    it("should read an acknowledgement without notifications as honoring nothing", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();
      const call = server.last();
      call.open();
      call.send({ jsonrpc: "2.0", method: "notifications/subscriptions/acknowledged" });
      call.result();
      await flushPromises();

      expect(onEnd).toHaveBeenCalledOnce();
      // The server ends a request it honors nothing of - nothing is left to listen to
      expect(server.calls).toHaveLength(1);
      expect(setup.socket.adapter.connected).toBeTrue();
    });

    it("should skip a subscription whose listeners left while another one ended", async () => {
      const onLogoEnd = vi.fn();
      // The prompts subscription comes first, its listener leaves the logo before the logo subscription ends
      let removeLogo = () => {};
      setup.promptsListChanged.listen(vi.fn(), { onEnd: () => removeLogo() });
      removeLogo = setup.resourceUpdated.listen(vi.fn(), { payload: { uri: logo }, onEnd: onLogoEnd });
      await flushPromises();
      const call = server.last();
      call.open();
      call.ack({});
      await flushPromises();

      expect(onLogoEnd).not.toHaveBeenCalled();
      expect(setup.errors).toHaveLength(1);
    });

    it("should skip URIs of the acknowledgement that are not strings", async () => {
      const onEnd = vi.fn();
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme }, onEnd });
      await flushPromises();
      const call = server.last();
      call.open();
      call.ack({ resourceSubscriptions: [42, readme] });
      await flushPromises();

      expect(onEnd).not.toHaveBeenCalled();
    });
  });

  describe("when a listener is invalid", () => {
    it("should end a listener of an unknown topic", async () => {
      const onEnd = vi.fn();
      setup.socket.createListener()({ topic: "tools/call" }).listen(vi.fn(), { onEnd });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({
        name: "McpSubscriptionError",
        message:
          '"tools/call" is not an MCP notification topic. Use one of: tools/list_changed, prompts/list_changed, ' +
          "resources/list_changed, resources/updated",
        topic: "tools/call",
      });
      expect(server.calls).toHaveLength(0);
    });

    it("should end a resources/updated listener without a URI", async () => {
      const onEnd = vi.fn();
      const listener = setup.socket.createListener<unknown, unknown>()({ topic: McpTopics.resourceUpdated });
      listener.listen(vi.fn(), { payload: { uri: "" }, onEnd });
      listener.listen(vi.fn(), { payload: "uri", onEnd });
      await flushPromises();

      expect(onEnd).toHaveBeenCalledTimes(2);
      expect(onEnd.mock.calls[0][0].error.message).toBe(
        'A "resources/updated" listener needs the URI of the resource as its payload, { uri }',
      );
      expect(server.calls).toHaveLength(0);
    });

    it("should end a callback registered without a listener", async () => {
      const callback = vi.fn();
      setup.socket.adapter.listen(
        setup.socket.createListener()({ topic: "unknown" }) as Parameters<typeof setup.socket.adapter.listen>[0],
        callback,
      );
      await flushPromises();

      expect(setup.socket.adapter.listeners.get("unknown")?.has(callback)).toBeFalsy();
    });
  });

  describe("when the server refuses the request", () => {
    it("should end the listeners with the JSON-RPC error and not retry", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();

      server.last().respond({
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: server.last().id,
          error: { code: -32_603, message: "Subscription limit reached", data: { limit: 1 } },
        }),
      });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({
        message: "Subscription limit reached",
        code: -32_603,
        data: { limit: 1 },
        topic: McpTopics.toolsListChanged,
      });
      await advance(1000);
      expect(server.calls).toHaveLength(1);
      expect(setup.socket.adapter.connected).toBeTrue();
    });

    it("should end the listeners on a JSON-RPC error without a message", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();

      server.last().respond({ body: JSON.stringify({ jsonrpc: "2.0", error: { code: "bad" } }) });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({
        message: "The server refused the subscription",
        code: undefined,
      });
    });

    it("should explain that a server on an older revision doesn't support 2026-07-28", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();

      server.last().respond({
        status: 400,
        body: JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32_000, message: "Bad Request" } }),
      });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({
        message: "The server does not support MCP 2026-07-28: Bad Request",
        code: -32_000,
      });
    });

    it("should end the listeners on an HTTP error without a JSON-RPC body", async () => {
      const onEnd = vi.fn();
      setup.resourceUpdated.listen(vi.fn(), { payload: { uri: readme }, onEnd });
      await flushPromises();

      server.last().respond({ status: 401, body: "Unauthorized", headers: { "content-type": "text/plain" } });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({
        message: "The server answered the subscription with HTTP 401",
        code: 401,
        uri: readme,
      });
      expect(setup.errors).toHaveLength(1);
    });

    it("should end the listeners on an answer that is not JSON-RPC", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();

      server.last().respond({ body: JSON.stringify({ ok: true }) });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error.message).toBe("The server answer is not a JSON-RPC response");
    });

    it("should end the listeners when the stream ends with an error", async () => {
      const onEnd = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onEnd });
      await flushPromises();
      const call = server.last();
      await acknowledge(call);

      call.send({ jsonrpc: "2.0", id: call.id, error: { code: -32_602, message: "Invalid params" } });
      await flushPromises();

      expect(onEnd.mock.calls[0][0].error).toMatchObject({ message: "Invalid params", code: -32_602 });
      expect(call.aborted).toBeTrue();
    });

    it("should start the listeners added meanwhile with a new request", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      const call = server.last();
      await acknowledge(call);
      setup.promptsListChanged.listen(vi.fn());
      await flushPromises();
      const second = server.last();

      second.respond({ status: 403, body: "" });
      await flushPromises();

      // Both subscriptions were in the refused request
      expect(setup.errors).toHaveLength(2);
      expect(server.calls).toHaveLength(2);
    });
  });

  describe("when the connection fails", () => {
    it("should reconnect with a new request after the network fails", async () => {
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();

      server.last().fail(new TypeError("fetch failed"));
      await flushPromises();
      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["fetch failed"]);
      expect(setup.socket.adapter.connected).toBeFalse();

      await advance(100);
      expect(server.calls).toHaveLength(2);
      await acknowledge();
      expect(onStart).toHaveBeenCalledOnce();
      expect(setup.socket.adapter.connected).toBeTrue();
    });

    it("should reconnect after a server error and keep the listeners", async () => {
      const callback = vi.fn();
      setup.toolsListChanged.listen(callback);
      await flushPromises();

      server.last().respond({ status: 503, body: "" });
      await flushPromises();
      expect(setup.errors.map(({ message }) => message)).toStrictEqual([
        "The server answered the subscription with HTTP 503",
      ]);

      await advance(100);
      const call = server.last();
      await acknowledge(call);
      call.notify("notifications/tools/list_changed");
      await flushPromises();
      expect(callback).toHaveBeenCalledOnce();
    });

    it("should start the listeners again after the stream broke", async () => {
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();
      await acknowledge();

      server.last().break();
      await flushPromises();
      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["terminated"]);

      await advance(100);
      await acknowledge();
      expect(onStart).toHaveBeenCalledTimes(2);
    });

    it("should reconnect when the stream ends before its result", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      server.last().close();
      await flushPromises();

      expect(setup.errors.map(({ message }) => message)).toStrictEqual([
        "The subscription stream ended before its result",
      ]);
      await advance(100);
      expect(server.calls).toHaveLength(2);
    });

    it("should reconnect when the server ends the subscriptions", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      server.last().result();
      await flushPromises();

      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["The server ended the subscription stream"]);
      await advance(100);
      expect(server.calls).toHaveLength(2);
    });

    it("should give up on a request the server doesn't acknowledge in time", async () => {
      await recreate({ reconnectTime: 5000, connectionTimeout: 1000 });
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      server.last().open();
      await flushPromises();

      await advance(1000);

      expect(server.last().aborted).toBeTrue();
      expect(setup.errors.map(({ message }) => message)).toContain(
        "The server did not acknowledge the subscription in 1000ms",
      );
    });

    it("should give up on a replacing request the server doesn't acknowledge in time", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();
      setup.promptsListChanged.listen(vi.fn());
      await flushPromises();

      await advance(1000);

      expect(setup.errors.map(({ message }) => message)).toStrictEqual([
        "The server did not acknowledge the subscription in 1000ms",
      ]);
      expect(server.calls[0].aborted).toBeTrue();
      await advance(100);
      expect(server.calls).toHaveLength(3);
      expect(server.last().body.params.notifications).toStrictEqual({
        toolsListChanged: true,
        promptsListChanged: true,
      });
    });
  });

  describe("when the socket disconnects", () => {
    it("should close the requests and start them again on connect", async () => {
      const onStart = vi.fn();
      setup.toolsListChanged.listen(vi.fn(), { onStart });
      await flushPromises();
      await acknowledge();

      await setup.socket.disconnect();
      await flushPromises();
      expect(server.last().aborted).toBeTrue();

      // Listeners added while disconnected wait for the connection
      setup.promptsListChanged.listen(vi.fn());
      await flushPromises();
      expect(server.calls).toHaveLength(1);

      setup.socket.connect();
      await flushPromises();
      expect(server.calls).toHaveLength(2);
      expect(server.last().body.params.notifications).toStrictEqual({
        toolsListChanged: true,
        promptsListChanged: true,
      });
      await acknowledge();
      expect(onStart).toHaveBeenCalledTimes(2);
    });

    it("should not connect without autoConnect", async () => {
      await recreate({ adapterOptions: { autoConnect: false } });
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();

      expect(server.calls).toHaveLength(0);
      expect(setup.socket.adapter.connected).toBeFalse();
    });

    it("should use the fetch of the adapter options", async () => {
      const calls: string[] = [];
      const customFetch = vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response("", { status: 403 });
      });
      await recreate({ adapterOptions: { fetch: customFetch } });
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();

      expect(calls).toStrictEqual([socketUrl]);
      expect(server.calls).toHaveLength(0);
    });

    it("should fail to connect without fetch", async () => {
      await setup.socket.disconnect();
      vi.stubGlobal("fetch", null);
      setup = createMcpSocket();
      await flushPromises();

      expect(setup.socket.adapter.connected).toBeFalse();
      expect(setup.errors.map(({ message }) => message)).toStrictEqual(["fetch is not available in this environment"]);
      vi.unstubAllGlobals();
    });

    it("should close the requests on dispose", async () => {
      setup.toolsListChanged.listen(vi.fn());
      await flushPromises();
      await acknowledge();

      setup.socket.adapter.dispose();
      await flushPromises();

      expect(server.last().aborted).toBeTrue();
    });
  });

  describe("when emitting", () => {
    it("should throw, notifications only come from the server", () => {
      const emitter = setup.socket.createEmitter<{ name: string }>()({ topic: "tools/call" });
      expect(() => emitter.emit({ payload: { name: "search" } })).toThrow(
        "Cannot emit events in the MCP socket adapter",
      );
    });
  });
});
