import { waitFor } from "@testing-library/dom";
import type { CacheValueType } from "cache";
import { Client, Time, httpExtra, scopeKey } from "index";

import { createCache, createLazyCacheAdapter } from "../../utils";

describe("Cache [ Garbage Collector ]", () => {
  const cacheKey = "test";
  const staleTime = 30_000;
  const version = "test";
  const cacheTime = 10_000;
  const cacheData: CacheValueType = {
    data: null,
    error: null,
    status: 200,
    success: true,
    extra: httpExtra,
    retries: 0,
    requestTimestamp: Date.now(),
    responseTimestamp: Date.now(),
    addedTimestamp: Date.now(),
    triggerTimestamp: Date.now(),
    isCanceled: false,
    isOffline: false,
    willRetry: false,
    cached: true,
    staleTime,
    version,
    cacheTime,
    cacheKey,
    scope: null,
  };

  let client = new Client({ url: "shared-base-url" });
  let request = client.createRequest()({ endpoint: "shared-endpoint", cacheKey, staleTime, cacheTime });
  let cache = createCache(client, {
    version,
  });

  beforeEach(async () => {
    client = new Client({ url: "shared-base-url" });
    request = client.createRequest()({ endpoint: "shared-endpoint", cacheKey, staleTime, cacheTime });
    cache = createCache(client, {
      version,
    });
    vi.resetAllMocks();
    vi.clearAllMocks();

    cacheData.requestTimestamp = Date.now();
    cacheData.responseTimestamp = Date.now();
    cacheData.addedTimestamp = Date.now();
    cacheData.triggerTimestamp = Date.now();
  });

  describe("when garbage collector is triggered", () => {
    it("should not schedule garbage collector for non existing key", async () => {
      cache.scheduleGarbageCollector(cacheKey);
      expect([...cache.garbageCollectors.keys()]).toHaveLength(0);
    });
    it("should garbage collect data from sync storage", async () => {
      cache.set(request.setCacheTime(10), cacheData);
      await waitFor(() => {
        expect(cache.get(cacheKey)).not.toBeDefined();
      });
    });
    it("should garbage collect data from lazy storage", async () => {
      cache.set(request, cacheData);
      cache.scheduleGarbageCollector(request.cacheKey);

      await waitFor(async () => {
        expect(await cache.options?.lazyStorage?.get(cacheKey)).not.toBeDefined();
      });
    });
    it("should schedule garbage collection on mount", async () => {
      const storage = new Map().set("cacheKey", cacheData);

      const cacheInstance = createCache(new Client({ url: "shared-base-url" }), {
        storage,
        version,
      });
      expect([...cacheInstance.garbageCollectors.keys()]).toHaveLength(1);
    });
    it("should not schedule lazy storage garbage collection on mount", async () => {
      const lazyStorage = new Map<string, CacheValueType>();
      lazyStorage.set(cacheKey, cacheData);
      const cacheInstance = createCache(client, {
        lazyStorage: createLazyCacheAdapter(lazyStorage),
        version,
      });

      await waitFor(() => {
        expect([...cacheInstance.garbageCollectors.keys()]).toHaveLength(0);
      });
    });
    it("should schedule garbage collection when resource is added", async () => {
      const spy = vi.spyOn(cache, "scheduleGarbageCollector");
      cache.set(request, cacheData);
      expect(spy).toHaveBeenCalledTimes(1);
    });
    it("should remove resource with not matching lazy version", async () => {
      const lazyStorage = new Map<string, CacheValueType>();
      const data = { ...cacheData, cacheTime: Time.MIN };
      lazyStorage.set(request.cacheKey, data);
      const newCache = createCache(client, {
        lazyStorage: createLazyCacheAdapter(lazyStorage),
        version: "new-clear-key",
      });
      const spy = vi.spyOn(lazyStorage, "delete");

      // get to trigger garbage collector
      newCache.get(request.cacheKey);

      await waitFor(() => {
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(cacheKey);
      });
    });
    it("should remove resource with not matching sync version", async () => {
      const syncStorage = new Map<string, CacheValueType>();
      const data = { ...cacheData, cacheTime: Time.MIN };
      syncStorage.set(request.cacheKey, data);
      const newCache = createCache(client, {
        storage: syncStorage,
        version: "new-clear-key",
      });
      const spy = vi.spyOn(syncStorage, "delete");

      // get to trigger garbage collector
      newCache.get(request.cacheKey);

      await waitFor(() => {
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith(cacheKey);
      });
    });
    it("should not schedule garbage collection for Infinity", async () => {
      const storage = new Map();
      storage.set(cacheKey, { ...cacheData, cacheTime: Infinity });
      const cacheInstance = createCache(client, {
        storage,
        version,
      });

      await waitFor(() => {
        expect([...cacheInstance.garbageCollectors.keys()]).toHaveLength(0);
      });
    });
    it("should garbage collect when time left is less than zero", async () => {
      const pastTimestamp = Date.now() - 20_000; // 20 seconds ago
      const staleData = {
        ...cacheData,
        responseTimestamp: pastTimestamp,
        cacheTime: 10_000, // 10 seconds
      };

      cache.set(request, staleData);

      await waitFor(() => {
        expect(cache.get(cacheKey)).not.toBeDefined();
      });
    });
    it("should not schedule garbage collection for null [observed]", async () => {
      const storage = new Map();
      storage.set(cacheKey, { ...cacheData, cacheTime: null });
      const cacheInstance = createCache(client, { storage, version });

      cacheInstance.observe(cacheKey)();

      expect([...cacheInstance.garbageCollectors.keys()]).toHaveLength(0);
      expect(cacheInstance.get(cacheKey)).toBeDefined();
    });
    it("should not schedule garbage collection for null", async () => {
      const storage = new Map();
      storage.set(cacheKey, { ...cacheData, cacheTime: null });
      const cacheInstance = createCache(client, {
        storage,
        version,
      });

      await waitFor(() => {
        expect([...cacheInstance.garbageCollectors.keys()]).toHaveLength(0);
      });
    });
  });
  describe("when the element is observed", () => {
    const time = 1000;
    const observedRequest = () => request.setCacheTime(time);
    const getResponse = (timestamp = Date.now()) => ({
      ...cacheData,
      requestTimestamp: timestamp,
      responseTimestamp: timestamp,
      cacheTime: time,
    });

    beforeEach(() => {
      vi.useFakeTimers();
      client = new Client({ url: "shared-base-url" });
      request = client.createRequest()({ endpoint: "shared-endpoint", cacheKey, staleTime, cacheTime });
      cache = createCache(client, { version });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("should keep the element after its cache time", async () => {
      cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());

      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
      expect([...cache.garbageCollectors.keys()]).toHaveLength(0);
    });
    it("should cancel the collection scheduled before the element got observed", async () => {
      const spy = vi.fn();
      cache.events.onDeleteByKey(cacheKey, spy);
      cache.set(observedRequest(), getResponse());

      cache.observe(cacheKey);
      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
      expect(spy).not.toHaveBeenCalled();
    });
    it("should count the cache time from the moment the last observer stops", async () => {
      const stopFirst = cache.observe(cacheKey);
      const stopSecond = cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());
      await vi.advanceTimersByTimeAsync(time * 5);

      stopFirst();
      await vi.advanceTimersByTimeAsync(time * 5);
      expect(cache.get(cacheKey)).toBeDefined();

      stopSecond();
      await vi.advanceTimersByTimeAsync(time - 1);
      expect(cache.get(cacheKey)).toBeDefined();

      await vi.advanceTimersByTimeAsync(1);
      expect(cache.get(cacheKey)).toBeUndefined();
    });
    it("should count the cache time from the response when it is newer than the last observer", async () => {
      cache.observe(cacheKey)();
      await vi.advanceTimersByTimeAsync(time / 2);
      cache.set(observedRequest(), getResponse());

      await vi.advanceTimersByTimeAsync(time - 1);
      expect(cache.get(cacheKey)).toBeDefined();

      await vi.advanceTimersByTimeAsync(1);
      expect(cache.get(cacheKey)).toBeUndefined();
    });
    it("should stop observing once when the stop function is called many times", async () => {
      const stop = cache.observe(cacheKey);
      cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());

      stop();
      stop();
      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
    });
    it("should not collect the element when the app goes back online", async () => {
      cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());
      client.appManager.setOnline(false);
      await vi.advanceTimersByTimeAsync(time * 5);

      client.appManager.setOnline(true);
      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
    });
    it("should keep observing the element saved again after a deletion", async () => {
      cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());

      cache.delete(cacheKey);
      cache.set(observedRequest(), getResponse());
      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
    });
    it("should keep observing the elements saved after the cache is cleared", async () => {
      cache.observe(cacheKey);
      cache.set(observedRequest(), getResponse());

      await cache.clear();
      cache.set(observedRequest(), getResponse());
      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeDefined();
    });
    it("should observe the elements of each scope separately", async () => {
      const scoped = observedRequest().setScope("user-1");
      const storageKey = scopeKey(cacheKey, "user-1");
      cache.observe(storageKey);
      cache.set(observedRequest(), getResponse());
      cache.set(scoped, getResponse());

      await vi.advanceTimersByTimeAsync(time * 5);

      expect(cache.get(cacheKey)).toBeUndefined();
      expect(cache.get(storageKey)).toBeDefined();
    });
    it("should keep the observed outdated element in the lazy storage", async () => {
      const lazyStorage = new Map<string, CacheValueType>();
      const timestamp = Date.now() - time * 5;
      lazyStorage.set(cacheKey, { ...getResponse(timestamp), staleTime: Infinity });
      const lazyCache = createCache(client, { lazyStorage: createLazyCacheAdapter(lazyStorage), version });

      lazyCache.observe(cacheKey);
      await lazyCache.getLazyResource(cacheKey);

      expect(lazyStorage.get(cacheKey)).toBeDefined();
      expect(lazyCache.get(cacheKey)).toBeDefined();
    });
  });
});
