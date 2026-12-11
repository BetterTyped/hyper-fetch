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

describe("Dispatcher [ Waiting retries ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.appManager.setOnline(true);
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  const createWaiting = (server = vi.fn(fail(500)), retry = 1) =>
    client.createRequest<{ response: User }>()({ endpoint: "/users", retry, retryTime: 60_000 }).setMock(server);

  describe("When the app goes back online", () => {
    it("should send a waiting retry right away", async () => {
      const server = vi.fn(fail(500));
      const getUser = createWaiting(server);

      getUser.send();
      await nextRetry(client);
      client.appManager.setOnline(false);
      client.appManager.setOnline(true);

      await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(2), { timeout: 1_000 });
    });

    it("should keep the number of used attempts", async () => {
      const server = vi.fn(fail(500));
      const getUser = createWaiting(server, 2);
      const response = getUser.send();
      await nextRetry(client);

      const retried = nextRetry(client);
      client.appManager.setOnline(false);
      client.appManager.setOnline(true);
      await retried;
      client.appManager.setOnline(false);
      client.appManager.setOnline(true);

      const { error } = await response;
      expect(error).toStrictEqual({ message: "HTTP 500" });
      expect(server).toHaveBeenCalledTimes(3);
    });

    it("should leave a paused request waiting", async () => {
      const server = vi.fn(fail(500));
      const getUser = createWaiting(server);
      let requestId = "";

      getUser.send({ onBeforeSent: (data) => (requestId = data.requestId) });
      await nextRetry(client);
      client.fetchDispatcher.stopRequest(getUser.queryKey, requestId);
      client.appManager.setOnline(false);
      client.appManager.setOnline(true);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(server).toHaveBeenCalledOnce();
    });

    it("should leave a request of a stopped queue waiting", async () => {
      const server = vi.fn(fail(500));
      const getUser = createWaiting(server);

      getUser.send();
      await nextRetry(client);
      client.fetchDispatcher.stop(getUser.queryKey);
      client.appManager.setOnline(false);
      client.appManager.setOnline(true);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(server).toHaveBeenCalledOnce();
    });
  });

  describe("When the app gets the focus back", () => {
    it("should send a waiting retry right away", async () => {
      const server = vi.fn(fail(500));
      const getUser = createWaiting(server);

      getUser.send();
      await nextRetry(client);
      client.appManager.setFocused(false);
      client.appManager.setFocused(true);

      await vi.waitFor(() => expect(server).toHaveBeenCalledTimes(2), { timeout: 1_000 });
    });

    it("should not send anything when nothing waits for a retry", async () => {
      const server = vi.fn(() => ({ data: { id: 1 }, status: 200 }));
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" }).setMock(server);

      await getUser.send();
      client.appManager.setFocused(false);
      client.appManager.setFocused(true);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(server).toHaveBeenCalledOnce();
    });
  });
});
