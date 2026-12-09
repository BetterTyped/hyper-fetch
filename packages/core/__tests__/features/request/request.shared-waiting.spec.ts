import { getRemoveByIdKey, getResponseByIdKey } from "managers";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

type User = { id: number; name?: string };

/**
 * Calls of `send()` which only wait for the response - no callbacks, hooks, signal or optimistic update - share one
 * pair of listeners while they wait for the same request, instead of adding their own. Every call still gets its own
 * promise, its own response mapper and the same outcomes as a call which listens on its own.
 */
describe("Request [ Shared waiting ]", () => {
  const setup = (options?: Parameters<typeof createControlledClient>[0]) => {
    const { client, calls } = createControlledClient(options);
    const request = client.createRequest<{ response: User }>()({ endpoint: "/users/1", deduplicate: true });
    const { emitter, events } = client.requestManager;

    /** Listeners of the events of one request id: its response and its removal from the queue */
    const getIdListeners = (requestId: string) => ({
      response: emitter.listenerCount(getResponseByIdKey(requestId)),
      remove: emitter.listenerCount(getRemoveByIdKey(requestId)),
    });

    return { client, calls, request, emitter, events, getIdListeners };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("when calls join a request in flight", () => {
    it("should send one request and give every call its response", async () => {
      const { request, calls } = setup();

      const sending = Array.from({ length: 50 }, () => request.send());
      await flushPromises();
      expect(calls).toHaveLength(1);
      await calls[0].succeed({ id: 1 });

      const responses = await Promise.all(sending);
      responses.forEach((response) => {
        expect(response.data).toStrictEqual({ id: 1 });
        expect(response.success).toBeTrue();
      });
    });

    it("should listen for the request once for all the calls which only wait", async () => {
      const { request, calls, getIdListeners } = setup();

      const sending = Array.from({ length: 50 }, () => request.send());
      await flushPromises();

      expect(getIdListeners(calls[0].requestId)).toStrictEqual({ response: 1, remove: 1 });

      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);
    });

    it("should stop listening once every call has its response", async () => {
      const { request, calls, getIdListeners, emitter } = setup();

      const sending = Array.from({ length: 10 }, () => request.send());
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(getIdListeners(calls[0].requestId)).toStrictEqual({ response: 0, remove: 0 });
      expect(emitter.eventNames()).toStrictEqual([]);
    });

    it("should give every call the failed response", async () => {
      const { request, calls } = setup();

      const sending = Array.from({ length: 5 }, () => request.send());
      await flushPromises();
      await calls[0].fail({ message: "Broken" }, 500);

      const responses = await Promise.all(sending);
      responses.forEach((response) => {
        expect(response.success).toBeFalse();
        expect(response.error).toStrictEqual({ message: "Broken" });
        expect(response.status).toBe(500);
      });
    });

    it("should resolve the calls in the order they were made", async () => {
      const { request, calls } = setup();
      const order: number[] = [];

      const sending = Array.from({ length: 5 }, (_, index) => request.send().then(() => order.push(index)));
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(order).toStrictEqual([0, 1, 2, 3, 4]);
    });

    it("should run the response mapper of every call on its own", async () => {
      const { request, calls } = setup();
      const named = (name: string) =>
        request.setResponseMapper((response) => ({ ...response, data: { id: 1, name } }) as typeof response);

      const sending = [named("first").send(), request.send(), named("third").send()];
      await flushPromises();
      expect(calls).toHaveLength(1);
      await calls[0].succeed({ id: 1 });

      const [first, second, third] = await Promise.all(sending);
      expect(first.data).toStrictEqual({ id: 1, name: "first" });
      expect(second.data).toStrictEqual({ id: 1 });
      expect(third.data).toStrictEqual({ id: 1, name: "third" });
    });

    it("should wait for the async response mapper of a call without holding the other calls", async () => {
      const { request, calls } = setup();
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slow = request.setResponseMapper(async (response) => {
        await held;
        return { ...response, data: { id: 2 } } as typeof response;
      });
      const order: string[] = [];

      const slowSending = slow.send().then((response) => {
        order.push("slow");
        return response;
      });
      const fastSending = request.send().then((response) => {
        order.push("fast");
        return response;
      });
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      const fast = await fastSending;
      expect(order).toStrictEqual(["fast"]);

      release();
      const mapped = await slowSending;

      expect(fast.data).toStrictEqual({ id: 1 });
      expect(mapped.data).toStrictEqual({ id: 2 });
    });

    it("should fail only the call whose response mapper throws", async () => {
      const { client, request, calls } = setup();
      vi.spyOn(client.logger, "error").mockImplementation(() => {});
      const broken = request.setResponseMapper((response): typeof response => {
        throw new Error("Mapper failed");
      });

      const sending = [request.send(), broken.send(), request.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });

      const [first, failed, third] = await Promise.all(sending);
      expect(first.data).toStrictEqual({ id: 1 });
      expect(third.data).toStrictEqual({ id: 1 });
      expect(failed.success).toBeFalse();
      expect(failed.error).toStrictEqual(new Error("Mapper failed"));
    });
  });

  describe("when a call has work of its own", () => {
    it("should resolve the calls with and without callbacks in the order they were made", async () => {
      const { request, calls } = setup();
      const order: string[] = [];
      const track = (name: string) => () => order.push(name);

      const sending = [
        request.send().then(track("first")),
        request.send({ onResponse: track("callback of second") }).then(track("second")),
        request.send().then(track("third")),
        request.send().then(track("fourth")),
      ];
      await flushPromises();
      expect(calls).toHaveLength(1);
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(order).toStrictEqual(["callback of second", "first", "second", "third", "fourth"]);
    });

    it("should call the callbacks of a call which joined the calls that only wait", async () => {
      const { request, calls } = setup();
      const onResponse = vi.fn();
      const onRequestStart = vi.fn();

      const sending = [request.send(), request.send({ onResponse, onRequestStart }), request.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(onResponse).toHaveBeenCalledTimes(1);
      expect(onResponse.mock.calls[0][0].response.data).toStrictEqual({ id: 1 });
    });

    it("should run the hooks of the request of a joined call", async () => {
      const { request, calls } = setup();
      const hooked = request.clone();
      const onResponse = vi.fn();
      hooked.$hooks.onResponse(onResponse);

      const sending = [request.send(), hooked.send(), request.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(onResponse).toHaveBeenCalledTimes(1);
    });

    it("should abort only the call whose signal was aborted", async () => {
      const { request, calls } = setup();
      const controller = new AbortController();

      const first = request.send();
      const withSignal = request.send({ signal: controller.signal });
      const third = request.send();
      await flushPromises();
      controller.abort();
      const aborted = await withSignal;
      await calls[0].succeed({ id: 1 });

      const firstResponse = await first;
      const thirdResponse = await third;

      expect(aborted.success).toBeFalse();
      expect(firstResponse.data).toStrictEqual({ id: 1 });
      expect(thirdResponse.data).toStrictEqual({ id: 1 });
    });
  });

  describe("when the request does not end with its first response", () => {
    it("should give every call the response of the last attempt", async () => {
      const { request, calls } = setup();
      const retried = request.setRetry(1).setRetryTime(100);

      const sending = Array.from({ length: 5 }, () => retried.send());
      await flushPromises();
      await calls[0].fail({ message: "First" }, 500);
      await flushPromises();
      await vi.advanceTimersByTimeAsync(100);
      expect(calls).toHaveLength(2);
      await calls[1].succeed({ id: 7 });

      const responses = await Promise.all(sending);
      responses.forEach((response) => expect(response.data).toStrictEqual({ id: 7 }));
    });

    it("should keep listening once while the calls wait for the retry", async () => {
      const { request, calls, getIdListeners } = setup();
      const retried = request.setRetry(1).setRetryTime(100);

      const sending = Array.from({ length: 5 }, () => retried.send());
      await flushPromises();
      await calls[0].fail({ message: "First" }, 500);
      await flushPromises();

      expect(getIdListeners(calls[0].requestId)).toStrictEqual({ response: 1, remove: 1 });

      await vi.advanceTimersByTimeAsync(100);
      await calls[1].fail({ message: "Second" }, 500);
      const responses = await Promise.all(sending);

      responses.forEach((response) => expect(response.error).toStrictEqual({ message: "Second" }));
      expect(getIdListeners(calls[0].requestId)).toStrictEqual({ response: 0, remove: 0 });
    });
  });

  describe("when the request is removed from the queue", () => {
    it("should give every waiting call the response of a deleted request", async () => {
      const { client, request, calls, getIdListeners } = setup();

      const sending = Array.from({ length: 5 }, () => request.send());
      await flushPromises();
      const { requestId } = calls[0];
      client.fetchDispatcher.delete(request.queryKey, requestId, request.abortKey);

      const responses = await Promise.all(sending);
      responses.forEach((response) => {
        expect(response.success).toBeFalse();
        expect(response.data).toBeNull();
        expect(response.error).toBeInstanceOf(Error);
      });
      expect(new Set(responses).size).toBe(5);
      expect(getIdListeners(requestId)).toStrictEqual({ response: 0, remove: 0 });
    });

    it("should give every waiting call the response of an aborted request", async () => {
      const { request, calls } = setup();

      const sending = Array.from({ length: 5 }, () => request.send());
      await flushPromises();
      request.abort();
      await flushPromises();

      const responses = await Promise.all(sending);
      expect(calls[0].isAborted()).toBeTrue();
      responses.forEach((response) => expect(response.success).toBeFalse());
    });
  });

  describe("when calls do not join each other", () => {
    it("should listen for every request on its own", async () => {
      const { client, calls, getIdListeners } = setup();
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });

      const sending = [1, 2, 3].map((userId) => getUser.send({ params: { userId } }));
      await flushPromises();

      expect(calls).toHaveLength(3);
      calls.forEach((call) => expect(getIdListeners(call.requestId)).toStrictEqual({ response: 1, remove: 1 }));

      await Promise.all(calls.map((call, index) => call.succeed({ id: index + 1 })));
      const responses = await Promise.all(sending);
      expect(responses.map((response) => response.data)).toStrictEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    });

    it("should give a call made from the callback of a response its own request", async () => {
      const { request, calls } = setup();
      let nested: ReturnType<typeof request.send> | undefined;

      const first = request.send({
        onResponse: () => {
          nested = request.send();
        },
      });
      const second = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await first;
      await second;
      await flushPromises();

      expect(calls).toHaveLength(2);
      await calls[1].succeed({ id: 2 });
      const nestedResponse = await nested;
      expect(nestedResponse?.data).toStrictEqual({ id: 2 });
    });
  });
});
