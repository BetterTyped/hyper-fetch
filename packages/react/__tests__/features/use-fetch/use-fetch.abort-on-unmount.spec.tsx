import type { ClientInstance } from "@hyper-fetch/core";
import { AbortError, createClient } from "@hyper-fetch/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";
import { StrictMode } from "react";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });
const succeed = () => ({ data: { id: 1 }, status: 200 });

/** Resolves when the next request goes out */
const nextRequestStart = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRequestStart(() => {
      unmount();
      resolve();
    });
  });

/** Resolves when the next failed attempt schedules its retry */
const nextRetry = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRetry(() => {
      unmount();
      resolve();
    });
  });

const flushMicrotasks = () =>
  act(async () => {
    await Promise.resolve();
  });

describe("useFetch [ Abort on unmount ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
  });

  const createSlowRequest = () =>
    client.createRequest<{ response: User }>()({ endpoint: "/me" }).setMock(succeed, { requestTime: 1_000 });

  const listenForAborts = () => {
    const onAbort = vi.fn();
    client.requestManager.events.onAbort(onAbort);
    return onAbort;
  };

  describe("When the last hook unmounts", () => {
    it("should abort the request in flight", async () => {
      const getUser = createSlowRequest();
      const onAbort = listenForAborts();
      const started = nextRequestStart(client);
      const { unmount } = renderHook(() => useFetch(getUser, { abortOnUnmount: true }));
      await started;

      unmount();
      await flushMicrotasks();

      expect(onAbort).toHaveBeenCalledOnce();
      expect(client.fetchDispatcher.getQueue(getUser.queryKey).requests).toHaveLength(0);
    });

    it("should abort the request waiting for its retry", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me", retry: 1, retryTime: 60_000 })
        .setMock(server);
      const responses: unknown[] = [];
      client.requestManager.events.onResponse(({ response }) => responses.push(response.error));
      const retried = nextRetry(client);
      const { unmount } = renderHook(() => useFetch(getUser, { abortOnUnmount: true }));
      await retried;

      unmount();
      await flushMicrotasks();

      expect(responses.at(-1)).toBeInstanceOf(AbortError);
      expect(server).toHaveBeenCalledOnce();
      expect(client.fetchDispatcher.getQueue(getUser.queryKey).requests).toHaveLength(0);
    });

    it("should not abort while another hook of the key stays mounted", async () => {
      const getUser = createSlowRequest();
      const onAbort = listenForAborts();
      const started = nextRequestStart(client);
      const first = renderHook(() => useFetch(getUser, { abortOnUnmount: true }));
      const second = renderHook(() => useFetch(getUser, { abortOnUnmount: true }));
      await started;

      first.unmount();
      await flushMicrotasks();
      expect(onAbort).not.toHaveBeenCalled();

      second.unmount();
      await flushMicrotasks();
      expect(onAbort).toHaveBeenCalledOnce();
    });

    it("should not abort without the option", async () => {
      const getUser = createSlowRequest();
      const onAbort = listenForAborts();
      const started = nextRequestStart(client);
      const { unmount } = renderHook(() => useFetch(getUser));
      await started;

      unmount();
      await flushMicrotasks();

      expect(onAbort).not.toHaveBeenCalled();
      expect(client.fetchDispatcher.getQueue(getUser.queryKey).requests).toHaveLength(1);
    });
  });

  describe("When the hook remounts at once", () => {
    it("should not abort the first request in StrictMode", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/me" })
        .setMock(succeed, { requestTime: 20 });
      const onAbort = listenForAborts();

      const { result } = renderHook(() => useFetch(getUser, { abortOnUnmount: true }), { wrapper: StrictMode });

      await waitFor(() => expect(result.current.data).toStrictEqual({ id: 1 }));
      expect(onAbort).not.toHaveBeenCalled();
    });
  });

  describe("When the hook moves to another key", () => {
    it("should abort the request of the key it left", async () => {
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users/:id" })
        .setMock(succeed, { requestTime: 1_000 });
      const aborted: string[] = [];
      client.requestManager.events.onAbort(({ request }) => aborted.push(request.queryKey));
      const started = nextRequestStart(client);
      const { rerender } = renderHook(({ id }) => useFetch(getUser.setParams({ id }), { abortOnUnmount: true }), {
        initialProps: { id: 1 },
      });
      await started;
      const firstKey = getUser.setParams({ id: 1 }).queryKey;

      rerender({ id: 2 });
      await flushMicrotasks();

      expect(aborted).toStrictEqual([firstKey]);
    });
  });
});
