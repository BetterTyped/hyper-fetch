import { sleep } from "@hyper-fetch/testing";
import type { CacheAsyncStorageType, CacheValueType } from "cache";
import { Client } from "client";
import { httpExtra } from "http-adapter";

import { createCache, createLazyCacheAdapter } from "../../utils";

describe("Cache [ Lazy Storage ]", () => {
  const staleTime = 10_000;
  const version = "test";
  const cacheKey = "1";
  const cacheData: CacheValueType = {
    data: null,
    error: null,
    status: 200,
    success: true,
    extra: httpExtra,
    retries: 0,
    addedTimestamp: Date.now(),
    requestTimestamp: Date.now(),
    responseTimestamp: Date.now(),
    triggerTimestamp: Date.now(),
    isCanceled: false,
    isOffline: false,
    willRetry: false,
    cached: true,
    staleTime,
    version,
    cacheTime: Infinity,
    cacheKey,
    scope: null,
  };

  const lazyStorage = new Map();
  const spy = vi.fn();

  let client = new Client({ url: "shared-base-url" });
  let request = client.createRequest()({ endpoint: "shared-endpoint", cacheKey });
  let cache = createCache(client, {
    lazyStorage: createLazyCacheAdapter(lazyStorage),
    version,
  });

  beforeEach(() => {
    lazyStorage.clear();
    client = new Client({ url: "shared-base-url" });
    request = client.createRequest()({ endpoint: "shared-endpoint", cacheKey });
    cache = createCache(client, {
      lazyStorage: createLazyCacheAdapter(lazyStorage),
      version,
    });
    vi.resetAllMocks();
  });

  describe("when using lazy storage", () => {
    it("should not crash when lazy storage is not set", async () => {
      const newClient = new Client({ url: "shared-base-url" });

      await expect(newClient.cache.getLazyKeys()).resolves.not.toThrow();
      await expect(newClient.cache.getAllKeys()).resolves.not.toThrow();
    });
  });
  describe("when using lazy storage", () => {
    it("should new data to lazy storage", async () => {
      cache.events.onDataByKey(cacheKey, spy);
      await cache.set(request, cacheData);
      await sleep(10);
      const data = cache.get(cacheKey);
      await sleep(50);
      expect(data).toBeDefined();
      expect(spy).toHaveBeenCalledTimes(1);
    });
    it("should lazy load data", async () => {
      await cache.options?.lazyStorage?.set(cacheKey, cacheData);
      cache.events.onDataByKey(cacheKey, spy);
      const data = cache.get(cacheKey);
      await sleep(50);
      expect(data).not.toBeDefined();
      expect(spy).toHaveBeenCalledTimes(1);
    });
    it("should emit lazy data saved without a cacheKey under its storage key", async () => {
      // Entries persisted by older versions do not carry their cacheKey
      const { cacheKey: omittedCacheKey, ...legacyData } = cacheData;
      lazyStorage.set(omittedCacheKey, legacyData);
      cache.events.onDataByKey(cacheKey, spy);

      const data = await cache.getLazyResource(cacheKey);

      expect(data).toStrictEqual(legacyData);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ cacheKey, cached: true }));
    });
    it("should not emit stale data", async () => {
      await cache.options?.lazyStorage?.set(cacheKey, { ...cacheData, responseTimestamp: Date.now() - staleTime });
      cache.events.onDataByKey(cacheKey, spy);
      const data = cache.get(cacheKey);
      await sleep(50);
      expect(data).not.toBeDefined();
      expect(spy).toHaveBeenCalledTimes(0);
    });
    it("should remove data when version change", async () => {
      await cache.options?.lazyStorage?.set(cacheKey, {
        ...cacheData,
        version: "old-key",
      });

      const deleteSpy = vi.spyOn(cache.options?.lazyStorage as CacheAsyncStorageType, "delete");
      cache.events.onDataByKey(cacheKey, spy);
      const data = cache.get(cacheKey);
      await sleep(50);
      expect(data).not.toBeDefined();
      expect(spy).toHaveBeenCalledTimes(0);
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });
    it("should delete lazy storage data", async () => {
      await cache.options?.lazyStorage?.set(cacheKey, cacheData);
      await cache.delete(cacheKey);
      await sleep(50);
      expect(await cache.options?.lazyStorage?.get(cacheKey)).not.toBeDefined();
    });
    it("should get keys from lazy storage and sync storage", async () => {
      const otherKey = "otherKey";
      await cache.options?.lazyStorage?.set(cacheKey, cacheData);
      await cache.storage.set(otherKey, cacheData);
      const keys = await cache.getAllKeys();
      await sleep(50);
      expect(keys).toStrictEqual([cacheKey, otherKey]);
    });
    it("should allow to get lazy cache keys", async () => {
      const mockLazyKeys = ["lazy1", "lazy2", "lazy3"];
      cache.lazyStorage = {
        keys: vi.fn().mockResolvedValue(mockLazyKeys),
        get: vi.fn(),
        set: vi.fn(),
        delete: vi.fn(),
      };

      const lazyKeys = await cache.getLazyKeys();

      expect(cache.lazyStorage.keys).toHaveBeenCalled();
      expect(lazyKeys).toEqual(mockLazyKeys);
    });
  });
});
