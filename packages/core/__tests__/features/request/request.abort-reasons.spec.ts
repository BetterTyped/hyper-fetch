import { AbortError } from "adapter";
import type { ClientInstance } from "client";
import { createClient } from "client";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });

/** Resolves when the next failed attempt schedules its retry */
const nextRetry = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRetry(() => {
      unmount();
      resolve();
    });
  });

/** Resolves when the next request goes out */
const nextRequestStart = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRequestStart(() => {
      unmount();
      resolve();
    });
  });

class SessionEndedError extends Error {}

describe("Request [ Abort reasons and queued requests ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  const createRetried = (server = vi.fn(fail(500)), retryTime = 100) =>
    client.createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime }).setMock(server);

  describe("When a request waits for its retry", () => {
    it("should cancel the scheduled retry on request.abort()", async () => {
      const server = vi.fn(fail(500));
      const getUser = createRetried(server);

      const response = getUser.send();
      await nextRetry(client);
      getUser.abort();

      expect((await response).error).toBeInstanceOf(AbortError);
      await new Promise((resolve) => {
        setTimeout(resolve, 150);
      });
      expect(server).toHaveBeenCalledTimes(1);
    });

    it("should cancel the scheduled retry on abortByKey", async () => {
      const server = vi.fn(fail(500));
      const getUser = createRetried(server);

      const response = getUser.send();
      await nextRetry(client);
      client.requestManager.abortByKey(getUser.abortKey);

      expect((await response).error).toBeInstanceOf(AbortError);
      expect(server).toHaveBeenCalledTimes(1);
    });

    it("should cancel the scheduled retry on abortByRequestId", async () => {
      const server = vi.fn(fail(500));
      const getUser = createRetried(server);
      let requestId = "";

      const response = getUser.send({ onBeforeSent: (data) => (requestId = data.requestId) });
      await nextRetry(client);
      client.requestManager.abortByRequestId(getUser.abortKey, requestId);

      expect((await response).error).toBeInstanceOf(AbortError);
      expect(server).toHaveBeenCalledTimes(1);
    });

    it("should cancel the scheduled retry on abortAll", async () => {
      const server = vi.fn(fail(500));
      const getUser = createRetried(server);

      const response = getUser.send();
      await nextRetry(client);
      client.requestManager.abortAll();

      expect((await response).error).toBeInstanceOf(AbortError);
      expect(server).toHaveBeenCalledTimes(1);
    });

    it("should report the abort as a canceled response and leave the queue", async () => {
      const getUser = createRetried();
      const onAbort = vi.fn();
      const onResponse = vi.fn();
      client.requestManager.events.onAbort(onAbort);

      getUser.send();
      await nextRetry(client);
      client.requestManager.events.onResponse(onResponse);
      getUser.abort("leaving");

      expect(onAbort).toHaveBeenCalledWith(expect.objectContaining({ reason: "leaving" }));
      expect(onResponse).toHaveBeenCalledOnce();
      expect(onResponse.mock.calls[0][0].details).toMatchObject({ isCanceled: true, willRetry: false, retries: 1 });
      expect(client.fetchDispatcher.getQueue(getUser.queryKey).requests).toHaveLength(0);
    });

    it("should leave other abort keys alone", async () => {
      const server = vi.fn(fail(500));
      const getUser = createRetried(server, 10);
      const other = client.createRequest<{ response: User }>()({ endpoint: "/other" });

      const response = getUser.send();
      await nextRetry(client);
      other.abort();

      expect((await response).error).toStrictEqual({ message: "HTTP 500" });
      expect(server).toHaveBeenCalledTimes(2);
    });

    it("should leave a paused request alone", async () => {
      const getUser = createRetried(vi.fn(fail(500)), 60_000);
      let requestId = "";

      getUser.send({ onBeforeSent: (data) => (requestId = data.requestId) });
      await nextRetry(client);
      client.fetchDispatcher.stopRequest(getUser.queryKey, requestId);
      getUser.abort();

      expect(client.fetchDispatcher.getQueue(getUser.queryKey).requests).toHaveLength(1);
    });
  });

  describe("When a request waits for its turn or the network", () => {
    it("should cancel a request waiting for the network", async () => {
      const server = vi.fn(() => ({ data: { id: 1 }, status: 200 }));
      const saveUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", method: "POST", offline: true })
        .setMock(server);
      client.appManager.setOnline(false);

      const response = saveUser.send();
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      saveUser.abort();
      client.appManager.setOnline(true);

      expect((await response).error).toBeInstanceOf(AbortError);
      expect(server).not.toHaveBeenCalled();
    });
  });

  describe("When an abort gets a reason", () => {
    it("should keep the reason of an aborted signal as the cause of the AbortError", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users" })
        .setMock(() => ({ data: { id: 1 }, status: 200 }), { requestTime: 1_000 });
      const controller = new AbortController();

      const response = getUser.send({ signal: controller.signal });
      await nextRequestStart(client);
      controller.abort(new SessionEndedError());

      const { error } = await response;
      expect(error).toBeInstanceOf(AbortError);
      expect((error as Error).cause).toBeInstanceOf(SessionEndedError);
    });

    it("should keep the reason of request.abort(reason) for a request in flight", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users" })
        .setMock(() => ({ data: { id: 1 }, status: 200 }), { requestTime: 1_000 });
      const onAbort = vi.fn();
      client.requestManager.events.onAbort(onAbort);
      const reason = new SessionEndedError();

      const response = getUser.send();
      await nextRequestStart(client);
      getUser.abort(reason);

      expect(((await response).error as Error).cause).toBe(reason);
      expect(onAbort).toHaveBeenCalledWith(expect.objectContaining({ reason }));
    });

    it("should keep the reason of abortAll(reason) for a waiting retry", async () => {
      const getUser = createRetried();
      const reason = new SessionEndedError();

      const response = getUser.send();
      await nextRetry(client);
      client.requestManager.abortAll(reason);

      expect(((await response).error as Error).cause).toBe(reason);
    });

    it("should keep the reason of a signal aborted before the call", async () => {
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" });
      const controller = new AbortController();
      controller.abort("gone");

      const { error } = await getUser.send({ signal: controller.signal });

      expect((error as Error).cause).toBe("gone");
    });

    it("should give no cause when the abort has no reason", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users" })
        .setMock(() => ({ data: { id: 1 }, status: 200 }), { requestTime: 1_000 });
      const controller = new AbortController();

      const response = getUser.send({ signal: controller.signal });
      await nextRequestStart(client);
      controller.abort();

      const { error } = await response;
      expect(error).toBeInstanceOf(AbortError);
      expect((error as Error).cause).toBeUndefined();
    });
  });

  describe("When an error only looks like an abort", () => {
    it("should retry a server error whose message happens to be 'Request aborted'", async () => {
      const server = vi.fn(() => ({ error: new Error("Request aborted"), status: 500 }));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime: 10 })
        .setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledTimes(2);
    });
  });
});
