import type { QueueDataType, ResolvedQueueDataType } from "dispatcher";
import { Dispatcher } from "dispatcher";
import { Plugin } from "plugin";
import { Request } from "request";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/** What a queue held at the moment it was looked at */
const getState = (queue: QueueDataType | ResolvedQueueDataType) => ({
  queryKey: queue.queryKey,
  ids: queue.requests.map((item) => item.requestId),
  stopped: queue.stopped,
});

/**
 * Storage like localStorage: everything is kept as a string, so every read gives a new object with the requests as
 * JSON data. `writes` lists what the dispatcher saved, in order.
 */
const createSerializingStorage = () => {
  const store = new Map<string, string>();
  const writes: ReturnType<typeof getState>[] = [];

  return {
    writes,
    storage: {
      set: (key: string, data: QueueDataType<any>) => {
        writes.push(getState(data));
        store.set(key, JSON.stringify(data));
      },
      get: (key: string) => {
        const value = store.get(key);
        return value ? JSON.parse(value) : undefined;
      },
      keys: () => [...store.keys()],
      entries: () =>
        Array.from(
          store.entries(),
          ([key, value]) => [key, JSON.parse(value)] as [string, QueueDataType<any>],
        ).values(),
      delete: (key: string) => store.delete(key),
      clear: () => store.clear(),
    },
  };
};

/**
 * The dispatcher reads the queues of its own storage as they are kept, without copying them. Nobody outside of it may
 * see that: every queue it hands out stays as it was, and changing the queue from `getQueue` changes nothing.
 */
describe("Dispatcher [ Queue reads ]", () => {
  const setup = (options: { queued?: boolean } = {}) => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users", ...options });
    const dispatcher = client.fetchDispatcher;
    const { queryKey, abortKey } = request;

    return { client, calls, request, dispatcher, queryKey, abortKey };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the queue is handed out", () => {
    it("should not change the stored queue when the queue from getQueue is changed", async () => {
      const { calls, request, dispatcher, queryKey } = setup({ queued: true });
      const first = request.send();
      const second = request.send();
      await flushPromises();

      const queue = dispatcher.getQueue(queryKey);
      queue.requests.pop();
      queue.stopped = true;

      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(2);
      expect(dispatcher.getQueue(queryKey).stopped).toBeFalse();
      expect(dispatcher.getQueue(queryKey)).not.toBe(dispatcher.getQueue(queryKey));

      await calls[0].succeed();
      await flushPromises();
      await calls[1].succeed();
      await Promise.all([first, second]);
      expect(calls).toHaveLength(2);
    });

    it("should not change the queue given to setQueue when the stored queue changes", () => {
      const { request, dispatcher, queryKey } = setup();
      const queue = { queryKey, requests: [dispatcher.createStorageItem(request)], stopped: true };

      expect(dispatcher.setQueue(queryKey, queue)).toBe(queue);
      dispatcher.addQueueItem(queryKey, dispatcher.createStorageItem(request));

      expect(queue.requests).toHaveLength(1);
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(2);
    });

    it("should keep the queue returned by delete as it was after the request was removed", () => {
      const { request, dispatcher, queryKey, abortKey } = setup();
      const items = [dispatcher.createStorageItem(request), dispatcher.createStorageItem(request)];
      dispatcher.setQueue(queryKey, { queryKey, requests: items, stopped: true });

      const queue = dispatcher.delete(queryKey, items[0].requestId, abortKey);
      dispatcher.addQueueItem(queryKey, dispatcher.createStorageItem(request));

      expect(queue && getState(queue)).toStrictEqual({ queryKey, ids: [items[1].requestId], stopped: true });
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(2);
    });

    it("should return nothing from delete for a request which is not in the queue", () => {
      const { dispatcher, queryKey, abortKey } = setup();

      expect(dispatcher.delete(queryKey, "missing", abortKey)).toBeUndefined();
      expect(dispatcher.getQueuesKeys()).toStrictEqual([]);
    });

    it("should keep the queue returned by clearQueue empty", () => {
      const { request, dispatcher, queryKey } = setup();
      dispatcher.setQueue(queryKey, { queryKey, requests: [dispatcher.createStorageItem(request)], stopped: true });

      const queue = dispatcher.clearQueue(queryKey);
      dispatcher.addQueueItem(queryKey, dispatcher.createStorageItem(request));

      expect(getState(queue)).toStrictEqual({ queryKey, ids: [], stopped: true });
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(1);
    });

    it("should keep every queue received by a listener as it was when it was emitted", async () => {
      const { calls, request, dispatcher } = setup({ queued: true });
      const received: { queue: QueueDataType; state: ReturnType<typeof getState> }[] = [];
      dispatcher.events.onQueueChange((queue) => received.push({ queue, state: getState(queue) }));
      dispatcher.events.onDrained((queue) => received.push({ queue, state: getState(queue) }));

      const first = request.send();
      const second = request.send();
      await flushPromises();
      await calls[0].succeed();
      await flushPromises();
      await calls[1].succeed();
      await Promise.all([first, second]);

      const [firstId, secondId] = calls.map((call) => call.requestId);
      expect(received.map(({ state }) => state.ids)).toStrictEqual([
        [firstId],
        [firstId, secondId],
        [secondId],
        [],
        [],
      ]);
      received.forEach(({ queue, state }) => {
        expect(getState(queue)).toStrictEqual(state);
      });
    });

    it("should keep every queue received by a plugin as it was when it was given", async () => {
      const { client, calls, request, dispatcher, queryKey } = setup({ queued: true });
      const received: { hook: string; queue: QueueDataType; state: ReturnType<typeof getState> }[] = [];
      const record = (hook: string) => (data: { queue: QueueDataType }) => {
        received.push({ hook, queue: data.queue, state: getState(data.queue) });
      };
      client.addPlugin(
        new Plugin({ name: "queues" })
          .onDispatcherItemAdded(record("added"))
          .onDispatcherQueueCreated(record("created"))
          .onDispatcherItemDeleted(record("deleted"))
          .onDispatcherQueueDrained(record("drained")),
      );

      const first = request.send();
      const second = request.send();
      await flushPromises();
      await calls[0].succeed();
      await flushPromises();
      await calls[1].succeed();
      await Promise.all([first, second]);

      const [firstId, secondId] = calls.map((call) => call.requestId);
      expect(received.map(({ hook, state }) => [hook, state.ids])).toStrictEqual([
        ["added", [firstId]],
        ["created", [firstId]],
        ["added", [firstId, secondId]],
        ["created", [firstId, secondId]],
        ["deleted", [secondId]],
        ["deleted", []],
        ["drained", []],
      ]);
      received.forEach(({ queue, state }) => {
        expect(getState(queue)).toStrictEqual(state);
      });
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
    });
  });

  describe("When the storage of the dispatcher is written from outside", () => {
    const createSerializedQueue = (request: Request<any, any, any, any, any, any, any, any>): QueueDataType => ({
      queryKey: request.queryKey,
      stopped: false,
      requests: [
        {
          requestId: "serialized",
          request: request.toJSON(),
          retries: 0,
          timestamp: 1,
          stopped: false,
          resolved: false,
        },
      ],
    });

    it("should send a request kept in the storage as JSON", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      dispatcher.storage.set(queryKey, createSerializedQueue(request));

      dispatcher.flushQueue(queryKey);
      await flushPromises();

      expect(calls).toHaveLength(1);
      expect(calls[0].requestId).toBe("serialized");
      expect(calls[0].request).toBeInstanceOf(Request);
      expect(calls[0].request.endpoint).toBe("/users");

      await calls[0].succeed();
      await flushPromises();
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
      expect(dispatcher.getAllRunningRequests()).toHaveLength(0);
    });

    it("should report a queue with a request kept as JSON as active", () => {
      const { request, dispatcher, queryKey } = setup();
      dispatcher.storage.set(queryKey, createSerializedQueue(request));

      expect(dispatcher.getIsActiveQueue(queryKey)).toBeTrue();
      expect(dispatcher.getQueue(queryKey).requests[0].request).toBeInstanceOf(Request);
    });

    it("should add a request behind the one kept as JSON and send both in order", async () => {
      const { calls, request, dispatcher, queryKey } = setup({ queued: true });
      dispatcher.storage.set(queryKey, createSerializedQueue(request));

      const sent = request.send();
      await flushPromises();

      expect(calls.map((call) => call.requestId)).toStrictEqual(["serialized"]);
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(2);
      dispatcher.getQueue(queryKey).requests.forEach((item) => {
        expect(item.request).toBeInstanceOf(Request);
      });

      await calls[0].succeed();
      await flushPromises();
      expect(calls).toHaveLength(2);
      await calls[1].succeed();
      await sent;
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
    });

    it("should remove a request kept as JSON with delete", () => {
      const { request, dispatcher, queryKey, abortKey } = setup();
      dispatcher.storage.set(queryKey, { ...createSerializedQueue(request), stopped: true });

      const queue = dispatcher.delete(queryKey, "serialized", abortKey);

      expect(queue && getState(queue)).toStrictEqual({ queryKey, ids: [], stopped: true });
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
    });
  });

  describe("When the dispatcher has a custom storage", () => {
    const setupStorage = (options: { queued?: boolean } = {}) => {
      const { storage, writes } = createSerializingStorage();
      const { client, calls } = createControlledClient({ fetchDispatcher: () => new Dispatcher({ storage }) });
      const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users", ...options });

      return { client, calls, request, writes, dispatcher: client.fetchDispatcher, queryKey: request.queryKey };
    };

    it("should write the queue after every request added and removed", async () => {
      const { calls, request, writes, queryKey } = setupStorage({ queued: true });

      const first = request.send();
      const second = request.send();
      await flushPromises();
      await calls[0].succeed();
      await flushPromises();
      await calls[1].succeed();
      await Promise.all([first, second]);

      const [firstId, secondId] = calls.map((call) => call.requestId);
      expect(writes).toStrictEqual([
        { queryKey, ids: [firstId], stopped: false },
        { queryKey, ids: [firstId, secondId], stopped: false },
        { queryKey, ids: [secondId], stopped: false },
        { queryKey, ids: [], stopped: false },
      ]);
    });

    it("should send the requests read from the storage as instances", async () => {
      const { calls, request, dispatcher, queryKey } = setupStorage();

      const sent = request.send();
      await flushPromises();

      expect(calls).toHaveLength(1);
      expect(calls[0].request).toBeInstanceOf(Request);
      expect(dispatcher.getQueue(queryKey).requests[0].request).toBeInstanceOf(Request);
      expect(dispatcher.getIsActiveQueue(queryKey)).toBeTrue();

      await calls[0].succeed();
      const response = await sent;
      expect(response.success).toBeTrue();
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
    });

    it("should keep the storage assigned to the dispatcher later in use", async () => {
      const { client, calls } = createControlledClient();
      const { storage, writes } = createSerializingStorage();
      const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users" });
      client.fetchDispatcher.storage = storage;

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(writes.map(({ ids }) => ids)).toStrictEqual([[calls[0].requestId], []]);
    });
  });
});
