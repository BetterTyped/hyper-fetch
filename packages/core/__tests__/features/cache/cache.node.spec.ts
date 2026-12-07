/**
 * @vitest-environment node
 */
import { Client } from "client";

import { createCacheResponse } from "../../utils/fixtures.utils";

/**
 * In Node.js a pending timer keeps the process alive. The garbage collection of the cache is housekeeping: a script
 * which made its requests has to be able to exit, without waiting minutes for the cache time of its responses.
 * The client mode is set, as a server one caches only scoped requests.
 */
describe("Cache [ Node.js ]", () => {
  const cacheTime = 1000;

  let client = new Client({ url: "shared-base-url", mode: "client" });
  let request = client.createRequest<{ response: any }>()({ endpoint: "/users", cacheTime });

  const getCollector = () => client.cache.garbageCollectors.get(request.cacheKey) as NodeJS.Timeout;

  beforeEach(() => {
    vi.useFakeTimers();
    client = new Client({ url: "shared-base-url", mode: "client" });
    request = client.createRequest<{ response: any }>()({ endpoint: "/users", cacheTime });
  });

  afterEach(() => {
    client.cache.clear();
    vi.useRealTimers();
  });

  it("should not keep the process alive for the garbage collection of a response", () => {
    client.cache.set(request, createCacheResponse({ id: 1 }));

    expect(getCollector().hasRef()).toBeFalse();
  });

  it("should not keep the process alive after the element is written again", () => {
    client.cache.set(request, createCacheResponse({ id: 1 }));
    client.cache.set(request.setCacheTime(500), createCacheResponse({ id: 2 }));

    expect(getCollector().hasRef()).toBeFalse();
  });

  it("should not keep the process alive after the last observer of the element stops", () => {
    client.cache.set(request, createCacheResponse({ id: 1 }));
    const stopObserving = client.cache.observe(request.cacheKey);

    stopObserving();

    expect(getCollector().hasRef()).toBeFalse();
  });

  it("should not keep the process alive for a cache time longer than a timer can wait", () => {
    const maxTimerDelay = 2_147_483_647;
    client.cache.set(request.setCacheTime(maxTimerDelay + 1000), createCacheResponse({ id: 1 }));

    expect(getCollector().hasRef()).toBeFalse();

    vi.advanceTimersByTime(maxTimerDelay);

    expect(client.cache.get(request.cacheKey)).toBeDefined();
    expect(getCollector().hasRef()).toBeFalse();
  });

  it("should still collect the element when its cache time passes", () => {
    client.cache.set(request, createCacheResponse({ id: 1 }));

    vi.advanceTimersByTime(cacheTime);

    expect(client.cache.get(request.cacheKey)).toBeUndefined();
    expect(client.cache.garbageCollectors.size).toBe(0);
  });
});
