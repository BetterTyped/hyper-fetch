import type { Client } from "client";
import { createClient } from "client";
import type { HttpAdapterType } from "http-adapter";
import type { RequestInstance, RequestModel } from "request";
import { createSdk } from "sdk";

type User = { id: number; name: string };
type TestClient = Client<Error, HttpAdapterType>;

/**
 * A request made from another one by changing only its params, query params or payload is its variant, and remembers
 * the request it was made from in `unstable_origin`. Everything else about the two is the same, so two variants can
 * be told apart by their origin and those three values, without serializing them whole - the hooks do that on every
 * render. Every other change makes a request with no origin: one which variants can be made from.
 */
describe("Request [ Variants ]", () => {
  const client = createClient<{ error: Error }>({ url: "http://variants.test" });

  const create = () => {
    return client.createRequest<{
      response: User;
      payload: { name: string };
      queryParams: { page?: number; search?: string };
    }>()({ endpoint: "/users/:userId", method: "POST" });
  };
  type TestRequest = ReturnType<typeof create>;

  /** Changes of the values only */
  const valueSetters: [string, (request: TestRequest) => RequestInstance][] = [
    ["setParams", (request) => request.setParams({ userId: 1 })],
    ["setQueryParams", (request) => request.setQueryParams({ page: 1 })],
    ["setPayload", (request) => request.setPayload({ name: "Maciej" })],
    ["clone with params", (request) => request.clone({ params: { userId: 1 } })],
    [
      "clone with all three",
      (request) => request.clone({ params: { userId: 1 }, queryParams: { page: 1 }, payload: { name: "Maciej" } }),
    ],
  ];

  /** Everything else which gives a new request */
  const otherSetters: [string, (request: TestRequest) => RequestInstance][] = [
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
    ["setPayloadMapper", (request) => request.setPayloadMapper((payload) => payload)],
    ["setRequestMapper", (request) => request.setRequestMapper((mapped) => mapped)],
    ["setResponseMapper", (request) => request.setResponseMapper((response) => response)],
    ["clone without options", (request) => request.clone()],
    ["clone with empty options", (request) => request.clone({})],
    ["clone with values and something else", (request) => request.clone({ params: { userId: 1 }, retry: 1 })],
    ["abort", (request) => request.abort()],
  ];

  describe("When only the values of a request change", () => {
    it("should have no origin when the client creates it", () => {
      expect(create().unstable_origin).toBeUndefined();
    });

    it.each(valueSetters)("should remember the request it was made from: %s", (_, change) => {
      const request = create();

      expect(change(request).unstable_origin).toBe(request);
    });

    it("should remember the first request through a chain of such changes", () => {
      const request = create();

      const variant = request
        .setParams({ userId: 1 })
        .setQueryParams({ page: 1 })
        .setPayload({ name: "Maciej" })
        .setParams({ userId: 2 });

      expect(variant.unstable_origin).toBe(request);
    });

    it("should not put the origin into the serialized request", () => {
      const variant = create().setParams({ userId: 1 });

      expect(Object.keys(variant.toJSON())).not.toContain("unstable_origin");
      expect(JSON.stringify(variant)).toBe(JSON.stringify(variant.toJSON()));
    });

    it("should have the field on every request, as the other optional fields", () => {
      expect(Object.getOwnPropertyNames(create())).toContain("unstable_origin");
    });
  });

  describe("When something else changes", () => {
    it.each(otherSetters)("should give a request with no origin: %s", (_, change) => {
      const request = create();

      expect(change(request).unstable_origin).toBeUndefined();
      expect(change(request.setParams({ userId: 1 }) as unknown as TestRequest).unstable_origin).toBeUndefined();
    });

    it.each(otherSetters)("should be the origin of the variants made from it: %s", (_, change) => {
      const changed = change(create().setParams({ userId: 1 }) as unknown as TestRequest) as TestRequest;

      const variant = changed.setParams({ userId: 2 }).setQueryParams({ page: 2 });

      expect(variant.unstable_origin).toBe(changed);
    });

    it("should keep the origin when the mock is set in place", () => {
      const request = create();
      const variant = request.setParams({ userId: 1 });

      variant.setMock(() => ({ data: { id: 1, name: "Maciej" }, status: 200 }));

      expect(variant.unstable_origin).toBe(request);
    });
  });

  /**
   * What the hooks rely on: two variants serialize to the same request exactly when their origins do and their
   * values are equal - however the values got there.
   */
  describe("When two variants have equal origins and equal values", () => {
    const origins: [string, (request: TestRequest) => RequestInstance][] = [
      ["a new request", (request) => request],
      ...otherSetters,
    ];

    it.each(origins)("should serialize to the same request: %s", (_, change) => {
      const first = change(create()) as TestRequest;
      const second = change(create()) as TestRequest;
      expect(first.toJSON()).toStrictEqual(second.toJSON());

      const one = first.setParams({ userId: 1 }).setQueryParams({ page: 1 }).setPayload({ name: "Maciej" });
      const other = second
        .setPayload({ name: "Kacper" })
        .setQueryParams({ search: "name" })
        .setPayload({ name: "Maciej" })
        .setParams({ userId: 7 })
        .setQueryParams({ page: 1 })
        .setParams({ userId: 1 });

      expect(one.toJSON()).toStrictEqual(other.toJSON());
      expect([one.params, one.queryParams, one.payload]).toStrictEqual([
        other.params,
        other.queryParams,
        other.payload,
      ]);
    });
  });

  describe("When the request comes from the SDK", () => {
    type Schema = {
      users: {
        $get: RequestModel<{ response: User[]; endpoint: "/users" }>;
        $userId: {
          $get: RequestModel<{ response: User; endpoint: "/users/:userId" }>;
        };
      };
    };

    it("should have no origin on a leaf, and not a deeper path", () => {
      const sdk = createSdk<TestClient, Schema>(client);

      expect(sdk.users.$get.unstable_origin).toBeUndefined();
    });

    it("should not hand a deeper path as the origin when a transpiler drops the field", () => {
      const originalCreateRequest = client.createRequest.bind(client);
      const droppingClient = createClient<{ error: Error }>({ url: "http://variants.test" });
      droppingClient.createRequest = (() => (options: { endpoint: string; method?: string }) => {
        const request = originalCreateRequest()(options as never);
        delete (request as unknown as Record<string, unknown>).unstable_origin;
        return request;
      }) as typeof droppingClient.createRequest;
      const sdk = createSdk<TestClient, Schema>(droppingClient);

      expect(sdk.users.$get.unstable_origin).toBeUndefined();
    });

    it("should remember the request of the leaf in its variants", () => {
      const sdk = createSdk<TestClient, Schema>(client);

      const variant = sdk.users.$userId.$get.setParams({ userId: 1 });

      expect(variant.unstable_origin?.endpoint).toBe("/users/:userId");
      expect(variant.unstable_origin?.unstable_origin).toBeUndefined();
    });
  });
});
