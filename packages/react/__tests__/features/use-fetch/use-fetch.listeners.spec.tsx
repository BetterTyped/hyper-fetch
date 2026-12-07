import type { RequestInstance } from "@hyper-fetch/core";
import { act, renderHook } from "@testing-library/react";
import type { UseFetchOptionsType } from "hooks/use-fetch";
import { useFetch } from "hooks/use-fetch";
import { StrictMode } from "react";

import { client, createRequest } from "../../utils";
import { advance, countListeners, gateRequest, settle } from "../../utils/gate.utils";

type User = { id: number };
type Counts = ReturnType<typeof countListeners>;
type LifecycleCallback = "onRequestStart" | "onResponseStart" | "onUploadProgress" | "onDownloadProgress" | "onRetry";

const lifecycleCallbacks: LifecycleCallback[] = [
  "onRequestStart",
  "onResponseStart",
  "onUploadProgress",
  "onDownloadProgress",
  "onRetry",
];

/**
 * A mounted hook listens only for what it uses: the data and the loading state of its request, plus the events
 * turned on with the options and the callbacks which were registered. Hundreds of hooks share the same emitters.
 */
describe("useFetch [ Listeners ]", () => {
  let request = createRequest<User, any, "/users/:id">({ endpoint: "/users/:id" });
  let calls = gateRequest(request);
  let baseline: Counts = countListeners(client);

  /** Listeners added since the test started */
  const getAdded = () => {
    const counts = countListeners(client);
    return {
      requestManager: counts.requestManager - baseline.requestManager,
      cache: counts.cache - baseline.cache,
      appManager: counts.appManager - baseline.appManager,
    };
  };

  type Props = {
    id: number;
    callbacks?: Partial<Record<LifecycleCallback, () => void>>;
  } & UseFetchOptionsType<RequestInstance>;

  const renderUser = (initialProps: Props, isStrict = false) =>
    renderHook(
      ({ id, callbacks, ...options }: Props) => {
        const state = useFetch(request.setParams({ id }), options as any);
        lifecycleCallbacks.forEach((name) => {
          const callback = callbacks?.[name];
          if (callback) {
            state[name](callback);
          }
        });
        return state;
      },
      { initialProps, wrapper: isStrict ? StrictMode : undefined },
    );

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<User, any, "/users/:id">({ endpoint: "/users/:id" });
    calls = gateRequest(request);
    baseline = countListeners(client);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("when the hook is mounted with the default options", () => {
    it("should listen for the data, the loading state and the responses of its request only", async () => {
      renderUser({ id: 1 });
      await advance();

      expect(getAdded()).toStrictEqual({ requestManager: 2, cache: 3, appManager: 0 });
    });

    it("should add the same listeners in StrictMode", async () => {
      renderUser({ id: 1 }, true);
      await advance();

      expect(getAdded()).toStrictEqual({ requestManager: 2, cache: 3, appManager: 0 });
    });

    it("should keep the same number of listeners when the key changes", async () => {
      const view = renderUser({ id: 1 });
      await advance();

      view.rerender({ id: 2 });
      await advance();

      expect(getAdded()).toStrictEqual({ requestManager: 2, cache: 3, appManager: 0 });
    });

    it("should keep the same number of listeners when it is disabled", async () => {
      const view = renderUser({ id: 1 });
      await advance();

      view.rerender({ id: 1, disabled: true });
      await advance();

      expect(getAdded()).toStrictEqual({ requestManager: 2, cache: 3, appManager: 0 });
    });

    it("should remove every listener on unmount", async () => {
      const view = renderUser({ id: 1, refetchOnFocus: true, callbacks: { onRequestStart: () => {} } });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();

      view.unmount();

      expect(getAdded()).toStrictEqual({ requestManager: 0, cache: 0, appManager: 0 });
    });
  });

  describe("when the window events are turned on", () => {
    it.each(["refetchOnFocus", "refetchOnBlur", "refetchOnReconnect"] as const)(
      "should add one listener for %s",
      async (option) => {
        renderUser({ id: 1, [option]: true });
        await advance();

        expect(getAdded().appManager).toBe(1);
      },
    );

    it("should add a listener for each of the options", async () => {
      renderUser({ id: 1, refetchOnFocus: true, refetchOnBlur: true, refetchOnReconnect: true });
      await advance();

      expect(getAdded().appManager).toBe(3);
    });

    it("should add one listener per option in StrictMode", async () => {
      renderUser({ id: 1, refetchOnFocus: true, refetchOnReconnect: true }, true);
      await advance();

      expect(getAdded().appManager).toBe(2);
    });

    it("should start listening when the option is turned on by a rerender", async () => {
      const view = renderUser({ id: 1 });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();

      view.rerender({ id: 1, refetchOnFocus: true });
      await advance();

      expect(getAdded().appManager).toBe(1);

      act(() => {
        client.appManager.setFocused(true);
      });
      await advance();

      expect(calls).toHaveLength(2);
    });

    it("should stop listening when the option is turned off by a rerender", async () => {
      const view = renderUser({ id: 1, refetchOnFocus: true });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();

      view.rerender({ id: 1, refetchOnFocus: false });
      await advance();

      expect(getAdded().appManager).toBe(0);

      act(() => {
        client.appManager.setFocused(true);
      });
      await advance();

      expect(calls).toHaveLength(1);
    });

    it("should keep listening when the key changes", async () => {
      const view = renderUser({ id: 1, refetchOnReconnect: true });
      await advance();

      view.rerender({ id: 2, refetchOnReconnect: true });
      await advance();
      calls.forEach((call) => call.succeed({ id: 2 }));
      await settle();
      const sent = calls.length;

      act(() => {
        client.appManager.setOnline(false);
        client.appManager.setOnline(true);
      });
      await advance();

      expect(getAdded().appManager).toBe(1);
      expect(calls).toHaveLength(sent + 1);
      expect(calls.at(-1)?.request.endpoint).toBe("/users/2");
    });
  });

  describe("when lifecycle callbacks are registered", () => {
    it.each(lifecycleCallbacks)("should add one listener for %s", async (name) => {
      renderUser({ id: 1, callbacks: { [name]: () => {} } });
      await advance();

      expect(getAdded().requestManager).toBe(3);
    });

    it("should add a listener for each of the callbacks", async () => {
      const callbacks = Object.fromEntries(lifecycleCallbacks.map((name) => [name, () => {}]));

      renderUser({ id: 1, callbacks });
      await advance();

      expect(getAdded().requestManager).toBe(2 + lifecycleCallbacks.length);
    });

    it("should add one listener per callback in StrictMode", async () => {
      renderUser({ id: 1, callbacks: { onRequestStart: () => {}, onDownloadProgress: () => {} } }, true);
      await advance();

      expect(getAdded().requestManager).toBe(4);
    });

    it("should not add another listener when the callback is registered with every render", async () => {
      const view = renderUser({ id: 1, callbacks: { onRequestStart: () => {} } });
      await advance();

      view.rerender({ id: 1, callbacks: { onRequestStart: () => {} } });
      view.rerender({ id: 1, callbacks: { onRequestStart: () => {} } });
      await advance();

      expect(getAdded().requestManager).toBe(3);
    });

    it("should call the callbacks registered during the render", async () => {
      const onRequestStart = vi.fn();
      const onResponseStart = vi.fn();
      const onDownloadProgress = vi.fn();
      const onUploadProgress = vi.fn();

      renderUser({ id: 1, callbacks: { onRequestStart, onResponseStart, onDownloadProgress, onUploadProgress } });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();

      expect(onRequestStart).toHaveBeenCalledTimes(1);
      expect(onResponseStart).toHaveBeenCalledTimes(1);
      expect(onDownloadProgress).toHaveBeenCalled();
      expect(onUploadProgress).toHaveBeenCalled();
    });

    it("should start listening for a callback registered after the mount", async () => {
      const onRequestStart = vi.fn();
      const view = renderUser({ id: 1 });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();

      act(() => {
        view.result.current.onRequestStart(onRequestStart);
      });

      expect(getAdded().requestManager).toBe(3);

      act(() => {
        view.result.current.refetch();
      });
      await advance();
      calls[1].succeed({ id: 1 });
      await settle();

      expect(onRequestStart).toHaveBeenCalledTimes(1);
    });

    it("should follow the new key with the callbacks which were registered", async () => {
      const onRequestStart = vi.fn();
      const view = renderUser({ id: 1, callbacks: { onRequestStart } });
      await advance();
      calls[0].succeed({ id: 1 });
      await settle();
      expect(onRequestStart).toHaveBeenCalledTimes(1);

      view.rerender({ id: 2, callbacks: { onRequestStart } });
      await advance();
      calls[1].succeed({ id: 2 });
      await settle();

      expect(getAdded().requestManager).toBe(3);
      expect(onRequestStart).toHaveBeenCalledTimes(2);
      expect(onRequestStart.mock.calls[1][0].request.endpoint).toBe("/users/2");
    });

    it("should call the latest callback", async () => {
      const first = vi.fn();
      const second = vi.fn();
      const view = renderUser({ id: 1, callbacks: { onResponseStart: first } });
      await advance();

      view.rerender({ id: 1, callbacks: { onResponseStart: second } });
      calls[0].succeed({ id: 1 });
      await settle();

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });
  });
});
