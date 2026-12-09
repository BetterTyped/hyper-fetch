import { sendRequest } from "request";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

type User = { id: number };
type Kind = "plain" | "callbacks" | "signal" | "throwing";

/**
 * `send()` returns the promise the response settles, with no promise of its own around it. So every kind of call has
 * to take the same number of turns to hear the response - otherwise calls made together would settle out of order -
 * and whatever throws on the way has to end as a rejection, since nothing is `async` there to catch it.
 */
describe("Request [ Send promise ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId", deduplicate: true });

    return { client, calls, request };
  };

  const optionsOf = (kind: Kind): { onResponse?: () => void; signal?: AbortSignal; throwOnError?: boolean } => {
    if (kind === "callbacks") {
      return { onResponse: () => {} };
    }
    if (kind === "signal") {
      return { signal: new AbortController().signal };
    }
    if (kind === "throwing") {
      return { throwOnError: true };
    }
    return {};
  };

  const permute = (kinds: Kind[]): Kind[][] => {
    if (kinds.length < 2) {
      return [kinds];
    }
    return kinds.flatMap((kind, index) => {
      const others = kinds.filter((_, otherIndex) => otherIndex !== index);
      return permute(others).map((rest) => [kind, ...rest]);
    });
  };

  /** Every order of the four kinds of calls, followed by a call which only waits */
  const cases = permute(["plain", "callbacks", "signal", "throwing"]).map((kinds) => {
    const order: Kind[] = [...kinds, "plain"];
    return [order.join(", "), order] as const;
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("When calls are made together", () => {
    it.each(cases)("should settle the calls of one request in the order they were made: %s", async (_, kinds) => {
      const { request, calls } = setup();
      const settled: number[] = [];

      const sending = kinds.map((kind, index) =>
        request.send({ params: { userId: 1 }, ...optionsOf(kind) }).then(() => settled.push(index)),
      );
      await flushPromises();
      expect(calls).toHaveLength(1);
      await calls[0].succeed({ id: 1 });
      await Promise.all(sending);

      expect(settled).toStrictEqual([0, 1, 2, 3, 4]);
    });

    it.each(cases)("should settle requests answered together in the order they were sent: %s", async (_, kinds) => {
      const { request, calls } = setup();
      const settled: number[] = [];

      const sending = kinds.map((kind, index) =>
        request.send({ params: { userId: index }, ...optionsOf(kind) }).then(() => settled.push(index)),
      );
      await flushPromises();
      expect(calls).toHaveLength(5);
      await Promise.all(calls.map((call, index) => call.succeed({ id: index })));
      await Promise.all(sending);

      expect(settled).toStrictEqual([0, 1, 2, 3, 4]);
    });

    it.each(cases)("should settle failed requests in the order they were sent: %s", async (_, kinds) => {
      const { request, calls } = setup();
      const settled: string[] = [];

      const sending = kinds.map((kind, index) =>
        request.send({ params: { userId: index }, ...optionsOf(kind) }).then(
          () => settled.push(`${index} resolved`),
          () => settled.push(`${index} rejected`),
        ),
      );
      await flushPromises();
      await Promise.all(calls.map((call) => call.fail({ message: "Failed" }, 400)));
      await Promise.all(sending);

      // Only the call with `throwOnError` rejects, in its turn
      expect(settled).toStrictEqual(
        kinds.map((kind, index) => `${index} ${kind === "throwing" ? "rejected" : "resolved"}`),
      );
    });
  });

  describe("When the request has throwOnError", () => {
    it("should reject a call which was aborted before it started", async () => {
      const { request, calls } = setup();
      const controller = new AbortController();
      controller.abort();
      const options = { params: { userId: 1 }, signal: controller.signal };

      const { error, success } = await request.send(options);
      const sent = request.send({ ...options, throwOnError: true });

      expect(success).toBe(false);
      await expect(sent).rejects.toStrictEqual(error);
      expect(calls).toHaveLength(0);
    });

    it("should reject a call whose optimistic callback throws", async () => {
      const { request, calls } = setup();
      const optimistic = request.setParams({ userId: 1 }).setOptimistic(() => {
        throw new Error("No snapshot");
      });

      const sent = optimistic.send({ throwOnError: true });

      await expect(sent).rejects.toThrow("Optimistic callback failed: No snapshot");
      expect(calls).toHaveLength(0);
    });

    it("should reject a call whose async optimistic callback rejects", async () => {
      const { request, calls } = setup();
      const optimistic = request.setParams({ userId: 1 }).setOptimistic(() => Promise.reject(new Error("No snapshot")));

      const sent = optimistic.send({ throwOnError: true });

      await expect(sent).rejects.toThrow("Optimistic callback failed: No snapshot");
      expect(calls).toHaveLength(0);
    });

    it.each(["plain", "callbacks", "signal"] as const)(
      "should reject a call whose request was removed from the queue: %s",
      async (kind) => {
        const { client, request, calls } = setup();
        const options = { params: { userId: 1 }, ...optionsOf(kind) };
        const remove = () => {
          const { requestId, request: sentRequest } = calls.at(-1)!;
          client.fetchDispatcher.delete(sentRequest.queryKey, requestId, sentRequest.abortKey);
        };

        const resolved = request.send(options);
        await flushPromises();
        remove();
        const { error, success } = await resolved;

        const sent = request.send({ ...options, throwOnError: true });
        await flushPromises();
        remove();

        expect(success).toBe(false);
        await expect(sent).rejects.toStrictEqual(error);
      },
    );

    it("should reject a cached read whose response mapper makes it fail", async () => {
      const { request, calls } = setup();
      const failure = { message: "Mapped to a failure" };
      const mapped = request
        .setParams({ userId: 1 })
        .setResponseMapper((response) => ({ ...response, data: null, error: failure, success: false }) as any);

      const first = mapped.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await first;

      await expect(mapped.send({ cachePolicy: "cache-first", throwOnError: true })).rejects.toStrictEqual(failure);
      expect(calls).toHaveLength(1);
    });

    it("should still revalidate after rejecting with the cached response", async () => {
      const { request, calls } = setup();
      const failure = { message: "Mapped to a failure" };
      const mapped = request
        .setParams({ userId: 1 })
        .setResponseMapper((response) => ({ ...response, data: null, error: failure, success: false }) as any);

      const first = mapped.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await first;

      await expect(mapped.send({ cachePolicy: "revalidate", throwOnError: true })).rejects.toStrictEqual(failure);
      await flushPromises();
      expect(calls).toHaveLength(2);
      await calls[1].succeed({ id: 1 });
    });

    it("should resolve with a failed response when sendRequest is called directly", async () => {
      const { request, calls } = setup();
      const throwing = request.setParams({ userId: 1 }).setThrowOnError(true);

      const sent = sendRequest(throwing);
      await flushPromises();
      await calls[0].fail({ message: "Failed" }, 400);

      // `throwOnError` belongs to `send()` - the hooks send through `sendRequest` and report failures in their state
      await expect(sent).resolves.toMatchObject({ success: false, error: { message: "Failed" } });
    });
  });

  describe("When something throws on the way", () => {
    const expectRejection = async (send: () => Promise<unknown>, message: string) => {
      let sent: Promise<unknown> | undefined;

      expect(() => {
        sent = send();
      }).not.toThrow();
      await expect(sent).rejects.toThrow(message);
    };

    it("should reject instead of throwing when the request cannot be built", async () => {
      const { request } = setup();
      vi.spyOn(request, "clone").mockImplementation(() => {
        throw new Error("Cannot build");
      });

      await expectRejection(() => request.send({ params: { userId: 1 } }), "Cannot build");
    });

    it("should reject instead of throwing when the cache cannot be read", async () => {
      const { client, request } = setup();
      vi.spyOn(client.cache, "get").mockImplementation(() => {
        throw new Error("Cannot read");
      });

      await expectRejection(() => request.send({ params: { userId: 1 }, cachePolicy: "cache-first" }), "Cannot read");
    });

    it.each(["plain", "callbacks", "signal", "throwing"] as const)(
      "should reject instead of throwing when the dispatcher cannot take the request of a call: %s",
      async (kind) => {
        const { client, request } = setup();
        client.fetchDispatcher.add = () => {
          throw new Error("Cannot queue");
        };

        await expectRejection(() => request.send({ params: { userId: 1 }, ...optionsOf(kind) }), "Cannot queue");
      },
    );

    it("should reject instead of throwing when the options of the call cannot be read", async () => {
      const { request } = setup();
      const withBrokenSignal = <Options extends object>(options: Options) =>
        Object.defineProperty(options, "signal", {
          enumerable: true,
          get: () => {
            throw new Error("Cannot read the signal");
          },
        });

      await expectRejection(
        () => sendRequest(request.setParams({ userId: 1 }), withBrokenSignal({})),
        "Cannot read the signal",
      );
      await expectRejection(() => request.send(withBrokenSignal({ params: { userId: 1 } })), "Cannot read the signal");
    });
  });
});
