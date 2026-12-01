import { renderHook } from "@testing-library/react";
import { useCache } from "hooks/use-cache";

import { client, createRequest } from "../../utils";
import { advance, setCacheResponse } from "../../utils/gate.utils";

type User = { id: number; name: string };

const user: User = { id: 1, name: "Maciej" };
const cacheTime = 1000;

describe("useCache [ Garbage Collector ]", () => {
  let request = createRequest<User>({ cacheTime });

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<User>({ cacheTime });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should keep the data shown by the mounted hook after its cache time", async () => {
    setCacheResponse(request, user);
    const { result } = renderHook(() => useCache(request));

    await advance(cacheTime * 5);

    expect(client.cache.get(request.cacheKey)?.data).toStrictEqual(user);
    expect(result.current.data).toStrictEqual(user);
  });
  it("should collect the data once the cache time passes after the unmount", async () => {
    setCacheResponse(request, user);
    const { unmount } = renderHook(() => useCache(request));
    await advance(cacheTime * 5);

    unmount();
    await advance(cacheTime - 1);
    expect(client.cache.get(request.cacheKey)).toBeDefined();

    await advance(1);
    expect(client.cache.get(request.cacheKey)).toBeUndefined();
  });
});
