import type { CacheValueType } from "cache";
import { getCacheByKey, getCacheEvents, getCacheKey, replaceEqualDeep } from "cache";
import { Client } from "client";
import type { LoggerArgs } from "managers";
import { LoggerManager } from "managers";
import { EventEmitter } from "utils";

import { createCacheErrorResponse, createCacheResponse } from "../../utils/fixtures.utils";

type User = { id: number; name: string; address: { city: string; geo: { lat: string } }; tags: string[] };

const createUser = (id: number, city = "Gwenborough"): User => ({
  id,
  name: `User ${id}`,
  address: { city, geo: { lat: "-37.3159" } },
  tags: ["admin", "editor"],
});

/**
 * A cache write stores one entry and emits it. The work done for it - copying the response, comparing it with the
 * previous data, building the names of the events - is not visible: the entry, the events and the shared references
 * are the same whoever listens and whenever they start.
 */
describe("Cache [ Write ]", () => {
  const setup = () => {
    const client = new Client({ url: "http://localhost" });
    const request = client.createRequest<{ response: User }>()({ endpoint: "/users/1", cacheTime: 60_000 });
    return { client, request, cache: client.cache };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When a response is written", () => {
    it("should store the response with the cache fields after it, in this order", () => {
      const { request, cache } = setup();
      const response = createCacheResponse(createUser(1));

      cache.set(request, response);

      const entry = cache.get(request.cacheKey) as CacheValueType;
      expect(Object.keys(entry)).toStrictEqual([
        ...Object.keys(response),
        "scope",
        "staleTime",
        "version",
        "cacheKey",
        "cacheTime",
        "cached",
      ]);
      expect(entry).toStrictEqual({
        ...response,
        scope: null,
        staleTime: request.staleTime,
        version: cache.version,
        cacheKey: request.cacheKey,
        cacheTime: 60_000,
        cached: true,
      });
    });

    it("should not change the response it was given", () => {
      const { request, cache } = setup();
      const response = createCacheResponse(createUser(1));
      const copy = structuredClone(response);
      cache.set(request, response);

      cache.set(request, response);

      expect(response).toStrictEqual(copy);
      expect(cache.get(request.cacheKey)).not.toBe(response);
    });

    it("should keep the previous data for a failed response without data", () => {
      const { request, cache } = setup();
      const user = createUser(1);
      cache.set(request, createCacheResponse(user));

      cache.set(request, createCacheErrorResponse(new Error("Failed")));

      expect(cache.get(request.cacheKey)?.data).toBe(user);
    });

    it("should keep falsy data of a response", () => {
      const client = new Client({ url: "http://localhost" });
      const request = client.createRequest<{ response: number }>()({ endpoint: "/count" });
      client.cache.set(request, createCacheResponse(5));

      client.cache.set(request, createCacheResponse(0));

      expect(client.cache.get(request.cacheKey)?.data).toBe(0);
    });

    it("should give the plugin the entry it stores and the previous one", () => {
      const { client, request, cache } = setup();
      const changes: { prevData: unknown; newData: unknown }[] = [];
      client.triggerPlugins = vi.fn((hook, data) => {
        if (hook === "onCacheItemChange") {
          const { prevData, newData } = data as { prevData: unknown; newData: unknown };
          changes.push({ prevData, newData });
        }
        return client;
      });

      cache.set(request, createCacheResponse(createUser(1)));
      const first = cache.get(request.cacheKey);
      cache.set(request, createCacheResponse(createUser(1, "Paris")));

      expect(changes).toStrictEqual([
        { prevData: null, newData: first },
        { prevData: first, newData: cache.get(request.cacheKey) },
      ]);
      expect(changes[1].prevData).toBe(first);
      expect(changes[1].newData).toBe(cache.get(request.cacheKey));
    });
  });

  describe("When equal data is written again", () => {
    it("should keep the stored references", () => {
      const { request, cache } = setup();
      cache.set(request, createCacheResponse(createUser(1)));
      const stored = cache.get(request.cacheKey)?.data;

      cache.set(request, createCacheResponse(createUser(1)));

      expect(cache.get(request.cacheKey)?.data).toBe(stored);
    });

    it("should keep the references of the unchanged parts of changed data", () => {
      const { request, cache } = setup();
      cache.set(request, createCacheResponse(createUser(1)));
      const stored = cache.get(request.cacheKey)?.data as User;

      cache.set(request, createCacheResponse(createUser(1, "Paris")));

      const data = cache.get(request.cacheKey)?.data as User;
      expect(data).not.toBe(stored);
      expect(data.address).not.toBe(stored.address);
      expect(data.address.city).toBe("Paris");
      expect(data.address.geo).toBe(stored.address.geo);
      expect(data.tags).toBe(stored.tags);
      expect(data).toStrictEqual(createUser(1, "Paris"));
    });
  });

  describe("When the parts of the data differ", () => {
    it("should share the parts before and after the first difference", () => {
      const prev = { a: { x: 1 }, b: { y: 2 }, c: 3, d: { z: 4 } };
      const next = { a: { x: 1 }, b: { y: 2 }, c: 5, d: { z: 4 } };

      const result = replaceEqualDeep(prev, next);

      expect(result).toStrictEqual(next);
      expect(Object.keys(result)).toStrictEqual(["a", "b", "c", "d"]);
      expect(result).not.toBe(prev);
      expect(result.a).toBe(prev.a);
      expect(result.b).toBe(prev.b);
      expect(result.d).toBe(prev.d);
    });

    it("should share the items before and after the first changed item of an array", () => {
      const prev = [{ id: 1 }, { id: 2 }, { id: 3 }];
      const next = [{ id: 1 }, { id: 9 }, { id: 3 }];

      const result = replaceEqualDeep(prev, next);

      expect(result).toStrictEqual(next);
      expect(Array.isArray(result)).toBeTrue();
      expect(result[0]).toBe(prev[0]);
      expect(result[1]).toStrictEqual({ id: 9 });
      expect(result[2]).toBe(prev[2]);
    });

    it("should return a new object of the shared parts when the previous one had more keys", () => {
      const prev = { a: { x: 1 }, b: { y: 2 }, removed: true };
      const next = { a: { x: 1 }, b: { y: 2 } };

      const result = replaceEqualDeep(prev, next);

      expect(result).toStrictEqual(next);
      expect(result).not.toBe(prev);
      expect(result).not.toBe(next);
      expect(result.a).toBe(prev.a);
      expect(result.b).toBe(prev.b);
    });

    it("should return a new array of the shared items when the previous one was longer", () => {
      const prev = [{ id: 1 }, { id: 2 }, { id: 3 }];
      const next = [{ id: 1 }, { id: 2 }];

      const result = replaceEqualDeep(prev, next);

      expect(result).toStrictEqual(next);
      expect(Array.isArray(result)).toBeTrue();
      expect(result[0]).toBe(prev[0]);
      expect(result[1]).toBe(prev[1]);
    });

    it("should take an array with holes as it is", () => {
      // eslint-disable-next-line no-sparse-arrays
      const next = [1, , 3];
      expect(replaceEqualDeep([1, 2, 3], next)).toBe(next);
      // eslint-disable-next-line no-sparse-arrays
      expect(replaceEqualDeep([1, , 3], [1, 2, 3])).toStrictEqual([1, 2, 3]);
    });

    it("should compare the parts of a circular structure up to the cycle", () => {
      type Node = { id: number; self?: Node; child: { value: number } };
      const prev: Node = { id: 1, child: { value: 1 } };
      prev.self = prev;
      const next: Node = { id: 1, child: { value: 1 } };
      next.self = next;

      const result = replaceEqualDeep(prev, next);

      expect(result).not.toBe(prev);
      expect(result.self).toBe(next);
      expect(result.child).toBe(prev.child);
    });
  });

  describe("When something listens for the cache events", () => {
    it("should emit the stored entry to the listeners added before the write", () => {
      const { request, cache } = setup();
      const all = vi.fn();
      const byKey = vi.fn();
      cache.events.onData(all);
      cache.events.onDataByKey(request.cacheKey, byKey);

      cache.set(request, createCacheResponse(createUser(1)));

      const entry = cache.get(request.cacheKey);
      expect(all).toHaveBeenCalledExactlyOnceWith(entry);
      expect(byKey).toHaveBeenCalledExactlyOnceWith(entry);
    });

    it("should emit the writes which follow to a listener added after a write", () => {
      const { request, cache } = setup();
      cache.set(request, createCacheResponse(createUser(1)));
      const byKey = vi.fn();
      cache.events.onDataByKey(request.cacheKey, byKey);

      cache.set(request, createCacheResponse(createUser(2)));

      expect(byKey).toHaveBeenCalledExactlyOnceWith(cache.get(request.cacheKey));
    });

    it("should stop emitting to a removed listener", () => {
      const { request, cache } = setup();
      const byKey = vi.fn();
      const unmount = cache.events.onDataByKey(request.cacheKey, byKey);
      unmount();

      cache.set(request, createCacheResponse(createUser(1)));

      expect(byKey).not.toHaveBeenCalled();
    });

    it("should pass every event to an observer of the emitter", () => {
      const { request, cache } = setup();
      const emitted: [string, unknown][] = [];
      cache.emitter.onEmit((name, data) => emitted.push([name, data]));

      cache.set(request, createCacheResponse(createUser(1)));
      cache.invalidate(request.cacheKey);
      cache.delete(request.cacheKey);

      expect(emitted.map(([name]) => name)).toStrictEqual([
        getCacheKey(),
        getCacheByKey(request.cacheKey),
        "invalidate",
        `${request.cacheKey}_invalidate`,
        "delete",
        `${request.cacheKey}_delete`,
      ]);
      expect(emitted[0][1]).toStrictEqual(expect.objectContaining({ data: createUser(1), cacheKey: request.cacheKey }));
    });

    it("should call the emit methods of the events, so a spy on one of them sees every write", () => {
      const { request, cache } = setup();
      const spy = vi.spyOn(cache.events, "emitCacheData");

      cache.set(request, createCacheResponse(createUser(1)));

      expect(spy).toHaveBeenCalledExactlyOnceWith(cache.get(request.cacheKey));
    });

    it("should emit to the listeners of an emitter which does not count them", () => {
      const emitter = new EventEmitter();
      const events = getCacheEvents(emitter);
      const spy = vi.fn();
      emitter.on(getCacheByKey("key"), spy);

      events.emitDelete("key");
      events.emitInvalidation("key");

      expect(spy).not.toHaveBeenCalled();
      emitter.on("key_delete", spy);
      events.emitDelete("key");
      expect(spy).toHaveBeenCalledExactlyOnceWith("key");
    });
  });

  describe("When the debug mode is on", () => {
    it("should log the response with the data it leaves in the cache, the same object for every log", () => {
      const { client, request, cache } = setup();
      const logs: LoggerArgs[] = [];
      client.setLogger(() => new LoggerManager({ logger: (log) => logs.push(log), level: "debug" }));
      client.setDebug(true);
      cache.set(request, createCacheResponse(createUser(1)));
      logs.length = 0;
      const stored = cache.get(request.cacheKey)?.data;
      const response = createCacheResponse(createUser(1));

      cache.set(request, response);

      const saving = logs.find((log) => log.title === "Saving response to cache storage");
      const emitting = logs.find((log) => log.title === "Emitting cache response");
      const savingExtra = saving?.extra as { data: { data: unknown } } | undefined;
      const emittingExtra = emitting?.extra as { data: unknown } | undefined;
      expect(savingExtra).toStrictEqual({ request, data: { ...response, data: stored } });
      expect(savingExtra?.data.data).toBe(stored);
      expect(emittingExtra?.data).toBe(savingExtra?.data);
    });
  });
});
