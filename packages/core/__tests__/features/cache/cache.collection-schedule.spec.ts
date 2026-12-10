/**
 * @vitest-environment node
 */
import type { CacheValueType } from "cache";
import { Client } from "client";

import { createCache } from "../../utils/cache.utils";
import { createCacheResponse } from "../../utils/fixtures.utils";

/**
 * One timer collects every element of a cache: it fires at the earliest time an element has to be checked, and each
 * element is still removed at its own time.
 */
describe("Cache [ Collection schedule ]", () => {
  let client = new Client({ url: "shared-base-url", mode: "client" });

  const createRequest = (cacheKey: string, cacheTime: number) =>
    client.createRequest<{ response: number }>()({ endpoint: `/${cacheKey}`, cacheKey, cacheTime });

  const listenForDeletes = () => {
    const deleted: [string, number][] = [];
    client.cache.events.onDelete((cacheKey) => deleted.push([cacheKey, Date.now()]));
    return deleted;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    client = new Client({ url: "shared-base-url", mode: "client" });
  });

  afterEach(() => {
    client.cache.clear();
    vi.useRealTimers();
  });

  describe("When many elements are cached", () => {
    it("should keep one timer for all of them", () => {
      ["a", "b", "c", "d"].forEach((key, index) => {
        client.cache.set(createRequest(key, 1000 * (4 - index)), createCacheResponse(index));
      });

      expect(vi.getTimerCount()).toBe(1);
      expect(client.cache.garbageCollectors.size).toBe(4);
      expect([...client.cache.garbageCollectors.keys()]).toStrictEqual(["a", "b", "c", "d"]);
      const timer = client.cache.garbageCollectors.get("a");
      expect(timer).toBeDefined();
      expect(client.cache.garbageCollectors.get("d")).toBe(timer);
      expect(client.cache.garbageCollectors.get("missing")).toBeUndefined();
    });

    it("should remove each of them at its own time", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("slow", 3000), createCacheResponse(1));
      client.cache.set(createRequest("fast", 1000), createCacheResponse(2));
      client.cache.set(createRequest("middle", 2000), createCacheResponse(3));

      vi.advanceTimersByTime(999);
      expect(deleted).toStrictEqual([]);
      vi.advanceTimersByTime(3000);

      expect(deleted).toStrictEqual([
        ["fast", 1000],
        ["middle", 2000],
        ["slow", 3000],
      ]);
      expect(client.cache.keys()).toStrictEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      expect(client.cache.garbageCollectors.size).toBe(0);
    });

    it("should remove the elements of the same time in the order they were written", () => {
      const deleted = listenForDeletes();
      ["c", "a", "b"].forEach((key) => client.cache.set(createRequest(key, 1000), createCacheResponse(1)));

      vi.advanceTimersByTime(1000);

      expect(deleted.map(([key]) => key)).toStrictEqual(["c", "a", "b"]);
    });

    it("should move the timer earlier for an element which expires before the others", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("long", 5000), createCacheResponse(1));
      const timer = client.cache.garbageCollectors.get("long");

      client.cache.set(createRequest("short", 500), createCacheResponse(2));

      expect(client.cache.garbageCollectors.get("long")).not.toBe(timer);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(500);
      expect(deleted).toStrictEqual([["short", 500]]);
      vi.advanceTimersByTime(4500);
      expect(deleted).toStrictEqual([
        ["short", 500],
        ["long", 5000],
      ]);
    });

    it("should keep the element written again until its new time", () => {
      const deleted = listenForDeletes();
      const request = createRequest("rewritten", 1000);
      client.cache.set(request, createCacheResponse(1));
      client.cache.set(createRequest("other", 1500), createCacheResponse(1));

      vi.advanceTimersByTime(800);
      client.cache.set(request, createCacheResponse(2, { responseTimestamp: Date.now() }));
      vi.advanceTimersByTime(900);

      expect(deleted).toStrictEqual([["other", 1500]]);
      vi.advanceTimersByTime(100);
      expect(deleted).toStrictEqual([
        ["other", 1500],
        ["rewritten", 1800],
      ]);
    });
  });

  describe("When an element stops being collected", () => {
    it("should keep collecting the others", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("observed", 1000), createCacheResponse(1));
      client.cache.set(createRequest("deleted", 1000), createCacheResponse(1));
      client.cache.set(createRequest("collected", 2000), createCacheResponse(1));

      const unobserve = client.cache.observe("observed");
      client.cache.delete("deleted");
      deleted.length = 0;
      expect([...client.cache.garbageCollectors.keys()]).toStrictEqual(["collected"]);

      vi.advanceTimersByTime(2000);
      expect(deleted).toStrictEqual([["collected", 2000]]);
      expect(client.cache.get("observed")).toBeDefined();

      unobserve();
      vi.advanceTimersByTime(1000);
      expect(deleted).toStrictEqual([
        ["collected", 2000],
        ["observed", 3000],
      ]);
    });

    it("should not keep the checks it dropped", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("early", 1000), createCacheResponse(1));
      client.cache.set(createRequest("observed", 5000), createCacheResponse(2));

      for (let cycle = 0; cycle < 1000; cycle += 1) {
        const unobserve = client.cache.observe("observed");
        unobserve();
      }

      const { heapTimes } = client.cache.garbageCollectors as unknown as { heapTimes: number[] };
      expect(heapTimes.length).toBeLessThan(100);
      vi.advanceTimersByTime(5000);
      expect(deleted).toStrictEqual([
        ["early", 1000],
        ["observed", 5000],
      ]);
    });

    it("should keep the order of the elements of the same time when it drops the checks", () => {
      const deleted = listenForDeletes();
      ["a", "b", "c"].forEach((key) => client.cache.set(createRequest(key, 1000), createCacheResponse(1)));
      client.cache.garbageCollectors.set(
        "a",
        setTimeout(() => {}, 0),
      );
      client.cache.set(createRequest("observed", 5000), createCacheResponse(2));

      for (let cycle = 0; cycle < 100; cycle += 1) {
        client.cache.observe("observed")();
      }
      vi.advanceTimersByTime(5000);

      expect(deleted).toStrictEqual([
        ["a", 1000],
        ["b", 1000],
        ["c", 1000],
        ["observed", 5000],
      ]);
    });

    it("should stop the timer when no element is left", () => {
      client.cache.set(createRequest("a", 1000), createCacheResponse(1));
      client.cache.set(createRequest("b", 2000), createCacheResponse(1));

      client.cache.delete("a");
      expect(vi.getTimerCount()).toBe(1);
      client.cache.delete("b");

      expect(vi.getTimerCount()).toBe(0);
      expect(client.cache.garbageCollectors.size).toBe(0);
    });
  });

  describe("When the collection of an element fails", () => {
    it("should collect the other elements of the same time and throw the error outside of it", () => {
      const error = new Error("Storage failed");
      const storage = new Map<string, CacheValueType>();
      const { delete: deleteEntry } = storage;
      storage.delete = (key) => {
        if (key === "a") {
          throw error;
        }
        return deleteEntry.call(storage, key);
      };
      const cache = createCache(client, { storage });
      cache.set(createRequest("a", 1000), createCacheResponse(1));
      cache.set(createRequest("b", 1000), createCacheResponse(2));

      vi.advanceTimersByTime(1000);

      expect(storage.has("b")).toBeFalse();
      expect(cache.garbageCollectors.size).toBe(0);
      expect(() => vi.runOnlyPendingTimers()).toThrow(error);
    });
  });

  describe("When the map of the collectors is used", () => {
    it("should not keep the process alive", () => {
      client.cache.set(createRequest("a", 1000), createCacheResponse(1));
      client.cache.set(createRequest("b", 2000), createCacheResponse(1));

      const timers = [...client.cache.garbageCollectors.values()] as NodeJS.Timeout[];

      expect(timers).toHaveLength(2);
      timers.forEach((timer) => expect(timer.hasRef()).toBeFalse());
    });

    it("should stop every collection when it is cleared", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("a", 1000), createCacheResponse(1));
      client.cache.set(createRequest("b", 2000), createCacheResponse(1));

      client.cache.garbageCollectors.forEach((timer) => clearTimeout(timer));
      client.cache.garbageCollectors.clear();
      vi.advanceTimersByTime(5000);

      expect(deleted).toStrictEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("should collect an element added to it at the time of the element", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("a", 1000), createCacheResponse(1));
      client.cache.garbageCollectors.delete("a");
      expect(client.cache.garbageCollectors.size).toBe(0);
      vi.advanceTimersByTime(1000);
      expect(deleted).toStrictEqual([]);

      client.cache.garbageCollectors.set(
        "a",
        setTimeout(() => {}, 0),
      );
      expect(client.cache.garbageCollectors.has("a")).toBeTrue();
      vi.advanceTimersByTime(0);

      expect(deleted).toStrictEqual([["a", 1000]]);
    });

    it("should collect again from the first write after the timer was cleared by hand", () => {
      const deleted = listenForDeletes();
      client.cache.set(createRequest("a", 1000), createCacheResponse(1));

      clearTimeout(client.cache.garbageCollectors.get("a"));
      vi.advanceTimersByTime(2000);
      expect(deleted).toStrictEqual([]);

      client.cache.set(createRequest("b", 1000), createCacheResponse(2));
      vi.advanceTimersByTime(0);
      expect(deleted).toStrictEqual([["a", 2000]]);
      vi.advanceTimersByTime(1000);

      expect(deleted).toStrictEqual([
        ["a", 2000],
        ["b", 3000],
      ]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("should give the timer of a scheduled element and schedule a missing one", () => {
      const deleted = listenForDeletes();
      ["a", "b", "c"].forEach((key) => client.cache.set(createRequest(key, 1000), createCacheResponse(1)));
      client.cache.garbageCollectors.delete("b");
      client.cache.garbageCollectors.delete("c");
      const timer = client.cache.garbageCollectors.get("a");
      const otherTimer = setTimeout(() => {}, 0);
      const createTimer = vi.fn(() => otherTimer);

      expect(client.cache.garbageCollectors.getOrInsert("a", otherTimer)).toBe(timer);
      expect(client.cache.garbageCollectors.getOrInsertComputed("a", createTimer)).toBe(timer);
      expect(createTimer).not.toHaveBeenCalled();

      expect(client.cache.garbageCollectors.getOrInsertComputed("b", createTimer)).toBe(timer);
      expect(createTimer).toHaveBeenCalledExactlyOnceWith("b");
      expect(client.cache.garbageCollectors.getOrInsert("c", otherTimer)).toBe(timer);
      expect([...client.cache.garbageCollectors.keys()]).toStrictEqual(["a", "b", "c"]);
      vi.advanceTimersByTime(1000);

      expect(deleted).toStrictEqual([
        ["a", 1000],
        ["b", 1000],
        ["c", 1000],
      ]);
    });
  });
});
