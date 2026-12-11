import { createClient } from "client";
import type { ResponseEventDetailsType } from "managers";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });
const succeed = () => ({ data: { id: 1 }, status: 200 });

describe("Dispatcher [ Final response ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.appManager.setOnline(true);
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  const collectDetails = () => {
    const details: ResponseEventDetailsType[] = [];
    client.requestManager.events.onResponse(({ details: item }) => details.push(item));
    return details;
  };

  describe("When the request is retried", () => {
    it("should mark only the last attempt as final", async () => {
      const details = collectDetails();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime: 10 })
        .setMock(fail(500));

      await getUser.send();

      expect(details.map((item) => item.isFinal)).toStrictEqual([false, true]);
    });

    it("should mark a successful retry as final", async () => {
      const details = collectDetails();
      const server = vi.fn().mockImplementationOnce(fail(500)).mockImplementationOnce(succeed);
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 2, retryTime: 10 })
        .setMock(server);

      await getUser.send();

      expect(details.map((item) => item.isFinal)).toStrictEqual([false, true]);
    });
  });

  describe("When the request ends at once", () => {
    it("should mark a success as final", async () => {
      const details = collectDetails();
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" }).setMock(succeed);

      await getUser.send();

      expect(details.map((item) => item.isFinal)).toStrictEqual([true]);
    });

    it("should mark an aborted request as final", async () => {
      const details = collectDetails();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users" })
        .setMock(succeed, { requestTime: 1_000 });

      const response = getUser.send();
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      getUser.abort();
      await response;

      expect(details).toHaveLength(1);
      expect(details[0]).toMatchObject({ isCanceled: true, isFinal: true });
    });
  });

  describe("When the request is kept in the queue", () => {
    it("should not mark a failure of an offline request as final while the network is gone", async () => {
      const details = collectDetails();
      const server = vi
        .fn()
        .mockImplementationOnce(() => {
          // The network drops while the server answers
          client.appManager.setOnline(false);
          return fail(500)();
        })
        .mockImplementationOnce(() => ({ data: { id: 1 }, status: 200 }));
      const saveUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", method: "POST", offline: true })
        .setMock(server);

      const response = saveUser.send();
      await vi.waitFor(() => expect(details).toHaveLength(1));

      expect(details.map((item) => item.isFinal)).toStrictEqual([false]);
      client.appManager.setOnline(true);
      await response;
      expect(details.map((item) => item.isFinal)).toStrictEqual([false, true]);
    });

    it("should mark a failure of a request which is not kept offline as final", async () => {
      const details = collectDetails();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", offline: false })
        .setMock(fail(500), { requestTime: 10 });

      const response = getUser.send();
      await new Promise((resolve) => {
        setTimeout(resolve, 2);
      });
      client.appManager.setOnline(false);
      await response;

      expect(details.map((item) => item.isFinal)).toStrictEqual([true]);
    });

    it("should not mark a request canceled by stopping its queue as final", async () => {
      const details = collectDetails();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users" })
        .setMock(succeed, { requestTime: 1_000 });

      getUser.send();
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      client.fetchDispatcher.stop(getUser.queryKey);
      await vi.waitFor(() => expect(details).toHaveLength(1));

      expect(details[0]).toMatchObject({ isCanceled: true, isFinal: false });
    });
  });

  describe("When listening for failed requests", () => {
    it("should report a failure once, after the last attempt", async () => {
      const onRequestFailed = vi.fn();
      client.requestManager.events.onRequestFailed(onRequestFailed);
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 2, retryTime: 10 })
        .setMock(fail(500));

      await getUser.send();

      expect(onRequestFailed).toHaveBeenCalledOnce();
      expect(onRequestFailed.mock.calls[0][0]).toMatchObject({
        response: { error: { message: "HTTP 500" } },
        details: { retries: 2, isFinal: true },
      });
    });

    it("should report the failure by the queue and by the request id", async () => {
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" }).setMock(fail(400));
      const byQueue = vi.fn();
      const byId = vi.fn();
      client.requestManager.events.onRequestFailedByQueue(getUser.queryKey, byQueue);

      await getUser.send({
        onBeforeSent: ({ requestId }) => {
          client.requestManager.events.onRequestFailedById(requestId, byId);
        },
      });

      expect(byQueue).toHaveBeenCalledOnce();
      expect(byId).toHaveBeenCalledOnce();
    });

    it("should not report successes, retried attempts or aborts", async () => {
      const onRequestFailed = vi.fn();
      client.requestManager.events.onRequestFailed(onRequestFailed);
      const server = vi.fn().mockImplementationOnce(fail(500)).mockImplementationOnce(succeed);
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime: 10 })
        .setMock(server);
      const slow = client
        .createRequest<{ response: User }>()({ endpoint: "/slow" })
        .setMock(succeed, { requestTime: 1_000 });

      await getUser.send();
      const aborted = slow.send();
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
      slow.abort();
      await aborted;

      expect(onRequestFailed).not.toHaveBeenCalled();
    });
  });
});
