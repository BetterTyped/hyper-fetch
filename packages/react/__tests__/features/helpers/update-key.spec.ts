import type { RequestInstance } from "@hyper-fetch/core";
import { getUpdateKey, keyReplacer } from "utils/key.utils";

import { client } from "../../utils";

/**
 * The update key tells a hook that its request changed. It used to be the whole request serialized on every render.
 * A request made by `setParams`, `setQueryParams` or `setPayload` now gets its key from the request it was made from
 * - serialized once - and from those three values. The key has to change in exactly the same cases as before.
 */
describe("Update key", () => {
  const create = () => {
    return client.createRequest<{
      response: unknown;
      payload: { name: string } | { amount: bigint } | string;
      queryParams: { page?: number; search?: string };
    }>()({ endpoint: "/users/:userId", method: "POST" });
  };
  type TestRequest = ReturnType<typeof create>;

  const serialize = (request: RequestInstance) => JSON.stringify(request.toJSON(), keyReplacer);

  /** Ways to change a request which give a request of its own, each with what makes it different */
  const origins: [string, (request: TestRequest) => RequestInstance][] = [
    ["a new request", (request) => request],
    ["setHeaders", (request) => request.setHeaders({ "x-test": "1" })],
    ["setAuth", (request) => request.setAuth(false)],
    ["setOptions", (request) => request.setOptions({ timeout: 1000 })],
    ["setScope", (request) => request.setScope("scope")],
    ["setCancelable", (request) => request.setCancelable(true)],
    ["setRetry", (request) => request.setRetry(3)],
    ["setRetryTime", (request) => request.setRetryTime(100)],
    ["setRetryOnError", (request) => request.setRetryOnError(() => true)],
    ["setOptimistic", (request) => request.setOptimistic(() => [])],
    ["setCacheTime", (request) => request.setCacheTime(1000)],
    ["setCache", (request) => request.setCache(false)],
    ["setStaleTime", (request) => request.setStaleTime(1000)],
    ["setQueued", (request) => request.setQueued(true)],
    ["setAbortKey", (request) => request.setAbortKey("abort")],
    ["setCacheKey", (request) => request.setCacheKey("cache")],
    ["setQueryKey", (request) => request.setQueryKey("query")],
    ["setDeduplicate", (request) => request.setDeduplicate(true)],
    ["setDeduplicateTime", (request) => request.setDeduplicateTime(100)],
    ["setStructuralSharing", (request) => request.setStructuralSharing(false)],
    ["setThrowOnError", (request) => request.setThrowOnError(true)],
    ["setUsed", (request) => request.setUsed(true)],
    ["setOffline", (request) => request.setOffline(false)],
    ["setResponseMapper", (request) => request.setResponseMapper((response) => response)],
    ["clone", (request) => request.clone()],
  ];

  /** Values given to a request, each in a new variant */
  const values: [string, (request: TestRequest) => RequestInstance][] = [
    ["no values", (request) => request],
    ["params", (request) => request.setParams({ userId: 1 })],
    ["other params", (request) => request.setParams({ userId: 2 })],
    ["params as a string", (request) => request.setParams({ userId: "1" })],
    ["query params", (request) => request.setQueryParams({ page: 1 })],
    ["payload", (request) => request.setPayload({ name: "Maciej" })],
    ["params and query params", (request) => request.setParams({ userId: 1 }).setQueryParams({ page: 1 })],
    ["params and other query params", (request) => request.setParams({ userId: 1 }).setQueryParams({ page: 2 })],
    ["params and payload", (request) => request.setParams({ userId: 1 }).setPayload({ name: "Maciej" })],
    ["params and other payload", (request) => request.setParams({ userId: 1 }).setPayload({ name: "Kacper" })],
    [
      "all three",
      (request) => request.setParams({ userId: 1 }).setQueryParams({ page: 1 }).setPayload({ name: "Maciej" }),
    ],
    [
      "all three, set in another order",
      (request) => request.setPayload({ name: "Maciej" }).setQueryParams({ page: 1 }).setParams({ userId: 1 }),
    ],
  ];

  /** Every origin with every set of values, built twice from requests created separately */
  const build = () => {
    return origins.flatMap(([originName, change]) => {
      return values.map(([valuesName, give]) => {
        const request = give(change(create()) as TestRequest);
        return { name: `${originName}, ${valuesName}`, request };
      });
    });
  };

  describe("When requests are compared by their keys", () => {
    it("should give equal keys exactly to the requests which serialize the same", () => {
      const first = build();
      const second = build();
      const mismatches: string[] = [];

      first.forEach((one) => {
        second.forEach((other) => {
          const isSame = serialize(one.request) === serialize(other.request);
          const hasSameKey = getUpdateKey(one.request) === getUpdateKey(other.request);
          if (isSame !== hasSameKey) {
            mismatches.push(`${one.name} / ${other.name}: same request ${isSame}, same key ${hasSameKey}`);
          }
        });
      });

      expect(first).toHaveLength(origins.length * values.length);
      expect(mismatches).toStrictEqual([]);
    });

    it("should give the same key to a variant made in every render", () => {
      const request = create();

      const keys = Array.from({ length: 3 }, () => getUpdateKey(request.setParams({ userId: 1 })));

      expect(new Set(keys).size).toBe(1);
    });

    it("should give the same key to the variants of requests created in every render", () => {
      const keys = Array.from({ length: 3 }, () => getUpdateKey(create().setParams({ userId: 1 })));

      expect(new Set(keys).size).toBe(1);
    });

    it("should give the same key to the same instance", () => {
      const request = create();
      const variant = request.setParams({ userId: 1 });

      expect(getUpdateKey(request)).toBe(getUpdateKey(request));
      expect(getUpdateKey(variant)).toBe(getUpdateKey(variant));
    });
  });

  describe("When the origin is serialized", () => {
    it("should serialize the origin once for all its variants", () => {
      const request = create();
      const toJSON = vi.spyOn(request, "toJSON");

      Array.from({ length: 5 }, (_, index) => getUpdateKey(request.setParams({ userId: index })));

      // `clone()` reads the request through `toJSON()` as well - once for every variant made here
      expect(toJSON).toHaveBeenCalledTimes(5 + 1);
    });

    it("should not serialize a variant", () => {
      const variant = create().setParams({ userId: 1 });
      const toJSON = vi.spyOn(variant, "toJSON");

      getUpdateKey(variant);
      getUpdateKey(variant);

      expect(toJSON).not.toHaveBeenCalled();
    });
  });

  describe("When the mock changes in place", () => {
    it("should change the key of a variant when a mock is set on it", () => {
      const variant = create().setParams({ userId: 1 });
      const before = getUpdateKey(variant);

      variant.setMock(() => ({ data: {}, status: 200 }));
      const mocked = getUpdateKey(variant);
      variant.setMockingEnabled(false);
      const disabled = getUpdateKey(variant);
      variant.clearMock();

      expect(new Set([before, mocked, disabled]).size).toBe(3);
      expect(getUpdateKey(variant)).toBe(before);
    });

    it("should change the key of the variants when a mock is set on their origin", () => {
      const request = create();
      const before = getUpdateKey(request.setParams({ userId: 1 }));

      request.setMock(() => ({ data: {}, status: 200 }));

      expect(getUpdateKey(request.setParams({ userId: 1 }))).not.toBe(before);
    });
  });

  describe("When the values can't be serialized as plain JSON", () => {
    it("should build the key of a variant with a BigInt in its payload", () => {
      const request = create().setParams({ userId: 1 });

      const big = getUpdateKey(request.setPayload({ amount: 10n }));
      const other = getUpdateKey(request.setPayload({ amount: 11n }));

      expect(big).not.toBe(other);
      expect(getUpdateKey(request.setPayload({ amount: 10n }))).toBe(big);
    });

    it("should tell a BigInt from a string with the same digits", () => {
      const request = create().setParams({ userId: 1 });

      expect(getUpdateKey(request.setPayload({ amount: 10n }))).not.toBe(
        getUpdateKey(request.setPayload({ amount: "10" } as unknown as { amount: bigint })),
      );
    });

    it("should tell the values apart when one of them contains the text of another", () => {
      const request = create();

      const one = request.setParams({ userId: 1 }).setQueryParams({ search: "|" }).setPayload("a");
      const other = request.setParams({ userId: 1 }).setQueryParams({ search: "" }).setPayload('|"a');
      const swapped = request.setParams({ userId: 1 }).setPayload('{"search":"|"}');

      expect(new Set([getUpdateKey(one), getUpdateKey(other), getUpdateKey(swapped)]).size).toBe(3);
    });
  });

  describe("When the client maps the keys", () => {
    const { unstable_cacheKeyMapper, unstable_queryKeyMapper, unstable_abortKeyMapper } = client;

    afterEach(() => {
      client
        .setCacheKeyMapper(unstable_cacheKeyMapper)
        .setQueryKeyMapper(unstable_queryKeyMapper)
        .setAbortKeyMapper(unstable_abortKeyMapper);
    });

    it.each([
      ["cache", (callback: (request: RequestInstance) => string) => client.setCacheKeyMapper(callback)],
      ["query", (callback: (request: RequestInstance) => string) => client.setQueryKeyMapper(callback)],
      ["abort", (callback: (request: RequestInstance) => string) => client.setAbortKeyMapper(callback)],
    ])("should change the key when the %s key mapper gives another key for equal values", (_, setMapper) => {
      const request = create();
      const before = getUpdateKey(request.setParams({ userId: 1 }));

      setMapper(() => "mapped");

      expect(getUpdateKey(request.setParams({ userId: 1 }))).not.toBe(before);
    });
  });
});
