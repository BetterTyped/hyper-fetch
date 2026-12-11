import type { ClientInstance } from "@hyper-fetch/core";
import { createClient } from "@hyper-fetch/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });

/** Resolves when the next failed attempt schedules its retry */
const nextRetry = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRetry(() => {
      unmount();
      resolve();
    });
  });

describe("useFetch [ Clearing the cache and the queue ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
  });

  describe("When the cache is cleared", () => {
    it("should fetch again and show the new data", async () => {
      let user: User = { id: 1 };
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me" })
        .setMock(() => ({
          data: user,
          status: 200,
        }));
      const { result } = renderHook(() => useFetch(getUser));
      await waitFor(() => expect(result.current.data).toStrictEqual({ id: 1 }));

      // Another account signed in
      user = { id: 2 };
      await act(() => client.cache.clear());

      await waitFor(() => expect(result.current.data).toStrictEqual({ id: 2 }), { timeout: 1_000 });
    });

    it("should not fetch when the hook is disabled", async () => {
      const server = vi.fn(() => ({ data: { id: 1 }, status: 200 }));
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/me" }).setMock(server);
      const { result, rerender } = renderHook(({ disabled }) => useFetch(getUser, { disabled }), {
        initialProps: { disabled: false },
      });
      await waitFor(() => expect(result.current.data).toStrictEqual({ id: 1 }));
      rerender({ disabled: true });

      await act(() => client.cache.clear());

      expect(server).toHaveBeenCalledOnce();
    });
  });

  describe("When the queue is cleared", () => {
    it("should leave loading when the request waiting for its retry is cleared", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me", retry: 1, retryTime: 60_000 })
        .setMock(fail(500));
      const retried = nextRetry(client);
      const { result } = renderHook(() => useFetch(getUser));
      await retried;
      expect(result.current.loading).toBe(true);

      act(() => client.fetchDispatcher.clear());

      await waitFor(() => expect(result.current.loading).toBe(false), { timeout: 1_000 });
    });

    it("should not send the cleared request again", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me", retry: 1, retryTime: 60_000 })
        .setMock(server);
      const retried = nextRetry(client);
      const { result } = renderHook(() => useFetch(getUser));
      await retried;
      expect(result.current.loading).toBe(true);

      act(() => client.fetchDispatcher.clear());

      await waitFor(() => expect(result.current.loading).toBe(false));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(server).toHaveBeenCalledOnce();
    });

    it("should not fetch again when the request is aborted", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me", retry: 1, retryTime: 60_000 })
        .setMock(server);
      const retried = nextRetry(client);
      const { result } = renderHook(() => useFetch(getUser));
      await retried;
      expect(result.current.loading).toBe(true);

      act(() => {
        getUser.abort();
      });

      await waitFor(() => expect(result.current.loading).toBe(false));
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      expect(server).toHaveBeenCalledOnce();
    });

    it("should not fetch again after the request is answered", async () => {
      const server = vi.fn(() => ({ data: { id: 1 }, status: 200 }));
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/me" }).setMock(server);
      const { result } = renderHook(() => useFetch(getUser));
      await waitFor(() => expect(result.current.data).toStrictEqual({ id: 1 }));

      act(() => client.fetchDispatcher.clear());
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });

      expect(server).toHaveBeenCalledOnce();
    });
  });
});
