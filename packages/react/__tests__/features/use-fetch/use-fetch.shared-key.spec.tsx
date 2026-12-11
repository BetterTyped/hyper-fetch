import { getCacheByKey, getLoadingByQueryKey } from "@hyper-fetch/core";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { createGatedClient } from "../../utils/gated-client.utils";

type User = { id: number };

/**
 * The hooks showing one key share the listeners of the key - each of them still has its own state, selector,
 * callbacks and local changes, as if it listened alone.
 */
describe("useFetch [ Shared key ]", () => {
  // Every state key renders the hooks - the specs read the state after the renders
  const untracked = { dependencyTracking: false };

  const setup = () => {
    const gated = createGatedClient();
    const request = gated.client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
    const user = request.setParams({ userId: 1 });
    const { client } = gated;
    const countListeners = () =>
      client.requestManager.emitter
        .eventNames()
        .reduce((sum, name) => sum + client.requestManager.emitter.listenerCount(name), 0) +
      client.cache.emitter.eventNames().reduce((sum, name) => sum + client.cache.emitter.listenerCount(name), 0);
    return { ...gated, request, user, countListeners };
  };

  it("should share the listeners of a key the devtools do not count", async () => {
    const { user, countListeners, waitForCall } = setup();
    const baseline = countListeners();

    renderHook(() => useFetch(user, untracked));
    await waitForCall(0);
    const oneHook = countListeners();
    renderHook(() => useFetch(user, untracked));
    renderHook(() => useFetch(user, untracked));

    expect(oneHook).toBeGreaterThan(baseline);
    // Each more hook adds only the two listeners counted as its observers: of the data and of the queue
    expect(countListeners()).toBe(oneHook + 2 * 2);
  });

  it("should count every hook showing a key as an observer of its data and of its queue", async () => {
    const { client, user, waitForCall } = setup();
    const countObservers = () => ({
      cache: client.cache.emitter.listenerCount(getCacheByKey(user.cacheKey)),
      queue: client.requestManager.emitter.listenerCount(getLoadingByQueryKey(user.queryKey)),
    });

    const first = renderHook(() => useFetch(user, untracked));
    await waitForCall(0);
    const second = renderHook(() => useFetch(user, untracked));
    const third = renderHook(() => useFetch(user, untracked));
    expect(countObservers()).toStrictEqual({ cache: 3, queue: 3 });

    first.unmount();
    second.unmount();
    expect(countObservers()).toStrictEqual({ cache: 1, queue: 1 });

    third.unmount();
    expect(countObservers()).toStrictEqual({ cache: 0, queue: 0 });
  });

  it("should not give a hook mounted while an event is handled that event", async () => {
    const { user, waitForCall } = setup();
    const secondMounted = vi.fn();
    const secondSuccess = vi.fn();

    const Second = () => {
      const { onSuccess } = useFetch(user, untracked);
      onSuccess(secondSuccess);
      useEffect(secondMounted, []);
      return null;
    };
    const First = () => {
      const [showSecond, setShowSecond] = useState(false);
      const { onSuccess } = useFetch(user, untracked);
      onSuccess(() => {
        // The second hook joins the key in the middle of the response of the first one
        flushSync(() => {
          setShowSecond(true);
        });
      });
      return showSecond ? <Second /> : null;
    };

    render(<First />);
    const call = await waitForCall(0);
    act(() => {
      call.succeed({ id: 1 });
    });

    await waitFor(() => {
      expect(secondMounted).toHaveBeenCalledTimes(1);
    });
    expect(secondSuccess).not.toHaveBeenCalled();
  });

  it("should remove the listeners of a key with its last hook", async () => {
    const { client, user, countListeners, waitForCall } = setup();
    const baseline = countListeners();
    const first = renderHook(() => useFetch(user, untracked));
    const second = renderHook(() => useFetch(user, untracked));
    const call = await waitForCall(0);
    act(() => {
      call.succeed({ id: 1 });
    });
    await waitFor(() => {
      expect(second.result.current.data).toStrictEqual({ id: 1 });
    });

    first.unmount();
    act(() => {
      client.cache.update(user, { data: { id: 2 } });
    });

    expect(second.result.current.data).toStrictEqual({ id: 2 });
    second.unmount();
    expect(countListeners()).toBe(baseline);
  });

  it("should keep the selector, the callbacks and the local changes of every hook its own", async () => {
    const { user, waitForCall } = setup();
    const onSuccessPlain = vi.fn();
    const onSuccessSelected = vi.fn();
    const plain = renderHook(() => {
      const state = useFetch(user, untracked);
      state.onSuccess(onSuccessPlain);
      return state;
    });
    const selected = renderHook(() => {
      const state = useFetch(user, { ...untracked, select: (data) => data.id });
      state.onSuccess(onSuccessSelected);
      return state;
    });
    const local = renderHook(() => useFetch(user, untracked));
    const call = await waitForCall(0);

    act(() => {
      call.succeed({ id: 1 });
    });
    await waitFor(() => {
      expect(local.result.current.data).toStrictEqual({ id: 1 });
    });
    act(() => {
      local.result.current.setData({ id: 5 });
    });

    expect(plain.result.current.data).toStrictEqual({ id: 1 });
    expect(selected.result.current.data).toBe(1);
    expect(local.result.current.data).toStrictEqual({ id: 5 });
    expect(onSuccessPlain).toHaveBeenCalledTimes(1);
    expect(onSuccessSelected).toHaveBeenCalledTimes(1);
  });

  it("should not refetch a disabled hook when the key is invalidated", async () => {
    const { client, user, calls, waitForCall } = setup();
    const enabled = renderHook(() => useFetch(user, untracked));
    renderHook(() => useFetch(user, { ...untracked, disabled: true }));
    const call = await waitForCall(0);
    act(() => {
      call.succeed({ id: 1 });
    });
    await waitFor(() => {
      expect(enabled.result.current.data).toStrictEqual({ id: 1 });
    });

    act(() => {
      client.cache.invalidate(user);
    });
    const refetch = await waitForCall(1);
    act(() => {
      refetch.succeed({ id: 2 });
    });

    await waitFor(() => {
      expect(enabled.result.current.data).toStrictEqual({ id: 2 });
    });
    expect(calls).toHaveLength(2);
  });

  it("should give a hook mounted later the current state", async () => {
    const { user, waitForCall } = setup();
    const first = renderHook(() => useFetch(user, untracked));
    const call = await waitForCall(0);
    act(() => {
      call.succeed({ id: 1 });
    });
    await waitFor(() => {
      expect(first.result.current.data).toStrictEqual({ id: 1 });
    });

    const later = renderHook(() => useFetch(user, untracked));

    expect(later.result.current.data).toStrictEqual({ id: 1 });
  });

  it("should keep the other hooks listening when one of them moves to another key", async () => {
    const { client, request, user, waitForCall } = setup();
    const staying = renderHook(() => useFetch(user, untracked));
    const moving = renderHook(({ userId }) => useFetch(request.setParams({ userId }), untracked), {
      initialProps: { userId: 1 },
    });
    const call = await waitForCall(0);
    act(() => {
      call.succeed({ id: 1 });
    });
    await waitFor(() => {
      expect(moving.result.current.data).toStrictEqual({ id: 1 });
    });

    moving.rerender({ userId: 2 });
    act(() => {
      client.cache.update(user, { data: { id: 3 } });
    });

    expect(staying.result.current.data).toStrictEqual({ id: 3 });
    expect(moving.result.current.data).not.toStrictEqual({ id: 3 });
  });
});
