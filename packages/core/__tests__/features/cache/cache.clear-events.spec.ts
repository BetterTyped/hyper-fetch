import { Cache } from "cache";
import { Client, createClient } from "client";

import { createCacheResponse, createLazyStorage, flushPromises } from "../../utils/fixtures.utils";

describe("Cache [ Clear events ]", () => {
  let client = createClient({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient({ url: "http://localhost:3000" });
  });

  const fetchUsers = async (scope?: string) => {
    const request = client
      .createRequest<{ response: { id: number } }>()({ endpoint: "/users" })
      .setMock(() => ({ data: { id: 1 }, status: 200 }));
    await (scope ? request.setScope(scope) : request).send();
    return request;
  };

  it("should emit a delete event for every cleared element", async () => {
    const request = await fetchUsers();
    const onDelete = vi.fn();
    const onDeleteByKey = vi.fn();
    client.cache.events.onDelete(onDelete);
    client.cache.events.onDeleteByKey(request.cacheKey, onDeleteByKey);

    await client.cache.clear();

    expect(onDelete).toHaveBeenCalledWith(request.cacheKey);
    expect(onDeleteByKey).toHaveBeenCalledWith(request.cacheKey);
  });

  it("should emit the deletion of a scoped element to the listeners of its cache key", async () => {
    const request = await fetchUsers("account-1");
    const onDeleteByKey = vi.fn();
    client.cache.events.onDeleteByKey(request.cacheKey, onDeleteByKey);

    await client.cache.clear();

    expect(onDeleteByKey).toHaveBeenCalledOnce();
    expect(onDeleteByKey.mock.calls[0][0]).not.toBe(request.cacheKey);
  });

  it("should emit the deletions once the lazy storage is empty", async () => {
    const { storage, source } = createLazyStorage();
    const lazyClient = new Client({ url: "shared-base-url", cache: () => new Cache({ lazyStorage: storage }) });
    const request = lazyClient.createRequest<{ response: { owner: string } }>()({ endpoint: "/profile" });
    lazyClient.cache.set(request, createCacheResponse({ owner: "first user" }));
    await flushPromises();
    const lazySizes: number[] = [];
    lazyClient.cache.events.onDelete(() => lazySizes.push(source.size));

    await lazyClient.cache.clear();

    expect(lazySizes).toStrictEqual([0]);
  });

  it("should emit the deletions when the lazy storage fails to clear", async () => {
    const { storage } = createLazyStorage();
    const failingStorage = { ...storage, delete: () => Promise.reject(new Error("locked")) };
    const lazyClient = new Client({ url: "shared-base-url", cache: () => new Cache({ lazyStorage: failingStorage }) });
    const request = lazyClient.createRequest<{ response: { owner: string } }>()({ endpoint: "/profile" });
    lazyClient.cache.set(request, createCacheResponse({ owner: "first user" }));
    await flushPromises();
    const onDelete = vi.fn();
    lazyClient.cache.events.onDelete(onDelete);

    await lazyClient.cache.clear();

    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("should emit nothing when the cache is empty", async () => {
    const onDelete = vi.fn();
    client.cache.events.onDelete(onDelete);

    await client.cache.clear();

    expect(onDelete).not.toHaveBeenCalled();
  });
});
