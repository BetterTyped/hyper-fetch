import { LoggerManager } from "managers";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/**
 * A call which joins a request in flight gets the id of that request. Its own id and the deduplication events exist
 * for the ones who listen for them, so a thousand callers of one request do not pay for events nobody hears.
 */
describe("Dispatcher [ Deduplication ]", () => {
  const setup = (options?: Parameters<typeof createControlledClient>[0]) => {
    const { client, calls } = createControlledClient(options);
    const request = client.createRequest<{ response: { id: number } }>()({
      endpoint: "/users",
      method: "POST",
      deduplicate: true,
    });
    const dispatcher = client.submitDispatcher;
    const { emitter, events } = client.requestManager;

    const getDeduplicatedEmits = (emit: { mock: { calls: unknown[][] } }) =>
      emit.mock.calls.filter(([name]) => String(name).includes("request-deduplicated"));

    return { client, calls, request, dispatcher, emitter, events, getDeduplicatedEmits };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("when a call joins a request in flight", () => {
    it("should get the id of the joined request", () => {
      const { dispatcher, request } = setup();

      const requestId = dispatcher.add(request);
      const joinedId = dispatcher.add(request);

      expect(joinedId).toBe(requestId);
    });

    it("should keep one request in the queue", () => {
      const { dispatcher, request } = setup();

      dispatcher.add(request);
      dispatcher.add(request);
      dispatcher.add(request);

      expect(dispatcher.getQueue(request.queryKey).requests).toHaveLength(1);
    });

    it("should send one request", async () => {
      const { dispatcher, request, calls } = setup();

      dispatcher.add(request);
      dispatcher.add(request);
      await flushPromises();

      expect(calls).toHaveLength(1);
    });

    it("should join the request sent with other instance of the same request", () => {
      const { dispatcher, request } = setup();

      const requestId = dispatcher.add(request.clone());
      const joinedId = dispatcher.add(request.clone());

      expect(joinedId).toBe(requestId);
    });
  });

  describe("when nobody listens for the deduplication", () => {
    it("should not emit the deduplication events", () => {
      const { dispatcher, request, emitter, getDeduplicatedEmits } = setup();
      dispatcher.add(request);
      const emit = vi.spyOn(emitter, "emit");

      dispatcher.add(request);
      dispatcher.add(request);

      expect(getDeduplicatedEmits(emit)).toHaveLength(0);
    });

    it("should not emit them after the listener is removed", () => {
      const { dispatcher, request, emitter, events, getDeduplicatedEmits } = setup();
      const stopListening = events.onDeduplicated(vi.fn());
      dispatcher.add(request);
      stopListening();
      const emit = vi.spyOn(emitter, "emit");

      dispatcher.add(request);

      expect(getDeduplicatedEmits(emit)).toHaveLength(0);
    });

    it("should still emit the events of the request which is sent", () => {
      const { dispatcher, request, events } = setup();
      const onLoading = vi.fn();
      events.onLoadingByQueue(request.queryKey, onLoading);

      const requestId = dispatcher.add(request);
      dispatcher.add(request);

      expect(onLoading).toHaveBeenCalledTimes(1);
      expect(onLoading).toHaveBeenCalledWith(expect.objectContaining({ requestId, loading: true }));
    });
  });

  describe("when the deduplication is listened for", () => {
    it("should tell every listener about the joining call", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();
      events.onDeduplicated(onDeduplicated);
      const joining = request.clone();

      const requestId = dispatcher.add(request);
      dispatcher.add(joining);

      expect(onDeduplicated).toHaveBeenCalledTimes(1);
      expect(onDeduplicated).toHaveBeenCalledWith({
        request,
        requestId: expect.any(String),
        deduplicatedRequest: joining,
      });
      expect(onDeduplicated.mock.calls[0][0].requestId).not.toBe(requestId);
    });

    it("should give every joining call its own id", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();
      events.onDeduplicated(onDeduplicated);

      dispatcher.add(request);
      dispatcher.add(request);
      dispatcher.add(request);

      const ids = onDeduplicated.mock.calls.map(([data]) => data.requestId);
      expect(new Set(ids).size).toBe(2);
    });

    it("should tell the listener of the queue", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();
      events.onDeduplicatedByQueue(request.queryKey, onDeduplicated);

      dispatcher.add(request);
      dispatcher.add(request);

      expect(onDeduplicated).toHaveBeenCalledTimes(1);
    });

    it("should tell the listener of the cache key", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();
      events.onDeduplicatedByCache(request.cacheKey, onDeduplicated);

      dispatcher.add(request);
      dispatcher.add(request);

      expect(onDeduplicated).toHaveBeenCalledTimes(1);
    });

    it("should not tell the listener of other queue", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();
      events.onDeduplicatedByQueue("other-queue", onDeduplicated);

      dispatcher.add(request);
      dispatcher.add(request);

      expect(onDeduplicated).not.toHaveBeenCalled();
    });

    it("should pass all of the deduplication events to the observers of the emitter", () => {
      const { dispatcher, request, emitter } = setup();
      const onEmit = vi.fn();
      dispatcher.add(request);
      emitter.onEmit(onEmit);

      dispatcher.add(request);

      const names = onEmit.mock.calls.map(([name]) => name).filter((name) => name.includes("request-deduplicated"));
      expect(names).toHaveLength(4);
    });

    it("should tell the listener added while the request is in flight", () => {
      const { dispatcher, request, events } = setup();
      const onDeduplicated = vi.fn();

      dispatcher.add(request);
      dispatcher.add(request);
      events.onDeduplicated(onDeduplicated);
      dispatcher.add(request);

      expect(onDeduplicated).toHaveBeenCalledTimes(1);
    });
  });

  describe("when the client creates the request ids on its own", () => {
    it("should ask for the id of every joining call", () => {
      const { client, dispatcher, request } = setup();
      let count = 0;
      const requestIdMapper = vi.fn(() => {
        count += 1;
        return `request-${count}`;
      });
      client.unstable_requestIdMapper = requestIdMapper;

      dispatcher.add(request);
      dispatcher.add(request);
      dispatcher.add(request);

      expect(requestIdMapper).toHaveBeenCalledTimes(3);
    });

    it("should tell the listener of the id which the joining call is going to get", () => {
      const { client, dispatcher, request, events } = setup();
      let count = 0;
      client.unstable_requestIdMapper = () => {
        count += 1;
        return `request-${count}`;
      };
      const onDeduplicated = vi.fn();
      events.onDeduplicatedById("request-2", onDeduplicated);

      const requestId = dispatcher.add(request);
      const joinedId = dispatcher.add(request);

      expect(requestId).toBe("request-1");
      expect(joinedId).toBe("request-1");
      expect(onDeduplicated).toHaveBeenCalledTimes(1);
      expect(onDeduplicated.mock.calls[0][0].requestId).toBe("request-2");
    });
  });

  describe("when the client is in the debug mode", () => {
    it("should log the joining call with its own id", () => {
      const logger = vi.fn();
      const { client, dispatcher, request } = setup();
      client.setLogger(() => new LoggerManager({ logger, level: "debug" }));
      client.setDebug(true);

      const requestId = dispatcher.add(request);
      logger.mockClear();
      dispatcher.add(request);

      const log = logger.mock.calls.map(([data]) => data).find((data) => data.title === "Adding request to queue");
      expect(log?.extra.requestType).toBe("deduplicated");
      expect(log?.extra.requestId).toEqual(expect.any(String));
      expect(log?.extra.requestId).not.toBe(requestId);
    });
  });

  describe("when the joined calls are sent", () => {
    it("should give every caller the response", async () => {
      const { request, calls } = setup();

      const sent = [request.send(), request.send(), request.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      const responses = await Promise.all(sent);

      expect(calls).toHaveLength(1);
      expect(responses.map((response) => response.data)).toStrictEqual([{ id: 1 }, { id: 1 }, { id: 1 }]);
    });

    it("should run the response mapper of every caller once", async () => {
      const { request, calls } = setup();
      const mapper = vi.fn((response) => ({ ...response, data: { id: 2 } }));
      const mapped = request.setResponseMapper(mapper);

      const sent = [mapped.send(), mapped.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      const responses = await Promise.all(sent);

      expect(mapper).toHaveBeenCalledTimes(2);
      expect(responses.map((response) => response.data)).toStrictEqual([{ id: 2 }, { id: 2 }]);
    });

    it("should run the mapper once for a caller with an optimistic update", async () => {
      const { request, calls } = setup();
      const mapper = vi.fn((response) => response);
      const mapped = request.setResponseMapper(mapper);

      const sent = mapped.send({ optimistic: () => ({ context: "context" }) });
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(mapper).toHaveBeenCalledTimes(1);
    });

    it("should call onBeforeSent of every caller with the id of the joined request", async () => {
      const { request } = setup();
      const first = vi.fn();
      const second = vi.fn();

      request.send({ onBeforeSent: first });
      request.send({ onBeforeSent: second });
      await flushPromises();

      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(second.mock.calls[0][0].requestId).toBe(first.mock.calls[0][0].requestId);
    });

    it("should keep the hooks of the request for the joined callers", async () => {
      const { request, calls } = setup();
      const onResponse = vi.fn();
      request.$hooks.onResponse(onResponse);

      const sent = [request.send(), request.send()];
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await Promise.all(sent);

      expect(onResponse).toHaveBeenCalledTimes(2);
    });
  });
});
