import { createHttpMockingServer } from "@hyper-fetch/testing";
import { waitFor } from "@testing-library/dom";
import { Client } from "client";
import type { DispatcherAsyncStorageType, QueueDataType } from "dispatcher";
import { Dispatcher } from "dispatcher";
import { AppManager, LoggerManager } from "managers";
import { exponentialBackoff } from "request";

const { resetMocks, startServer, stopServer, mockRequest } = createHttpMockingServer();

/**
 * Async storage like IndexedDB - values are structured clones, so functions and class instances can't be stored, and
 * every operation resolves later
 */
const createLazyStorage = () => {
  const store = new Map<string, QueueDataType>();
  let readGate: Promise<void> = Promise.resolve();
  const later = () =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

  const storage: DispatcherAsyncStorageType = {
    set: async (key, data) => {
      const value = structuredClone(data);
      await later();
      store.set(key, value);
    },
    get: async (key) => {
      await readGate;
      await later();
      return store.get(key) as never;
    },
    keys: async () => {
      await readGate;
      return [...store.keys()];
    },
    delete: async (key) => {
      await later();
      store.delete(key);
    },
  };

  const holdReads = () => {
    let release: VoidFunction = () => undefined;
    readGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  };

  return { storage, store, holdReads };
};

type LazyStorage = ReturnType<typeof createLazyStorage>;

const createAppClient = (lazy: LazyStorage, online = true) =>
  new Client({
    url: "http://lazy-queue.test",
    appManager: () => new AppManager({ initiallyOnline: online }),
    submitDispatcher: () => new Dispatcher({ lazyStorage: lazy.storage }),
  });

const createPostRequest = (client: Client, endpoint = "/users") =>
  client.createRequest<{ response: { id: number }; payload: { name: string } }>()({
    endpoint,
    method: "POST",
    offline: true,
  });

const getPersistedRequests = (lazy: LazyStorage) => [...lazy.store.values()].flatMap((queue) => queue.requests);

describe("Dispatcher [ Lazy storage ]", () => {
  let lazy = createLazyStorage();

  beforeAll(() => {
    startServer();
  });

  beforeEach(() => {
    resetMocks();
    lazy = createLazyStorage();
  });

  afterAll(() => {
    stopServer();
  });

  describe("When the queue changes", () => {
    it("should save the queued requests as serializable data", async () => {
      const client = createAppClient(lazy, false);
      const request = createPostRequest(client)
        .setPayload({ name: "John" })
        .setRetryTime(exponentialBackoff())
        .setResponseMapper((response) => response);

      client.submitDispatcher.add(request);

      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });
      const [persisted] = getPersistedRequests(lazy);
      expect(persisted.request).toMatchObject({ payload: { name: "John" } });
    });

    it("should remove the request once it succeeds", async () => {
      const client = createAppClient(lazy);
      const request = createPostRequest(client).setPayload({ name: "John" });
      mockRequest(request, { data: { id: 1 }, delay: 5 });

      await client.submitDispatcher.add(request);
      await waitFor(() => {
        expect(lazy.store.size).toBe(1);
      });

      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(0);
      });
      expect(client.submitDispatcher.getQueue(request.queryKey).requests).toHaveLength(0);
    });

    it("should remove every queue on clear", async () => {
      const client = createAppClient(lazy, false);
      client.submitDispatcher.add(createPostRequest(client).setPayload({ name: "John" }));
      client.submitDispatcher.add(createPostRequest(client, "/posts").setPayload({ name: "Post" }));
      await waitFor(() => {
        expect(lazy.store.size).toBe(2);
      });

      client.submitDispatcher.clear();

      await waitFor(() => {
        expect(lazy.store.size).toBe(0);
      });
    });
  });

  describe("When the client starts", () => {
    it("should send the requests restored from the lazy storage", async () => {
      const previousClient = createAppClient(lazy, false);
      previousClient.submitDispatcher.add(createPostRequest(previousClient).setPayload({ name: "John" }));
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });

      const client = createAppClient(lazy);
      mockRequest(createPostRequest(client), { data: { id: 1 }, delay: 0 });
      const fetchSpy = vi.spyOn(client.adapter, "fetch");

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });
      expect(fetchSpy.mock.calls[0][0].payload).toStrictEqual({ name: "John" });
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(0);
      });
    });

    it("should keep the requests added before the restore finished", async () => {
      const previousClient = createAppClient(lazy, false);
      previousClient.submitDispatcher.add(createPostRequest(previousClient).setPayload({ name: "Restored" }));
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });

      const release = lazy.holdReads();
      const client = createAppClient(lazy, false);
      client.submitDispatcher.add(createPostRequest(client).setPayload({ name: "New" }));
      release();

      await waitFor(() => {
        const [queue] = client.submitDispatcher.getQueuesKeys().map((key) => client.submitDispatcher.getQueue(key));
        expect(queue.requests.map(({ request }) => request.payload)).toStrictEqual([
          { name: "Restored" },
          { name: "New" },
        ]);
      });
      await waitFor(() => {
        expect(getPersistedRequests(lazy).map(({ request }) => (request as { payload: unknown }).payload)).toStrictEqual(
          [{ name: "Restored" }, { name: "New" }],
        );
      });
    });

    it("should skip the empty persisted queues", async () => {
      const previousClient = createAppClient(lazy, false);
      previousClient.submitDispatcher.add(createPostRequest(previousClient).setPayload({ name: "John" }));
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });
      lazy.store.set("empty-queue", { queryKey: "empty-queue", requests: [], stopped: false });

      const client = createAppClient(lazy, false);

      // Both queues are restored in one go, so the empty one was already handled
      await waitFor(() => {
        expect(client.submitDispatcher.getQueuesKeys()).toHaveLength(1);
      });
      expect(client.submitDispatcher.getQueuesKeys()).not.toContain("empty-queue");
    });

    it("should restore the persisted requests which are still class instances", async () => {
      const client = createAppClient(lazy, false);
      const request = createPostRequest(client).setPayload({ name: "Instance" });
      // An in-memory lazy storage filled by the app itself keeps the request objects as they are
      lazy.store.set(request.queryKey, {
        queryKey: request.queryKey,
        stopped: false,
        requests: [{ requestId: "instance", request, retries: 0, timestamp: 1, stopped: false, resolved: false }],
      });

      const restored = createAppClient(lazy, false);

      await waitFor(() => {
        expect(restored.submitDispatcher.getQueue(request.queryKey).requests).toHaveLength(1);
      });
      expect(restored.submitDispatcher.getQueue(request.queryKey).requests[0].request).toBe(request);
    });

    it("should not add the restored requests twice when the dispatcher is initialized again", async () => {
      const previousClient = createAppClient(lazy, false);
      previousClient.submitDispatcher.add(createPostRequest(previousClient).setPayload({ name: "Restored" }));
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });
      const client = createAppClient(lazy, false);
      await waitFor(() => {
        expect(client.submitDispatcher.getQueuesKeys()).toHaveLength(1);
      });

      client.submitDispatcher.initialize(client);
      // The lazy storage operations run in order, so this one is saved once the second restore is done
      client.submitDispatcher.add(createPostRequest(client).setPayload({ name: "New" }));

      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(2);
      });
      const [queryKey] = client.submitDispatcher.getQueuesKeys();
      expect(client.submitDispatcher.getQueue(queryKey).requests.map(({ request }) => request.payload)).toStrictEqual([
        { name: "Restored" },
        { name: "New" },
      ]);
    });

    it("should keep the restored requests while the app starts offline", async () => {
      const previousClient = createAppClient(lazy, false);
      previousClient.submitDispatcher.add(createPostRequest(previousClient).setPayload({ name: "John" }));
      await waitFor(() => {
        expect(getPersistedRequests(lazy)).toHaveLength(1);
      });

      const client = createAppClient(lazy, false);
      const fetchSpy = vi.spyOn(client.adapter, "fetch");
      await waitFor(() => {
        expect(client.submitDispatcher.getQueuesKeys()).toHaveLength(1);
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      mockRequest(createPostRequest(client), { data: { id: 1 }, delay: 0 });
      client.appManager.setOnline(true);
      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe("When the storage is changed directly", () => {
    it("should write the set and deleted queues through to the lazy storage", async () => {
      const client = createAppClient(lazy, false);
      const { submitDispatcher } = client;
      const request = createPostRequest(client).setPayload({ name: "John" });
      // Queues kept by a persistent sync storage hold their requests as JSON
      const queue: QueueDataType = {
        queryKey: request.queryKey,
        stopped: true,
        requests: [
          { requestId: "serialized", request: request.toJSON(), retries: 0, timestamp: 1, stopped: false, resolved: false },
        ],
      };

      submitDispatcher.storage.set(request.queryKey, queue);

      expect([...submitDispatcher.storage.entries()]).toStrictEqual([[request.queryKey, queue]]);
      await waitFor(() => {
        // Saved as JSON data, which leaves out the undefined fields
        expect(lazy.store.get(request.queryKey)).toEqual(queue);
      });

      submitDispatcher.storage.delete(request.queryKey);

      expect([...submitDispatcher.storage.entries()]).toStrictEqual([]);
      await waitFor(() => {
        expect(lazy.store.size).toBe(0);
      });
    });
  });

  describe("When the lazy storage fails", () => {
    it("should log the failure and still send the request", async () => {
      const failingStorage: DispatcherAsyncStorageType = {
        set: async () => {
          throw new Error("Quota exceeded");
        },
        get: async () => undefined,
        keys: async () => [],
        delete: async () => undefined,
      };
      const logger = vi.fn();
      const client = new Client({
        url: "http://lazy-queue.test",
        submitDispatcher: () => new Dispatcher({ lazyStorage: failingStorage }),
      })
        .setDebug(true)
        .setLogger(() => new LoggerManager({ logger }));
      const request = createPostRequest(client).setPayload({ name: "John" });
      mockRequest(request, { data: { id: 1 }, delay: 0 });

      const response = await request.send();

      expect(response.data).toStrictEqual({ id: 1 });
      await waitFor(() => {
        expect(logger).toHaveBeenCalledWith(
          expect.objectContaining({ level: "error", module: "Dispatcher", title: 'Lazy storage "set" failed' }),
        );
      });
    });
  });
});
