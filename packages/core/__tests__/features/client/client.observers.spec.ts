import type { Client } from "client";
import type { LoggerArgs } from "managers";
import { LoggerManager } from "managers";
import type { PluginMethods } from "plugin";
import { Plugin } from "plugin";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

type Hook = keyof PluginMethods<Client>;

const hooks = [
  "onAdapterFetch",
  "onRequestTrigger",
  "onRequestStart",
  "onRequestSuccess",
  "onRequestFinished",
  "onCacheItemChange",
  "onDispatcherItemAdded",
  "onDispatcherQueueCreated",
  "onDispatcherItemDeleted",
  "onDispatcherQueueDrained",
] as const satisfies readonly Hook[];

/**
 * The payloads of the logs and of the plugin hooks are built only when something receives them. Whoever starts to
 * receive them - before a request or while it is in flight - gets every call from that moment on, with the same
 * payload as one who was there from the start.
 */
describe("Client [ Observers ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users" });
    return { client, calls, request };
  };

  /** Plugin recording every hook of a request with the data it was given */
  const createPlugin = () => {
    const received: [Hook, unknown][] = [];
    const plugin = new Plugin({ name: "observer" });
    hooks.forEach((hook) => {
      plugin[hook]((data: unknown) => {
        received.push([hook, data]);
      });
    });
    return { received, plugin };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the debug mode is turned on while the request is in flight", () => {
    it("should log every step which follows with its full payload", async () => {
      const { client, calls, request } = setup();
      const logs: LoggerArgs[] = [];
      client.setLogger(() => new LoggerManager({ logger: (log) => logs.push(log), level: "debug" }));

      const sent = request.send();
      await flushPromises();
      client.setDebug(true);
      await calls[0].succeed({ id: 1 });
      const response = await sent;

      const { requestId, request: sentRequest } = calls[0];
      const { queryKey, abortKey } = request;
      const cached = client.cache.get(request.cacheKey);
      const details = expect.objectContaining({ isCanceled: false, retries: 0, willRetry: false });
      const fullResponse = expect.objectContaining({ data: response.data, success: true });
      const data = expect.objectContaining({ data: cached?.data, success: true, retries: 0 });

      expect(logs).toStrictEqual([
        {
          title: "Response success",
          type: "response",
          level: "info",
          module: "Adapter",
          extra: { request: sentRequest, requestId, response: fullResponse },
        },
        {
          title: "Processing cache response",
          type: "system",
          level: "debug",
          module: "Cache",
          extra: { request: sentRequest, response: expect.objectContaining({ data: { id: 1 }, isCanceled: false }) },
        },
        {
          title: "Saving response to cache storage",
          type: "system",
          level: "debug",
          module: "Cache",
          extra: { request: sentRequest, data },
        },
        {
          title: "Emitting cache response",
          type: "system",
          level: "debug",
          module: "Cache",
          extra: { request: sentRequest, data },
        },
        {
          title: "Dispatcher processing response",
          type: "system",
          level: "debug",
          module: "Dispatcher",
          extra: { requestId, request: sentRequest, response: fullResponse, details },
        },
        {
          title: "Deleting request",
          type: "system",
          level: "debug",
          module: "Dispatcher",
          extra: { queryKey, requestId, abortKey },
        },
        {
          title: "Successful response, removing request from queue.",
          type: "system",
          level: "debug",
          module: "Dispatcher",
          extra: { response: fullResponse, requestDetails: details, request: sentRequest },
        },
      ]);
    });

    it("should log the steps of the next request from its start", async () => {
      const { client, calls, request } = setup();
      const titles: string[] = [];
      client.setLogger(() => new LoggerManager({ logger: (log) => titles.push(log.title), level: "debug" }));

      const first = request.send();
      await flushPromises();
      client.setDebug(true);
      await calls[0].succeed({ id: 1 });
      await first;
      titles.length = 0;

      const second = request.send();
      await flushPromises();
      await calls[1].succeed({ id: 2 });
      await second;

      expect(titles.slice(0, 6)).toStrictEqual([
        "Adding request to queue",
        "Performing request",
        "Running middleware callbacks",
        "Mounted adapter bindings",
        "Request about to be sent",
        "Request start",
      ]);
      expect(titles).toHaveLength(13);
    });
  });

  describe("When a plugin is added while the request is in flight", () => {
    it("should receive the hooks which follow with the payload a plugin added before gets", async () => {
      const { client, calls, request } = setup();
      const before = createPlugin();
      client.addPlugin(before.plugin);

      const sent = request.send();
      await flushPromises();
      const during = createPlugin();
      client.addPlugin(during.plugin);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(during.received.map(([hook]) => hook)).toStrictEqual([
        "onRequestSuccess",
        "onRequestFinished",
        "onCacheItemChange",
        "onDispatcherItemDeleted",
        "onDispatcherQueueDrained",
      ]);
      const tail = before.received.slice(before.received.length - during.received.length);
      during.received.forEach(([hook, data], index) => {
        expect(hook).toBe(tail[index][0]);
        expect(data).toBe(tail[index][1]);
      });
    });

    it("should receive the request, the response and the cache entry when it is the only plugin", async () => {
      const { client, calls, request } = setup();

      const sent = request.send();
      await flushPromises();
      const { received, plugin } = createPlugin();
      client.addPlugin(plugin);
      await calls[0].succeed({ id: 1 });
      const response = await sent;

      const { request: sentRequest, requestId } = calls[0];
      const byHook = Object.fromEntries(received) as Record<string, Record<string, unknown>>;
      expect(byHook.onRequestSuccess).toStrictEqual({
        request: sentRequest,
        response: expect.objectContaining({ data: response.data, success: true }),
      });
      expect(byHook.onRequestFinished).toBe(received[1][1]);
      expect(byHook.onCacheItemChange).toStrictEqual({
        cache: client.cache,
        cacheKey: request.cacheKey,
        prevData: null,
        newData: client.cache.get(request.cacheKey),
      });
      expect(byHook.onDispatcherItemDeleted).toStrictEqual({
        dispatcher: client.fetchDispatcher,
        queue: { queryKey: request.queryKey, requests: [], stopped: false },
        queueItem: expect.objectContaining({ requestId, request: sentRequest }),
      });
    });
  });

  describe("When a plugin is added before the request", () => {
    it("should receive every hook of the request", async () => {
      const { client, calls, request } = setup();
      const { received, plugin } = createPlugin();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(received.map(([hook]) => hook)).toStrictEqual([
        "onDispatcherItemAdded",
        "onDispatcherQueueCreated",
        "onAdapterFetch",
        "onRequestTrigger",
        "onRequestStart",
        "onRequestSuccess",
        "onRequestFinished",
        "onCacheItemChange",
        "onDispatcherItemDeleted",
        "onDispatcherQueueDrained",
      ]);
    });
  });

  describe("When triggerPlugins of a client without plugins is replaced", () => {
    it("should call it for every hook of the request", async () => {
      const { client, calls, request } = setup();
      const spy = vi.fn();
      client.triggerPlugins = spy;

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(spy.mock.calls.map(([hook]) => hook)).toStrictEqual([
        "onDispatcherItemAdded",
        "onDispatcherQueueCreated",
        "onAdapterFetch",
        "onRequestTrigger",
        "onRequestStart",
        "onRequestSuccess",
        "onRequestFinished",
        "onCacheItemChange",
        "onDispatcherItemDeleted",
        "onDispatcherQueueDrained",
      ]);
    });
  });
});
