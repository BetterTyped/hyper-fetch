import type { QueueDataType } from "dispatcher";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/**
 * A queue which drains keeps nothing for its key: the state read from the dispatcher afterwards is the one of a key
 * which was never used, apart from the number of the requests it sent.
 */
describe("Dispatcher [ Drained ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users" });
    const dispatcher = client.fetchDispatcher;
    return { client, calls, request, dispatcher, queryKey: request.queryKey };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the last request of a queue finishes", () => {
    it("should give the queue of a key which was never used", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const unused = dispatcher.getQueue("unused");

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(dispatcher.getQueue(queryKey)).toStrictEqual({ ...unused, queryKey });
      expect(Object.keys(dispatcher.getQueue(queryKey))).toStrictEqual(["queryKey", "requests", "stopped"]);
      expect(dispatcher.getRequest(queryKey, calls[0].requestId)).toBeUndefined();
      expect(dispatcher.getIsActiveQueue(queryKey)).toBeFalse();
      expect(dispatcher.getRunningRequests(queryKey)).toStrictEqual([]);
    });

    it("should not list the drained queue", async () => {
      const { client, calls, request, dispatcher, queryKey } = setup();
      const other = client.createRequest()({ endpoint: "/posts" });

      const sent = request.send();
      const pending = other.send();
      await flushPromises();
      expect(dispatcher.getQueuesKeys()).toStrictEqual([queryKey, other.queryKey]);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(dispatcher.getQueuesKeys()).toStrictEqual([other.queryKey]);
      await calls[1].succeed();
      await pending;
      expect(dispatcher.getQueuesKeys()).toStrictEqual([]);
    });

    it("should keep counting the requests sent from the queue", async () => {
      const { calls, request, dispatcher, queryKey } = setup();

      const first = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await first;
      expect(dispatcher.getQueueRequestCount(queryKey)).toBe(1);

      const second = request.send();
      await flushPromises();
      await calls[1].succeed({ id: 2 });
      await second;
      expect(dispatcher.getQueueRequestCount(queryKey)).toBe(2);
    });

    it("should emit the empty queue as drained and changed", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const drained: QueueDataType[] = [];
      const changed: QueueDataType[] = [];
      dispatcher.events.onDrainedByKey(queryKey, (queue) => drained.push(queue));
      dispatcher.events.onQueueChangeByKey(queryKey, (queue) => changed.push(queue));

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(drained).toStrictEqual([{ queryKey, requests: [], stopped: false }]);
      expect(changed.at(-1)).toBe(drained[0]);
    });

    it("should send the next request of the key", async () => {
      const { calls, request, dispatcher, queryKey } = setup();

      const first = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await first;

      const second = request.send();
      await flushPromises();
      expect(dispatcher.getQueue(queryKey).requests.map((item) => item.requestId)).toStrictEqual([calls[1].requestId]);
      await calls[1].succeed({ id: 2 });

      await expect(second).resolves.toHaveProperty("data", { id: 2 });
    });
  });

  describe("When the drained queue is stopped", () => {
    it("should keep it stopped", async () => {
      const { calls, request, dispatcher, queryKey } = setup();

      const sent = request.send();
      await flushPromises();
      dispatcher.pause(queryKey);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(dispatcher.getQueue(queryKey)).toStrictEqual({ queryKey, requests: [], stopped: true });
      expect(dispatcher.getQueuesKeys()).toStrictEqual([queryKey]);

      const next = request.send();
      await flushPromises();
      expect(calls).toHaveLength(1);
      dispatcher.start(queryKey);
      await flushPromises();
      await calls[1].succeed({ id: 2 });
      await expect(next).resolves.toHaveProperty("data", { id: 2 });
    });
  });

  describe("When the responses of one cache key come back in another order than the requests were sent", () => {
    it("should keep the data of the request sent later", async () => {
      const { client, calls } = setup();
      const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users", deduplicate: false });

      const first = request.send();
      const second = request.send();
      await flushPromises();
      expect(calls).toHaveLength(2);
      await calls[1].succeed({ id: 2 });
      await second;
      await calls[0].succeed({ id: 1 });
      await first;

      expect(client.cache.get(request.cacheKey)?.data).toStrictEqual({ id: 2 });

      const third = request.send();
      await flushPromises();
      await calls[2].succeed({ id: 3 });
      await third;
      expect(client.cache.get(request.cacheKey)?.data).toStrictEqual({ id: 3 });
    });

    it("should keep the data of the request sent later when the queues differ", async () => {
      const { client, calls } = setup();
      const one = client.createRequest<{ response: { id: number } }>()({ endpoint: "/a", cacheKey: "shared" });
      const two = client.createRequest<{ response: { id: number } }>()({ endpoint: "/b", cacheKey: "shared" });

      const first = one.send();
      const second = two.send();
      await flushPromises();
      await calls[1].succeed({ id: 2 });
      await second;
      await calls[0].succeed({ id: 1 });
      await first;

      expect(client.cache.get("shared")?.data).toStrictEqual({ id: 2 });
    });
  });
});
