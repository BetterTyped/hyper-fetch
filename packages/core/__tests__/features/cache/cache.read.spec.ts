import { Cache } from "cache";
import type { CacheAsyncStorageType, CacheValueType } from "cache";
import { Client } from "client";

import { createCacheResponse } from "../../utils/fixtures.utils";

/**
 * Reading the cache is the most frequent operation of the library. The lazy storage is asked for the data only when
 * there is one - a cache which keeps everything in the memory answers without starting any asynchronous work.
 */
describe("Cache [ Read ]", () => {
  const createLazyStorage = (): CacheAsyncStorageType => {
    const storage = new Map<string, CacheValueType>();
    return {
      set: async (key, data) => {
        storage.set(key, data);
      },
      get: async (key) => storage.get(key) as any,
      keys: async () => storage.keys(),
      delete: async (key) => {
        storage.delete(key);
      },
    };
  };

  const setup = (lazyStorage?: CacheAsyncStorageType) => {
    const client = new Client({
      url: "shared-base-url",
      mode: "client",
      cache: lazyStorage ? () => new Cache({ lazyStorage }) : undefined,
    });
    const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users" });
    return { client, cache: client.cache, request };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("when the cache has no lazy storage", () => {
    it("should return the data", () => {
      const { cache, request } = setup();
      cache.set(request, createCacheResponse({ id: 1 }));

      expect(cache.get(request.cacheKey)?.data).toStrictEqual({ id: 1 });
    });

    it("should return nothing for a key which was not set", () => {
      const { cache } = setup();

      expect(cache.get("missing")).toBeUndefined();
    });

    it("should not look for a lazy resource", () => {
      const { cache, request } = setup();
      cache.set(request, createCacheResponse({ id: 1 }));
      const getLazyResource = vi.spyOn(cache, "getLazyResource");

      cache.get(request.cacheKey);
      cache.get("missing");

      expect(getLazyResource).not.toHaveBeenCalled();
    });

    it("should not return the data saved by another version of the cache", () => {
      const { cache, request } = setup();
      cache.set(request, createCacheResponse({ id: 1 }));
      cache.storage.set(request.cacheKey, { ...cache.storage.get(request.cacheKey)!, version: "previous" });

      expect(cache.get(request.cacheKey)).toBeUndefined();
    });

    it("should remove the data saved by another version of the cache", async () => {
      const { cache, request } = setup();
      const onDelete = vi.fn();
      cache.set(request, createCacheResponse({ id: 1 }));
      cache.storage.set(request.cacheKey, { ...cache.storage.get(request.cacheKey)!, version: "previous" });
      cache.events.onDeleteByKey(request.cacheKey, onDelete);

      cache.get(request.cacheKey);
      await vi.advanceTimersByTimeAsync(0);

      expect(cache.storage.get(request.cacheKey)).toBeUndefined();
      expect(onDelete).toHaveBeenCalledTimes(1);
    });

    it("should look for the lazy resource once a lazy storage is assigned", () => {
      const { cache, request } = setup();
      cache.set(request, createCacheResponse({ id: 1 }));
      const getLazyResource = vi.spyOn(cache, "getLazyResource");

      cache.lazyStorage = createLazyStorage();
      cache.get(request.cacheKey);

      expect(getLazyResource).toHaveBeenCalledTimes(1);
    });
  });

  describe("when the cache has a lazy storage", () => {
    it("should look for the lazy resource with every read", () => {
      const { cache, request } = setup(createLazyStorage());
      const getLazyResource = vi.spyOn(cache, "getLazyResource");

      cache.get(request.cacheKey);
      cache.get(request.cacheKey);

      expect(getLazyResource).toHaveBeenCalledTimes(2);
      expect(getLazyResource).toHaveBeenCalledWith(request.cacheKey);
    });

    it("should load the data kept only in the lazy storage", async () => {
      const lazyStorage = createLazyStorage();
      const { cache, request } = setup(lazyStorage);
      cache.set(request, createCacheResponse({ id: 1 }));
      await vi.advanceTimersByTimeAsync(0);
      cache.storage.delete(request.cacheKey);

      expect(cache.get(request.cacheKey)).toBeUndefined();
      await vi.advanceTimersByTimeAsync(0);

      expect(cache.get(request.cacheKey)?.data).toStrictEqual({ id: 1 });
    });
  });
});
