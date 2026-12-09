import type { Client } from "client";
import { LoggerManager } from "managers";
import type { RequestInstance } from "request";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

type SendOptions = Record<string, unknown>;

/**
 * A call of `send()` which is answered from the cache, or which joins a request in flight, does not build a request
 * of its own first: its keys are computed from the request it was called on and the options of the call. They have
 * to be the keys of the request `send()` would build, and a call whose request somebody can see is built as before.
 */
describe("Request [ Keys without clone ]", () => {
  const setup = (options?: Parameters<typeof createControlledClient>[0]) => {
    const { client, calls } = createControlledClient(options);

    /** Sends the call, answers it and waits for it, so its response is in the cache under the key of its request */
    const prime = async (request: RequestInstance, sendOptions: SendOptions, data: unknown) => {
      const before = calls.length;
      const sent = request.send(sendOptions);
      await flushPromises();
      expect(calls).toHaveLength(before + 1);
      await calls[before].succeed(data);
      await sent;
    };

    return { client, calls, prime };
  };

  const create = (client: Client<any, any>, options: Record<string, unknown>) =>
    client.createRequest<{ response: unknown; queryParams?: any; payload?: any }>()({
      endpoint: "/users",
      ...options,
    }) as unknown as RequestInstance;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  type Row = {
    name: string;
    request: (client: Client<any, any>) => RequestInstance;
    options?: SendOptions;
    /** Another call which must not be answered with the data of this one */
    other?: SendOptions;
  };

  const withoutRequest: Row[] = [
    { name: "an endpoint without params", request: (client) => create(client, {}) },
    {
      name: "a param given to send()",
      request: (client) => create(client, { endpoint: "/users/:userId" }),
      options: { params: { userId: 1 } },
      other: { params: { userId: 2 } },
    },
    {
      name: "two params, one a prefix of the other",
      request: (client) => create(client, { endpoint: "/users/:id/posts/:idx" }),
      options: { params: { id: 1, idx: "a b" } },
      other: { params: { id: "a b", idx: 1 } },
    },
    {
      name: "params set on the request",
      request: (client) => create(client, { endpoint: "/users/:userId" }).setParams({ userId: 7 } as never),
    },
    {
      name: "params of the call replacing the ones of the request",
      request: (client) => create(client, { endpoint: "/users/:userId" }).setParams({ userId: 7 } as never),
      options: { params: { userId: 8 } },
      other: { params: { userId: 7 } },
    },
    {
      name: "query params as an object",
      request: (client) => create(client, {}),
      options: { queryParams: { page: 1, tags: ["a", "b"], nested: { deep: true } } },
      other: { queryParams: { page: 2, tags: ["a", "b"], nested: { deep: true } } },
    },
    {
      name: "query params as a string",
      request: (client) => create(client, {}),
      options: { queryParams: "?page=1" },
      other: { queryParams: "?page=2" },
    },
    {
      name: "query params set on the request",
      request: (client) => create(client, {}).setQueryParams({ page: 3 } as never),
      other: { queryParams: { page: 4 } },
    },
    {
      name: "params and query params together",
      request: (client) => create(client, { endpoint: "/users/:userId" }),
      options: { params: { userId: 1 }, queryParams: { page: 1 } },
      other: { params: { userId: 1 }, queryParams: { page: 2 } },
    },
    {
      name: "a payload given to send()",
      request: (client) => create(client, { endpoint: "/users/:userId" }),
      options: { params: { userId: 1 }, payload: { name: "Kacper" } },
      other: { params: { userId: 2 }, payload: { name: "Kacper" } },
    },
    {
      name: "a scope",
      request: (client) => create(client, { endpoint: "/users/:userId" }).setScope("tenant"),
      options: { params: { userId: 1 } },
      other: { params: { userId: 2 } },
    },
    {
      name: "keys given when the request was created",
      request: (client) => create(client, { endpoint: "/users/:userId", cacheKey: "users", queryKey: "users" }),
      options: { params: { userId: 1 } },
    },
    {
      name: "keys set on the request",
      request: (client) => create(client, { endpoint: "/users/:userId" }).setCacheKey("users").setQueryKey("users"),
      options: { params: { userId: 1 } },
    },
    {
      name: "a method other than the default one",
      request: (client) => create(client, { endpoint: "/users/:userId", method: "POST" }),
      options: { params: { userId: 1 } },
      other: { params: { userId: 2 } },
    },
  ];

  const withRequest: Row[] = [
    {
      name: "headers given to send()",
      request: (client) => create(client, {}),
      options: { headers: { "x-test": "1" } },
    },
    {
      name: "a cache key given to send()",
      request: (client) => create(client, {}),
      options: { cacheKey: "of-the-call" },
    },
    {
      name: "a callback given to send()",
      request: (client) => create(client, {}),
      options: { onBeforeSent: () => {} },
    },
    {
      name: "a signal given to send()",
      request: (client) => create(client, {}),
      options: { signal: new AbortController().signal },
    },
    {
      name: "a response mapper",
      request: (client) => create(client, {}).setResponseMapper((response) => response),
    },
    {
      name: "a hook",
      request: (client) => {
        const request = create(client, {});
        request.$hooks.onResponse(() => {});
        return request;
      },
    },
    {
      name: "a cache key mapper of the client",
      request: (client) => {
        client.setCacheKeyMapper((request) => `mapped_${request.endpoint}_${JSON.stringify(request.queryParams)}`);
        return create(client, { endpoint: "/users/:userId" });
      },
      options: { params: { userId: 1 } },
      other: { params: { userId: 2 } },
    },
  ];

  describe("when the call is answered from the cache", () => {
    describe.each([
      ["without building a request", withoutRequest, 0],
      ["with a request built as before", withRequest, 1],
    ])("%s", (_, rows, clones) => {
      it.each(rows)("should read the response of the request send() would build: $name", async (row) => {
        const { client, calls, prime } = setup();
        const request = row.request(client);
        const options = row.options ?? {};
        await prime(request, options, { name: row.name });
        const sentBefore = calls.length;

        const response = await request.send({ ...options, cachePolicy: "cache-first" });

        expect(response.data).toStrictEqual({ name: row.name });
        expect(calls).toHaveLength(sentBefore);
      });

      it.each(rows)(`should build ${clones} requests for the call: $name`, async (row) => {
        const { client, prime } = setup();
        const request = row.request(client);
        const options = row.options ?? {};
        await prime(request, options, { name: row.name });
        const clone = vi.spyOn(request, "clone");

        await request.send({ ...options, cachePolicy: "cache-first" });

        expect(clone).toHaveBeenCalledTimes(clones);
      });

      it.each(rows.filter((row) => row.other))("should not answer another call with it: $name", async (row) => {
        const { client, calls, prime } = setup();
        const request = row.request(client);
        await prime(request, row.options ?? {}, { name: row.name });
        const sentBefore = calls.length;

        const sent = request.send({ ...row.other, cachePolicy: "cache-first" });
        await flushPromises();

        expect(calls).toHaveLength(sentBefore + 1);
        await calls[sentBefore].succeed({ name: "other" });
        const sentResponse = await sent;
        expect(sentResponse.data).toStrictEqual({ name: "other" });
      });
    });

    it("should send the request when nothing is cached", async () => {
      const { client, calls } = setup();
      const request = create(client, { endpoint: "/users/:userId" });

      const sent = request.send({ params: { userId: 1 }, cachePolicy: "cache-first" } as never);
      await flushPromises();

      expect(calls).toHaveLength(1);
      expect(calls[0].request.endpoint).toBe("/users/1");
      await calls[0].succeed({ id: 1 });
      const sentResponse = await sent;
      expect(sentResponse.data).toStrictEqual({ id: 1 });
    });

    it("should build the request for a call which revalidates in the background", async () => {
      const { client, calls, prime } = setup();
      const request = create(client, { endpoint: "/users/:userId" });
      await prime(request, { params: { userId: 1 } }, { id: 1 });

      const response = await request.send({ params: { userId: 1 }, cachePolicy: "revalidate" } as never);
      await flushPromises();

      expect(response.data).toStrictEqual({ id: 1 });
      expect(calls).toHaveLength(2);
      expect(calls[1].request.endpoint).toBe("/users/1");
    });

    it("should use the query params resolver of the adapter", async () => {
      const { client, calls, prime } = setup();
      const resolver = vi.fn(() => ({ page: 1 }));
      client.adapter.unstable_queryParamsResolver = resolver;
      const request = create(client, {});
      await prime(request, { queryParams: { page: 1 } }, { page: 1 });

      const response = await request.send({ queryParams: () => ({}), cachePolicy: "cache-first" });

      expect(response.data).toStrictEqual({ page: 1 });
      expect(calls).toHaveLength(1);
    });
  });

  describe("when the call joins a request in flight", () => {
    const setupJoin = (options?: Parameters<typeof createControlledClient>[0]) => {
      const { client, calls } = setup(options);
      const request = create(client, { endpoint: "/users/:userId", deduplicate: true });

      return { client, calls, request };
    };

    const params = { params: { userId: 1 } };

    it.each(withoutRequest)("should join the request send() would build: $name", async (row) => {
      const { client, calls } = setup();
      const request = row.request(client);
      const deduplicated = request.setDeduplicate(true);
      const options = row.options ?? {};

      const first = deduplicated.send(options);
      await flushPromises();
      const second = deduplicated.send(options);
      await flushPromises();

      expect(calls).toHaveLength(1);
      await calls[0].succeed({ name: row.name });
      const firstResponse = await first;
      expect(firstResponse.data).toStrictEqual({ name: row.name });
      const secondResponse = await second;
      expect(secondResponse.data).toStrictEqual({ name: row.name });
    });

    it.each(withoutRequest.filter((row) => row.other))("should not join another request: $name", async (row) => {
      const { client, calls } = setup();
      const deduplicated = row.request(client).setDeduplicate(true);

      const first = deduplicated.send(row.options ?? {});
      await flushPromises();
      const second = deduplicated.send(row.other);
      await flushPromises();

      expect(calls).toHaveLength(2);
      await calls[0].succeed({ name: "first" });
      await calls[1].succeed({ name: "second" });
      const firstResponse = await first;
      expect(firstResponse.data).toStrictEqual({ name: "first" });
      const secondResponse = await second;
      expect(secondResponse.data).toStrictEqual({ name: "second" });
    });

    it("should not build a request for the joining call", async () => {
      const { calls, request } = setupJoin();
      const first = request.send(params as never);
      await flushPromises();
      const clone = vi.spyOn(request, "clone");

      const joined = [request.send(params as never), request.send(params as never)];

      expect(clone).not.toHaveBeenCalled();
      await calls[0].succeed({ id: 1 });
      const responses = await Promise.all([first, ...joined]);
      responses.forEach((response) => expect(response.data).toStrictEqual({ id: 1 }));
      expect(calls).toHaveLength(1);
    });

    it("should not build a request for a call which joins with a cache-first policy", async () => {
      const { calls, request } = setupJoin();
      const first = request.send(params as never);
      await flushPromises();
      const clone = vi.spyOn(request, "clone");

      const joined = request.send({ ...params, cachePolicy: "cache-first" } as never);

      expect(clone).not.toHaveBeenCalled();
      await calls[0].succeed({ id: 1 });
      const joinedResponse = await joined;
      expect(joinedResponse.data).toStrictEqual({ id: 1 });
      const firstResponse = await first;
      expect(firstResponse.data).toStrictEqual({ id: 1 });
    });

    it("should give the joining call the error of a failed request", async () => {
      const { calls, request } = setupJoin();
      const first = request.send(params as never);
      await flushPromises();
      const joined = request.send(params as never);

      await calls[0].fail({ message: "Broken" }, 400);

      const response = await joined;
      expect(response.success).toBeFalse();
      expect(response.error).toStrictEqual({ message: "Broken" });
      expect(response.status).toBe(400);
      const firstResponse = await first;
      expect(firstResponse.error).toStrictEqual({ message: "Broken" });
    });

    it("should reject the joining call of a request with throwOnError", async () => {
      const { calls, request } = setupJoin();
      const throwing = request.setThrowOnError(true);
      const first = throwing.send(params as never).catch((error: unknown) => error);
      await flushPromises();
      const joined = throwing.send(params as never);
      const outcome = joined.catch((error: unknown) => error);

      await calls[0].fail({ message: "Broken" });

      expect(await outcome).toStrictEqual({ message: "Broken" });
      expect(await first).toStrictEqual({ message: "Broken" });
    });

    it("should keep the joining call waiting for the retry of a failed attempt", async () => {
      const { calls, request } = setupJoin();
      const retried = request.setRetry(1).setRetryTime(10);
      const first = retried.send(params as never);
      await flushPromises();
      const joined = retried.send(params as never);
      const settled = vi.fn();
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      joined.then(settled);

      await calls[0].fail({ message: "Broken" });
      await flushPromises();
      expect(settled).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(10);
      await calls[1].succeed({ id: 1 });

      const joinedResponse = await joined;
      expect(joinedResponse.data).toStrictEqual({ id: 1 });
      const firstResponse = await first;
      expect(firstResponse.data).toStrictEqual({ id: 1 });
    });

    it("should give the joining call the response of a deleted request when it leaves the queue", async () => {
      const { client, calls, request } = setupJoin();
      const first = request.send(params as never);
      await flushPromises();
      const joined = request.send(params as never);
      const { queryKey, abortKey } = calls[0].request;

      client.fetchDispatcher.delete(queryKey, calls[0].requestId, abortKey);

      const response = await joined;
      expect(response.success).toBeFalse();
      expect(response.data).toBeNull();
      const firstResponse = await first;
      expect(firstResponse.success).toBeFalse();
    });

    it("should not call the hooks added to the request while its call waits", async () => {
      const { calls, request } = setupJoin();
      const first = request.send(params as never);
      await flushPromises();
      const joined = request.send(params as never);
      const hook = vi.fn();
      request.$hooks.onResponse(hook);

      await calls[0].succeed({ id: 1 });
      await Promise.all([first, joined]);

      expect(hook).not.toHaveBeenCalled();
    });

    it("should send a queued request instead of joining", async () => {
      const { calls, request } = setupJoin();
      const queued = request.setQueued(true);
      const first = queued.send(params as never);
      await flushPromises();
      const second = queued.send(params as never);
      await flushPromises();

      await calls[0].succeed({ id: 1 });
      await first;
      await flushPromises();

      expect(calls).toHaveLength(2);
      await calls[1].succeed({ id: 2 });
      const secondResponse = await second;
      expect(secondResponse.data).toStrictEqual({ id: 2 });
    });

    it("should send a request which does not deduplicate", async () => {
      const { calls, request } = setupJoin();
      const plain = request.setDeduplicate(false);
      const first = plain.send(params as never);
      await flushPromises();
      const second = plain.send(params as never);
      await flushPromises();

      expect(calls).toHaveLength(2);
      await calls[0].succeed({ id: 1 });
      await calls[1].succeed({ id: 2 });
      const firstResponse = await first;
      expect(firstResponse.data).toStrictEqual({ id: 1 });
      const secondResponse = await second;
      expect(secondResponse.data).toStrictEqual({ id: 2 });
    });

    describe("and somebody is told about the joining call", () => {
      it("should give the listener of deduplication the request of the call", async () => {
        const { client, calls, request } = setupJoin();
        const listener = vi.fn();
        client.requestManager.events.onDeduplicated(listener);
        const first = request.send(params as never);
        await flushPromises();

        const joined = request.send({ ...params, queryParams: undefined } as never);

        expect(listener).toHaveBeenCalledTimes(1);
        const { deduplicatedRequest, request: running } = listener.mock.calls[0][0];
        expect(deduplicatedRequest.endpoint).toBe("/users/1");
        expect(deduplicatedRequest.params).toStrictEqual({ userId: 1 });
        expect(deduplicatedRequest).not.toBe(request);
        expect(running).toBe(calls[0].request);
        await calls[0].succeed({ id: 1 });
        await Promise.all([first, joined]);
      });

      it("should give the observer of the emitter every joining call", async () => {
        const { client, calls, request } = setupJoin();
        const first = request.send(params as never);
        await flushPromises();
        const observer = vi.fn();
        client.requestManager.emitter.onEmit(observer);

        const joined = request.send(params as never);

        const [, data] = observer.mock.calls[0];
        expect(data.deduplicatedRequest.endpoint).toBe("/users/1");
        await calls[0].succeed({ id: 1 });
        await Promise.all([first, joined]);
      });

      it("should log the joining call of a client with debug on", async () => {
        const { client, calls, request } = setupJoin();
        const logs: string[] = [];
        client.setLogger(() => new LoggerManager({ logger: (log) => logs.push(log.title), level: "debug" }));
        client.setDebug(true);
        const first = request.send(params as never);
        await flushPromises();
        logs.length = 0;

        const joined = request.send(params as never);

        expect(logs).toContain("Adding request to queue");
        await calls[0].succeed({ id: 1 });
        await Promise.all([first, joined]);
      });

      it("should call a replaced add() of the dispatcher for every call", async () => {
        const { client, calls, request } = setupJoin();
        const add = vi.spyOn(client.fetchDispatcher, "add");
        const first = request.send(params as never);
        await flushPromises();

        const joined = request.send(params as never);

        expect(add).toHaveBeenCalledTimes(2);
        expect(add.mock.calls[1][0].endpoint).toBe("/users/1");
        await calls[0].succeed({ id: 1 });
        await Promise.all([first, joined]);
      });

      it("should create an id for the joining call of a client with its own id mapper", async () => {
        const { client, calls, request } = setupJoin();
        const ids: string[] = [];
        let count = 0;
        client.setRequestIdMapper((mapped) => {
          count += 1;
          ids.push(`${mapped.endpoint}#${count}`);
          return `${mapped.endpoint}#${count}`;
        });
        const first = request.send(params as never);
        await flushPromises();

        const joined = request.send(params as never);

        expect(ids).toStrictEqual(["/users/1#1", "/users/1#2"]);
        await calls[0].succeed({ id: 1 });
        await Promise.all([first, joined]);
      });
    });
  });
});
