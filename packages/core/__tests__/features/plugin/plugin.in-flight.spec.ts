import { Plugin } from "plugin";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/**
 * The payloads of the plugin hooks are built only for a client which has a plugin. A plugin added at any moment - also
 * while a request is in flight - gets every hook from that moment on, with what the hooks always received.
 */
describe("Plugin [ In flight ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users" });
    const hooks: [string, string[]][] = [];
    const payloads: Record<string, unknown> = {};
    const record = (hook: string) => (data: object) => {
      hooks.push([hook, Object.keys(data).sort()]);
      payloads[hook] = data;
    };
    const plugin = new Plugin({ name: "observer" })
      .onAdapterFetch(record("onAdapterFetch"))
      .onRequestTrigger(record("onRequestTrigger"))
      .onRequestStart(record("onRequestStart"))
      .onRequestSuccess(record("onRequestSuccess"))
      .onRequestError(record("onRequestError"))
      .onRequestFinished(record("onRequestFinished"))
      .onCacheItemChange(record("onCacheItemChange"));

    return { client, calls, request, plugin, hooks, payloads };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the plugin is added before the request", () => {
    it("should trigger every hook of a successful request in order", async () => {
      const { client, calls, request, plugin, hooks } = setup();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      expect(hooks).toStrictEqual([
        ["onAdapterFetch", ["adapter", "request", "requestId"]],
        ["onRequestTrigger", ["request"]],
        ["onRequestStart", ["request"]],
      ]);

      await calls[0].succeed({ id: 1 });
      await sent;
      expect(hooks.slice(3)).toStrictEqual([
        ["onRequestSuccess", ["request", "response"]],
        ["onRequestFinished", ["request", "response"]],
        ["onCacheItemChange", ["cache", "cacheKey", "newData", "prevData"]],
      ]);
    });

    it("should trigger every hook of a failed request in order", async () => {
      const { client, calls, request, plugin, hooks } = setup();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      await calls[0].fail({ message: "Failed" });
      await sent;

      expect(hooks.map(([hook]) => hook)).toStrictEqual([
        "onAdapterFetch",
        "onRequestTrigger",
        "onRequestStart",
        "onRequestError",
        "onRequestFinished",
      ]);
    });

    it("should give the hooks the request, its id, the adapter, the response and the cache", async () => {
      const { client, calls, request, plugin, payloads } = setup();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      const response = await sent;

      const sentRequest = calls[0].request;
      expect(payloads.onAdapterFetch).toStrictEqual({
        adapter: client.adapter,
        request: sentRequest,
        requestId: calls[0].requestId,
      });
      expect(payloads.onRequestTrigger).toStrictEqual({ request: sentRequest });
      expect(payloads.onRequestStart).toStrictEqual({ request: sentRequest });
      expect(payloads.onRequestSuccess).toStrictEqual({
        request: sentRequest,
        response: expect.objectContaining({ data: { id: 1 }, success: true, status: 200 }),
      });
      expect(payloads.onRequestFinished).toStrictEqual(payloads.onRequestSuccess);
      expect(payloads.onCacheItemChange).toStrictEqual({
        cache: client.cache,
        cacheKey: request.cacheKey,
        prevData: null,
        newData: expect.objectContaining({ data: { id: 1 }, success: true, cacheKey: request.cacheKey }),
      });
      expect(response.data).toStrictEqual({ id: 1 });
    });
  });

  describe("When the plugin is added while the request is in flight", () => {
    it("should trigger the hooks which follow", async () => {
      const { client, calls, request, plugin, hooks } = setup();

      const sent = request.send();
      await flushPromises();
      client.addPlugin(plugin);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(hooks).toStrictEqual([
        ["onRequestSuccess", ["request", "response"]],
        ["onRequestFinished", ["request", "response"]],
        ["onCacheItemChange", ["cache", "cacheKey", "newData", "prevData"]],
      ]);
    });

    it("should trigger the hooks of a failure which follows", async () => {
      const { client, calls, request, plugin, hooks } = setup();

      const sent = request.send();
      await flushPromises();
      client.addPlugin(plugin);
      await calls[0].fail({ message: "Failed" });
      await sent;

      expect(hooks.map(([hook]) => hook)).toStrictEqual(["onRequestError", "onRequestFinished"]);
    });

    it("should trigger every hook of the next request", async () => {
      const { client, calls, request, plugin, hooks } = setup();

      const first = request.send();
      await flushPromises();
      client.addPlugin(plugin);
      await calls[0].succeed({ id: 1 });
      await first;
      hooks.length = 0;

      const second = request.send();
      await flushPromises();
      await calls[1].succeed({ id: 2 });
      await second;

      expect(hooks.map(([hook]) => hook)).toStrictEqual([
        "onAdapterFetch",
        "onRequestTrigger",
        "onRequestStart",
        "onRequestSuccess",
        "onRequestFinished",
        "onCacheItemChange",
      ]);
    });
  });

  describe("When the plugin is removed while the request is in flight", () => {
    it("should not trigger the hooks which follow", async () => {
      const { client, calls, request, plugin, hooks } = setup();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      client.removePlugin(plugin);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(hooks.map(([hook]) => hook)).toStrictEqual(["onAdapterFetch", "onRequestTrigger", "onRequestStart"]);
    });
  });
});
