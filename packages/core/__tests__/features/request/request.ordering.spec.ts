import { createHttpMockingServer } from "@hyper-fetch/testing";
import { Client } from "client";
import type { PluginMethods } from "plugin";
import { Plugin } from "plugin";
import type { RequestInstance, RequestSendActionsType } from "request";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

const { resetMocks, startServer, stopServer, mockRequest } = createHttpMockingServer();

const pluginHooks = [
  "onAdapterFetch",
  "onRequestTrigger",
  "onRequestStart",
  "onRequestSuccess",
  "onRequestError",
  "onRequestFinished",
  "onCacheItemChange",
  "onDispatcherItemAdded",
  "onDispatcherQueueCreated",
  "onDispatcherItemDeleted",
  "onDispatcherQueueDrained",
] as const satisfies readonly (keyof PluginMethods<Client>)[];

/**
 * Listens for everything a client tells about its requests - the events of the request manager, of the dispatcher and
 * of the cache, and the hooks of a plugin - and writes it down in the order it happens.
 */
const observe = (client: Client<any, any>) => {
  const order: string[] = [];
  const log = (entry: string) => {
    order.push(entry);
  };
  const of = (request: RequestInstance) => request.endpoint;

  const { events } = client.requestManager;
  events.onLoading(({ loading, request }) => log(`event loading ${loading} ${of(request)}`));
  events.onRequestStart(({ request }) => log(`event requestStart ${of(request)}`));
  events.onResponseStart(({ request }) => log(`event responseStart ${of(request)}`));
  events.onResponse(({ response, request }) => log(`event response ${response.success} ${of(request)}`));
  events.onRetry(({ request }) => log(`event retry ${of(request)}`));
  events.onAbort(({ request }) => log(`event abort ${of(request)}`));
  events.onRemove(({ request }) => log(`event remove ${of(request)}`));
  events.onDeduplicated(({ request }) => log(`event deduplicated ${of(request)}`));

  const dispatcher = client.fetchDispatcher;
  dispatcher.events.onQueueChange((queue) => log(`dispatcher queue ${queue.requests.length}`));
  dispatcher.events.onRunningRequestsChange((change) => log(`dispatcher running ${change.runningRequests.length}`));
  dispatcher.events.onDrained(() => log("dispatcher drained"));

  client.cache.events.onData(() => log("cache data"));

  const plugin = new Plugin({ name: "order" });
  pluginHooks.forEach((hook) => {
    plugin[hook]((data: { request?: RequestInstance }) => {
      log(data.request ? `plugin ${hook} ${of(data.request)}` : `plugin ${hook}`);
    });
  });
  client.addPlugin(plugin);

  /** Callbacks for the options of `send()`, each writing its name down */
  const callbacks = (): RequestSendActionsType<RequestInstance> => ({
    onBeforeSent: ({ request }) => log(`option onBeforeSent ${of(request)}`),
    onRequestStart: ({ request }) => log(`option onRequestStart ${of(request)}`),
    onResponseStart: ({ request }) => log(`option onResponseStart ${of(request)}`),
    onResponse: ({ request }) => log(`option onResponse ${of(request)}`),
    onRetry: ({ request }) => log(`option onRetry ${of(request)}`),
    onRemove: ({ request }) => log(`option onRemove ${of(request)}`),
  });

  /** Writes down the moment the promise of a `send()` settles */
  const settled = (name: string, sent: Promise<{ success: boolean }>) =>
    sent.then(
      (response) => log(`${name} resolved ${response.success}`),
      () => log(`${name} rejected`),
    );

  return { order, log, callbacks, settled };
};

const expectOrder = (order: string[], expected: string[]) => {
  expect(order).toStrictEqual(expected);
};

/**
 * The order in which one `send()` tells about itself: every event, plugin hook, callback and the moment its promise
 * settles. The lines starting with `--` are what the test did in between. Whatever changes how a request is sent has
 * to keep these lists as they are.
 */
describe("Request [ Ordering ]", () => {
  describe("When the adapter is answered by the test", () => {
    const setup = (options: Record<string, unknown> = {}) => {
      const { client, calls } = createControlledClient();
      const observed = observe(client);
      const create = (endpoint: string, extra: Record<string, unknown> = {}) =>
        client.createRequest<{ response: unknown }>()({ endpoint, ...options, ...extra });

      return { client, calls, create, ...observed };
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of a successful request %s", async (title, withCallbacks) => {
      const { calls, create, order, log, callbacks, settled } = setup();
      const request = create("/users");

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await flushPromises();
      log("-- the adapter has the request");
      await calls[0].succeed();
      log("-- the adapter was answered");
      await sent;

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "-- the adapter has the request",
              "event responseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the adapter was answered",
              "send resolved true",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "-- the adapter has the request",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "option onResponse /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the adapter was answered",
              "send resolved true",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of a failed request %s", async (title, withCallbacks) => {
      const { calls, create, order, log, callbacks, settled } = setup();
      const request = create("/users");

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await flushPromises();
      log("-- the adapter has the request");
      await calls[0].fail();
      log("-- the adapter was answered");
      await sent;

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "-- the adapter has the request",
              "event responseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the adapter was answered",
              "send resolved false",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "-- the adapter has the request",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "option onResponse /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the adapter was answered",
              "send resolved false",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of an aborted request %s", async (title, withCallbacks) => {
      const { create, order, log, callbacks, settled } = setup();
      const request = create("/users");

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await flushPromises();
      log("-- the adapter has the request");
      request.abort();
      log("-- abort() returned");
      await sent;
      await flushPromises();

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "-- the adapter has the request",
              "event abort /users",
              "-- abort() returned",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved false",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "-- the adapter has the request",
              "event abort /users",
              "-- abort() returned",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "option onResponse /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved false",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of a retried request %s", async (title, withCallbacks) => {
      const { calls, create, order, log, callbacks, settled } = setup({ retry: 1, retryTime: 10 });
      const request = create("/users");

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await flushPromises();
      await calls[0].fail();
      log("-- the first attempt failed");
      await vi.advanceTimersByTimeAsync(10);
      log("-- the retry time passed");
      await calls[1].succeed();
      log("-- the second attempt was answered");
      await sent;

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "event responseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "event loading false /users",
              "cache data",
              "event retry /users",
              "-- the first attempt failed",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "-- the retry time passed",
              "event responseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the second attempt was answered",
              "send resolved true",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "event loading false /users",
              "cache data",
              "event retry /users",
              "option onRetry /users",
              "-- the first attempt failed",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "-- the retry time passed",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "option onResponse /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "-- the second attempt was answered",
              "send resolved true",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });

    it("should keep the order of a request which rejects with throwOnError", async () => {
      const { calls, create, order, log, settled } = setup();
      const request = create("/users");

      const sent = settled("send", request.send({ throwOnError: true }));
      log("-- send() returned");
      await flushPromises();
      await calls[0].fail();
      log("-- the adapter was answered");
      await sent;

      expectOrder(order, [
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /users",
        "plugin onAdapterFetch /users",
        "-- send() returned",
        "plugin onRequestTrigger /users",
        "plugin onRequestStart /users",
        "event requestStart /users",
        "event responseStart /users",
        "plugin onRequestError /users",
        "plugin onRequestFinished /users",
        "dispatcher running 0",
        "event response false /users",
        "event loading false /users",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /users",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "-- the adapter was answered",
        "send rejected",
      ]);
    });

    it("should keep the order of two queued requests", async () => {
      const { calls, create, order, log, settled } = setup({ queued: true, queryKey: "queue" });
      const first = settled("first", create("/first").send());
      const second = settled("second", create("/second").send());
      log("-- both send() returned");
      await flushPromises();
      log("-- the adapter has the first request");
      await calls[0].succeed();
      log("-- the first request was answered");
      await first;
      await flushPromises();
      log("-- the adapter has the second request");
      await calls[1].succeed();
      log("-- the second request was answered");
      await second;

      expectOrder(order, [
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /first",
        "plugin onAdapterFetch /first",
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 2",
        "-- both send() returned",
        "plugin onRequestTrigger /first",
        "plugin onRequestStart /first",
        "event requestStart /first",
        "-- the adapter has the first request",
        "event responseStart /first",
        "plugin onRequestSuccess /first",
        "plugin onRequestFinished /first",
        "dispatcher running 0",
        "event response true /first",
        "event loading false /first",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 1",
        "event remove /first",
        "-- the first request was answered",
        // The caller has its response as soon as it is delivered, before the next request of the queue starts
        "first resolved true",
        "dispatcher running 1",
        "event loading true /second",
        "plugin onAdapterFetch /second",
        "plugin onRequestTrigger /second",
        "plugin onRequestStart /second",
        "event requestStart /second",
        "-- the adapter has the second request",
        "event responseStart /second",
        "plugin onRequestSuccess /second",
        "plugin onRequestFinished /second",
        "dispatcher running 0",
        "event response true /second",
        "event loading false /second",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /second",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "-- the second request was answered",
        "second resolved true",
      ]);
    });

    it("should keep the order of a call which joins a request in flight", async () => {
      const { calls, create, order, log, settled } = setup({ deduplicate: true });
      const request = create("/users");

      const first = settled("first", request.send());
      const second = settled("second", request.send());
      log("-- both send() returned");
      await flushPromises();
      const third = settled("third", request.send());
      log("-- the third send() returned");
      await calls[0].succeed();
      log("-- the adapter was answered");
      await Promise.all([first, second, third]);

      expectOrder(order, [
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /users",
        "plugin onAdapterFetch /users",
        "event deduplicated /users",
        "-- both send() returned",
        "plugin onRequestTrigger /users",
        "plugin onRequestStart /users",
        "event requestStart /users",
        "event deduplicated /users",
        "-- the third send() returned",
        "event responseStart /users",
        "plugin onRequestSuccess /users",
        "plugin onRequestFinished /users",
        "dispatcher running 0",
        "event response true /users",
        "event loading false /users",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /users",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "-- the adapter was answered",
        "first resolved true",
        "second resolved true",
        "third resolved true",
      ]);
    });

    it("should keep the order of two requests answered in the same turn", async () => {
      const { calls, create, order, log, callbacks, settled } = setup();

      const first = settled("first", create("/first").send());
      const second = settled("second", create("/second").send(callbacks()));
      log("-- both send() returned");
      await flushPromises();
      await Promise.all([calls[0].succeed(), calls[1].succeed()]);
      log("-- both were answered");
      await Promise.all([first, second]);

      expectOrder(order, [
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /first",
        "plugin onAdapterFetch /first",
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /second",
        "plugin onAdapterFetch /second",
        "option onBeforeSent /second",
        "-- both send() returned",
        "plugin onRequestTrigger /first",
        "plugin onRequestStart /first",
        "event requestStart /first",
        "plugin onRequestTrigger /second",
        "plugin onRequestStart /second",
        "event requestStart /second",
        "option onRequestStart /second",
        "event responseStart /first",
        "event responseStart /second",
        "option onResponseStart /second",
        "plugin onRequestSuccess /first",
        "plugin onRequestFinished /first",
        "plugin onRequestSuccess /second",
        "plugin onRequestFinished /second",
        "dispatcher running 0",
        "event response true /first",
        "event loading false /first",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /first",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "dispatcher running 0",
        "event response true /second",
        "option onResponse /second",
        "event loading false /second",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /second",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        // Both callers continue before the code which waited for the adapter to finish its own step
        "first resolved true",
        "second resolved true",
        "-- both were answered",
      ]);
    });

    it("should keep the order of the calls answered from the cache", async () => {
      const { calls, create, order, log, settled } = setup({ cache: true });
      const request = create("/users");
      const primed = request.send();
      await flushPromises();
      await calls[0].succeed();
      await primed;
      order.length = 0;

      const cached = settled("cache-first", request.send({ cachePolicy: "cache-first" }));
      log("-- cache-first send() returned");
      await cached;
      await flushPromises();

      const revalidated = settled("revalidate", request.send({ cachePolicy: "revalidate" }));
      log("-- revalidate send() returned");
      await revalidated;
      await flushPromises();
      log("-- the adapter has the background request");
      await calls[1].succeed();
      await flushPromises();

      expectOrder(order, [
        "-- cache-first send() returned",
        "cache-first resolved true",
        "-- revalidate send() returned",
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /users",
        "plugin onAdapterFetch /users",
        "plugin onRequestTrigger /users",
        "plugin onRequestStart /users",
        "event requestStart /users",
        "revalidate resolved true",
        "-- the adapter has the background request",
        "event responseStart /users",
        "plugin onRequestSuccess /users",
        "plugin onRequestFinished /users",
        "dispatcher running 0",
        "event response true /users",
        "event loading false /users",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /users",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
      ]);
    });

    it("should keep the order of a request sent from the continuation of another one", async () => {
      const { calls, create, order, log, settled } = setup();
      const first = create("/first");
      const second = create("/second");

      const chained = first.send().then((response) => {
        log(`first resolved ${response.success}`);
        return settled("second", second.send());
      });
      log("-- send() returned");
      await flushPromises();
      await calls[0].succeed();
      log("-- the first request was answered");
      await flushPromises();
      await calls[1].succeed();
      await chained;

      expectOrder(order, [
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /first",
        "plugin onAdapterFetch /first",
        "-- send() returned",
        "plugin onRequestTrigger /first",
        "plugin onRequestStart /first",
        "event requestStart /first",
        "event responseStart /first",
        "plugin onRequestSuccess /first",
        "plugin onRequestFinished /first",
        "dispatcher running 0",
        "event response true /first",
        "event loading false /first",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /first",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "-- the first request was answered",
        "first resolved true",
        "plugin onDispatcherItemAdded",
        "plugin onDispatcherQueueCreated",
        "dispatcher queue 1",
        "dispatcher running 1",
        "event loading true /second",
        "plugin onAdapterFetch /second",
        "plugin onRequestTrigger /second",
        "plugin onRequestStart /second",
        "event requestStart /second",
        "event responseStart /second",
        "plugin onRequestSuccess /second",
        "plugin onRequestFinished /second",
        "dispatcher running 0",
        "event response true /second",
        "event loading false /second",
        "plugin onCacheItemChange",
        "cache data",
        "plugin onDispatcherItemDeleted",
        "dispatcher queue 0",
        "event remove /second",
        "plugin onDispatcherQueueDrained",
        "dispatcher drained",
        "second resolved true",
      ]);
    });
  });

  describe("When the request goes over HTTP", () => {
    beforeAll(() => {
      startServer();
    });

    beforeEach(() => {
      resetMocks();
    });

    afterAll(() => {
      stopServer();
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of a successful request %s", async (title, withCallbacks) => {
      const client = new Client({ url: "http://ordering.test" });
      const { order, log, callbacks, settled } = observe(client);
      const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users" });
      mockRequest(request, { data: { id: 1 } });

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await sent;

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "event responseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved true",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestSuccess /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response true /users",
              "option onResponse /users",
              "event loading false /users",
              "plugin onCacheItemChange",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved true",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });

    it.each([
      ["without callbacks", false],
      ["with callbacks", true],
    ])("should keep the order of a failed request %s", async (title, withCallbacks) => {
      const client = new Client({ url: "http://ordering.test" });
      const { order, log, callbacks, settled } = observe(client);
      const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users" });
      mockRequest(request, { status: 400 });

      const sent = settled("send", request.send(withCallbacks ? callbacks() : undefined));
      log("-- send() returned");
      await sent;

      expectOrder(
        order,
        (
          {
            "without callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "event responseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved false",
            ],
            "with callbacks": [
              "plugin onDispatcherItemAdded",
              "plugin onDispatcherQueueCreated",
              "dispatcher queue 1",
              "dispatcher running 1",
              "event loading true /users",
              "plugin onAdapterFetch /users",
              "option onBeforeSent /users",
              "-- send() returned",
              "plugin onRequestTrigger /users",
              "plugin onRequestStart /users",
              "event requestStart /users",
              "option onRequestStart /users",
              "event responseStart /users",
              "option onResponseStart /users",
              "plugin onRequestError /users",
              "plugin onRequestFinished /users",
              "dispatcher running 0",
              "event response false /users",
              "option onResponse /users",
              "event loading false /users",
              "cache data",
              "plugin onDispatcherItemDeleted",
              "dispatcher queue 0",
              "event remove /users",
              "plugin onDispatcherQueueDrained",
              "dispatcher drained",
              "send resolved false",
            ],
          } as Record<string, string[]>
        )[title],
      );
    });
  });
});
