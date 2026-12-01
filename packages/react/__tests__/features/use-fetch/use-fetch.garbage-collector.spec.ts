import { act, renderHook } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";
import { StrictMode, createElement } from "react";
import type { ReactNode } from "react";

import { client, createRequest } from "../../utils";
import { advance, gateRequest, settle } from "../../utils/gate.utils";

type User = { id: number; name: string };

const user: User = { id: 1, name: "Maciej" };
const cacheTime = 1000;

describe("useFetch [ Garbage Collector ]", () => {
  let request = createRequest<User>({ cacheTime });
  let calls = gateRequest(request);

  const renderLoaded = async (options?: { strict?: boolean }) => {
    const wrapper = options?.strict
      ? ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children)
      : undefined;
    const view = renderHook(
      () => {
        const { data, error, loading } = useFetch(request, { revalidate: false });
        return { data, error, loading };
      },
      { wrapper },
    );
    await advance();
    calls[0].succeed(user);
    await settle();
    return view;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<User>({ cacheTime });
    calls = gateRequest(request);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("when the cache time of the mounted data passes", () => {
    it("should keep the data in the cache and send no request", async () => {
      const { result } = await renderLoaded();

      await advance(cacheTime * 5);

      expect(calls).toHaveLength(1);
      expect(client.cache.get(request.cacheKey)?.data).toStrictEqual(user);
      expect(result.current.data).toStrictEqual(user);
    });
    it("should keep the data when the next refetch fails", async () => {
      const { result } = await renderLoaded();

      await advance(cacheTime * 2);
      act(() => {
        client.cache.invalidate(request);
      });
      await advance();
      calls[1].fail(new Error("offline"), 500);
      await settle();

      expect(result.current.data).toStrictEqual(user);
      expect(result.current.error).toStrictEqual(new Error("offline"));
    });
    it("should keep the data in StrictMode", async () => {
      await renderLoaded({ strict: true });

      await advance(cacheTime * 5);

      expect(calls).toHaveLength(1);
      expect(client.cache.get(request.cacheKey)?.data).toStrictEqual(user);
    });
    it("should keep the data while another hook still uses it", async () => {
      const first = await renderLoaded();
      renderHook(() => useFetch(request, { revalidate: false }));

      first.unmount();
      await advance(cacheTime * 5);

      expect(calls).toHaveLength(1);
      expect(client.cache.get(request.cacheKey)?.data).toStrictEqual(user);
    });
  });

  describe("when the last hook unmounts", () => {
    it("should collect the data once the cache time passes after the unmount", async () => {
      const { unmount } = await renderLoaded();
      await advance(cacheTime * 5);

      unmount();
      await advance(cacheTime - 1);
      expect(client.cache.get(request.cacheKey)).toBeDefined();

      await advance(1);
      expect(client.cache.get(request.cacheKey)).toBeUndefined();
    });
    it("should keep observing the new request after the request changes", async () => {
      const otherRequest = request.setCacheKey("other-user");
      const { rerender } = renderHook(({ current }) => useFetch(current, { revalidate: false }), {
        initialProps: { current: request },
      });
      await advance();
      calls[0].succeed(user);
      await settle();

      rerender({ current: otherRequest });
      await advance();
      calls[1].succeed({ id: 2, name: "Other" });
      await settle();
      await advance(cacheTime * 5);

      expect(client.cache.get(request.cacheKey)).toBeUndefined();
      expect(client.cache.get(otherRequest.cacheKey)?.data).toStrictEqual({ id: 2, name: "Other" });
      expect(calls).toHaveLength(2);
    });
  });
});
