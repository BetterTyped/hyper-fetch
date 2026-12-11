import { createHttpMockingServer } from "@hyper-fetch/testing";
import { createClient } from "client";
import type { RequestModel } from "request";
import { Request } from "request";
import { createSdk } from "sdk";

const { resetMocks, startServer, stopServer, mockRequest } = createHttpMockingServer();

type Schema = {
  users: {
    $userId: {
      $get: RequestModel<{ response: { id: number }; endpoint: "/users/:userId" }>;
    };
  };
};

/**
 * The methods of a request are shared by every request and bound to one the first time they are read from it. What an
 * application can do with them is what it could do when every request created its own: call them detached, compare
 * them, replace them and spy on them.
 */
describe("Request [ Methods ]", () => {
  let client = createClient({ url: "http://methods" });
  let request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });

  beforeAll(() => {
    startServer();
  });

  beforeEach(() => {
    resetMocks();
    vi.restoreAllMocks();
    client = createClient({ url: "http://methods" });
    request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });
  });

  afterAll(() => {
    stopServer();
  });

  describe("when a method is read off the request", () => {
    it("should clone the request it was read from", () => {
      const { setParams, setHeaders } = request;
      const { setQueryParams } = client.createRequest<{ response: { id: number }; queryParams: { page: number } }>()({
        endpoint: "/users",
      });

      const withParams = setParams({ userId: 1 });
      const withHeaders = setHeaders({ "X-Test": "1" });
      const withQuery = setQueryParams({ page: 2 });

      expect(withParams.params).toStrictEqual({ userId: 1 });
      expect(withParams.endpoint).toBe("/users/1");
      expect(withHeaders.headers).toStrictEqual({ "X-Test": "1" });
      expect(withQuery.queryParams).toStrictEqual({ page: 2 });
      expect(request.params).toBeUndefined();
    });

    it("should send the request it was read from", async () => {
      const withParams = request.setParams({ userId: 1 });
      mockRequest(withParams, { data: { id: 1 } });
      const { send } = withParams;

      const response = await send();

      expect(response.data).toStrictEqual({ id: 1 });
    });

    it("should run the other methods on the request they were read from", async () => {
      const withParams = request.setParams({ userId: 1 });
      const { setMock, exec, dehydrate, abort } = withParams;

      setMock(() => ({ data: { id: 7 }, status: 200, extra: { headers: {} } }));
      const response = await exec();

      expect(response.data).toStrictEqual({ id: 7 });
      expect(withParams.isMockerEnabled).toBeTrue();
      expect(request.isMockerEnabled).toBeFalse();
      expect(dehydrate()).toBeUndefined();
      expect(abort().params).toStrictEqual({ userId: 1 });
    });
  });

  describe("when a method is read twice", () => {
    it("should give the same function", () => {
      // Hooks and effects of the user depend on it, as `useEffect(..., [request.send])`
      expect(request.send).toBe(request.send);
      expect(request.setParams).toBe(request.setParams);
    });

    it("should give another function for another request and for a clone", () => {
      const other = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });
      const clone = request.clone();

      expect(request.send).not.toBe(other.send);
      expect(request.send).not.toBe(clone.send);
    });
  });

  describe("when a method is assigned", () => {
    it("should replace it on that request only", async () => {
      const send = vi.fn().mockResolvedValue({ data: null });
      const other = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });

      request.send = send;
      await request.send({ params: { userId: 1 } });

      expect(send).toHaveBeenCalledTimes(1);
      expect(request.send).toBe(send);
      expect(other.send).not.toBe(send);
    });
  });

  describe("when a method is spied on", () => {
    it("should observe the calls on the request and call through to it", async () => {
      const withParams = request.setParams({ userId: 1 });
      mockRequest(withParams, { data: { id: 1 } });
      const spy = vi.spyOn(withParams, "send");

      const response = await withParams.send();

      expect(response.data).toStrictEqual({ id: 1 });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it("should observe the calls of every request when spied on the prototype", () => {
      const spy = vi.spyOn(Request.prototype, "setParams");
      const other = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });

      const withParams = request.setParams({ userId: 1 });
      other.setParams({ userId: 2 });

      expect(withParams.params).toStrictEqual({ userId: 1 });
      expect(spy).toHaveBeenCalledTimes(2);
    });
  });

  describe("when a method is read off an SDK request", () => {
    it("should run on the request of the SDK", async () => {
      const sdk = createSdk<typeof client, Schema>(client);
      const { setParams } = sdk.users.$userId.$get;
      const withParams = setParams({ userId: 3 });
      mockRequest(withParams, { data: { id: 3 } });

      const { send } = withParams;
      const response = await send();

      expect(withParams.endpoint).toBe("/users/3");
      expect(response.data).toStrictEqual({ id: 3 });
    });
  });
});
