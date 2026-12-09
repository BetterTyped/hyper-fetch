import { act, renderHook } from "@testing-library/react";
import { useRequestEvents, useTrackedState } from "helpers";
import type { UseFetchOptionsType } from "hooks/use-fetch";
import { useFetch } from "hooks/use-fetch";

import { client, createRequest } from "../../utils";
import { advance, gateRequest, settle } from "../../utils/gate.utils";

type User = { id: number; name: string };
type Request = ReturnType<typeof createRequest<User>>;

const user: User = { id: 1, name: "Maciej" };

/**
 * A render builds nothing that the previous one already built: the returned object, the helpers and the handlers
 * are kept until one of their parts changes. Events and timers outlive the render which started them, so they
 * have to work on the request and the options of the latest one.
 */
describe("useFetch [ Identity ]", () => {
  let request = createRequest<User>();
  let calls = gateRequest(request);

  /** Returns the whole object of the hook. The data is read, so the hook renders with the responses. */
  const renderWhole = (options: UseFetchOptionsType<Request> = {}) => {
    const read = { data: null as User | null };
    return renderHook(
      (props: UseFetchOptionsType<Request>) => {
        const state = useFetch(request, props);
        read.data = state.data;
        return state;
      },
      { initialProps: options },
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<User>();
    calls = gateRequest(request);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("when nothing changed between the renders", () => {
    it("should return the same object", async () => {
      const { result, rerender } = renderWhole();
      await advance();
      calls[0].succeed(user);
      await settle();
      const first = result.current;

      rerender({});
      rerender({});

      expect(result.current).toBe(first);
    });
    it("should return the same object when the options are passed again with the same values", async () => {
      const { result, rerender } = renderWhole({ refresh: false, dependencies: [1] });
      await advance();
      calls[0].succeed(user);
      await settle();
      const first = result.current;

      rerender({ refresh: false, dependencies: [1] });

      expect(result.current).toBe(first);
    });
    it("should not render for a field which was only kept, not read", async () => {
      const counter = { renders: 0 };
      const { result, rerender } = renderHook(() => {
        counter.renders += 1;
        const state = useFetch(request);
        return { loading: state.loading, setData: state.setData };
      });
      await advance();
      calls[0].succeed(user);
      await settle();
      rerender();
      const rendersBefore = counter.renders;

      act(() => {
        result.current.setData({ id: 2, name: "Other" });
      });

      expect(counter.renders).toBe(rendersBefore);
    });
    it("should track a field read from the kept object in a later render", async () => {
      const counter = { renders: 0 };
      const { result, rerender } = renderHook(
        ({ readData }) => {
          counter.renders += 1;
          const state = useFetch(request);
          return { data: readData ? state.data : null, setData: state.setData };
        },
        { initialProps: { readData: false } },
      );
      await advance();
      calls[0].succeed(user);
      await settle();

      rerender({ readData: true });
      expect(result.current.data).toStrictEqual(user);
      const rendersBefore = counter.renders;

      act(() => {
        result.current.setData({ id: 2, name: "Other" });
      });

      expect(counter.renders).toBe(rendersBefore + 1);
      expect(result.current.data).toStrictEqual({ id: 2, name: "Other" });
    });
  });

  describe("when the state changed", () => {
    it("should return a new object with the response", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request);
        // Read to render with the response
        return { state, data: state.data };
      });
      await advance();
      const first = result.current.state;
      calls[0].succeed(user);
      await settle();

      expect(result.current.state).not.toBe(first);
      expect(result.current.state.data).toStrictEqual(user);
    });
    it("should return a new object when the state is changed with an action", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request);
        return { state, data: state.data };
      });
      await advance();
      calls[0].succeed(user);
      await settle();
      const first = result.current.state;

      act(() => {
        result.current.state.setData({ id: 2, name: "Other" });
      });

      expect(result.current.state).not.toBe(first);
      expect(result.current.state.data).toStrictEqual({ id: 2, name: "Other" });
    });
    it("should leave the object of the previous render as it was", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request);
        return { state, data: state.data, loading: state.loading };
      });
      await advance();
      const first = result.current.state;
      calls[0].succeed(user);
      await settle();

      expect(first.data).toBeNull();
      expect(first.loading).toBeTrue();
      expect(result.current.state.loading).toBeFalse();
    });
    it("should return a new object for every field which changes", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request, { dependencyTracking: false });
        return state;
      });
      await advance();
      calls[0].succeed(user);
      await settle();

      const changes: [name: string, change: () => void][] = [
        ["data", () => result.current.setData({ id: 3, name: "Third" })],
        ["error", () => result.current.setError(new Error("Changed"))],
        ["loading", () => result.current.setLoading(true)],
        ["status", () => result.current.setStatus(201)],
        ["success", () => result.current.setSuccess(false)],
        ["extra", () => result.current.setExtra({ headers: { changed: "true" } })],
        ["retries", () => result.current.setRetries(4)],
        ["responseTimestamp", () => result.current.setResponseTimestamp(new Date(10))],
        ["requestTimestamp", () => result.current.setRequestTimestamp(new Date(20))],
      ];

      changes.forEach(([name, change]) => {
        const previous = result.current;
        act(change);
        expect(result.current, name).not.toBe(previous);
      });
      expect(result.current.retries).toBe(4);
      expect(result.current.status).toBe(201);
    });
    it("should return a new object when the bounce becomes active", async () => {
      const { result, rerender } = renderHook(
        ({ page }) => {
          const state = useFetch(request.setQueryParams({ page }), { bounce: true, bounceTime: 100 });
          return { state, active: state.bounce.active };
        },
        { initialProps: { page: 1 } },
      );
      await advance();
      calls[0].succeed(user);
      await settle();
      const first = result.current.state;
      expect(first.bounce.active).toBeFalse();

      rerender({ page: 2 });
      await advance();

      expect(result.current.state).not.toBe(first);
      expect(result.current.state.bounce.active).toBeTrue();
      expect(first.bounce.active).toBeFalse();

      await advance(100);
      expect(result.current.state.bounce.active).toBeFalse();
    });
  });

  describe("when the returned object is built again", () => {
    const names = [
      "data",
      "error",
      "loading",
      "status",
      "success",
      "extra",
      "retries",
      "responseTimestamp",
      "requestTimestamp",
      "bounce",
      "setData",
      "setError",
      "setLoading",
      "setStatus",
      "setSuccess",
      "setExtra",
      "setRetries",
      "setResponseTimestamp",
      "setRequestTimestamp",
      "clearState",
      "abort",
      "onSuccess",
      "onError",
      "onAbort",
      "onOfflineError",
      "onFinished",
      "onRequestStart",
      "onResponseStart",
      "onDownloadProgress",
      "onUploadProgress",
      "onRetry",
      "refetch",
    ];

    const renderBoth = async () => {
      const view = renderWhole();
      await advance();
      const loading = view.result.current;
      calls[0].succeed(user);
      await settle();
      return { ...view, loading, loaded: view.result.current };
    };

    it("should keep every field as its own property, in the same order", async () => {
      const { loading, loaded } = await renderBoth();

      expect(loaded).not.toBe(loading);
      expect(Object.keys(loading)).toStrictEqual(names);
      expect(Object.keys(loaded)).toStrictEqual(names);
    });
    it("should give the rest of the fields when some of them are taken out", async () => {
      const { loaded } = await renderBoth();

      const { data, ...rest } = loaded;
      const copy = { ...loaded };

      expect(data).toStrictEqual(user);
      expect(Object.keys(rest)).toStrictEqual(names.slice(1));
      expect(copy.data).toStrictEqual(user);
      expect(copy.refetch).toBe(loaded.refetch);
      expect(Object.keys(copy)).toStrictEqual(names);
    });
    it("should keep the actions, the callbacks and the refetch of the previous object", async () => {
      const { loading, loaded } = await renderBoth();
      const functions = names.slice(10) as (keyof typeof loaded)[];

      functions.forEach((name) => {
        expect(loaded[name]).toBeFunction();
        expect(loaded[name]).toBe(loading[name]);
      });
    });
    it("should keep the bounce of the previous object while it did not change", async () => {
      const { loading, loaded } = await renderBoth();

      expect(loaded.bounce).toBe(loading.bounce);
      expect(loaded.bounce.active).toBeFalse();
      expect(loaded.bounce.reset).toBeFunction();
      expect(Object.keys(loaded.bounce)).toStrictEqual(["active", "reset", "throttle", "debounce"]);
    });
    it("should return a new bounce when it becomes active", async () => {
      const { result, rerender } = renderHook(
        ({ page }) => {
          const state = useFetch(request.setQueryParams({ page }), { bounce: true, bounceTime: 100 });
          return { state, active: state.bounce.active };
        },
        { initialProps: { page: 1 } },
      );
      await advance();
      calls[0].succeed(user);
      await settle();
      const first = result.current.state.bounce;

      rerender({ page: 2 });
      await advance();

      expect(result.current.state.bounce).not.toBe(first);
      expect(first.active).toBeFalse();
      expect(result.current.state.bounce.active).toBeTrue();
    });
    it("should track the fields read from every object it returned", async () => {
      const renders = { count: 0 };
      const { result } = renderHook(() => {
        renders.count += 1;
        return useFetch(request);
      });
      await advance();
      // Nothing was read, so the response does not render the hook
      calls[0].succeed(user);
      await settle();
      const rendersBefore = renders.count;

      // Read from the object of the first render, which is all it holds - the hook follows the field from now on
      expect(result.current.data).toBeNull();
      act(() => {
        result.current.setData({ id: 2, name: "Kacper" });
      });

      expect(renders.count).toBe(rendersBefore + 1);
      expect(result.current.data).toStrictEqual({ id: 2, name: "Kacper" });
    });
  });

  describe("when the helpers render again", () => {
    const renderHelpers = () => {
      const logger = client.loggerManager.initialize(client, "test");
      const dispatcher = client.fetchDispatcher;
      return renderHook(() => {
        const tracked = useTrackedState({
          logger,
          request,
          dispatcher,
          initialResponse: null,
          deepCompare: true,
          dependencyTracking: true,
        });
        const events = useRequestEvents({
          logger,
          request,
          dispatcher,
          actions: tracked[1],
          setCacheData: tracked[2].setCacheData,
          getIsDataProcessing: tracked[2].getIsDataProcessing,
        });
        return { tracked, events };
      });
    };

    it("should return the same tuples when nothing changed", () => {
      const { result, rerender } = renderHelpers();
      const first = result.current;

      rerender();

      expect(result.current.tracked).toBe(first.tracked);
      expect(result.current.events).toBe(first.events);
    });
    it("should keep the actions, the helpers and the listeners after the state changed", () => {
      const { result, rerender } = renderHelpers();
      const [, actions, helpers] = result.current.tracked;
      const [callbacks, listeners] = result.current.events;
      const helperFunctions = Object.values(helpers);
      const listenerFunctions = Object.values(listeners);

      act(() => {
        actions.setData(user);
      });
      rerender();

      expect(result.current.tracked[1]).toBe(actions);
      expect(Object.values(result.current.tracked[2])).toStrictEqual(helperFunctions);
      expect(result.current.events[0]).toBe(callbacks);
      expect(Object.values(result.current.events[1])).toStrictEqual(listenerFunctions);
      Object.values(result.current.tracked[2]).forEach((helper, index) => {
        expect(helper).toBe(helperFunctions[index]);
      });
      Object.values(result.current.events[1]).forEach((listener, index) => {
        expect(listener).toBe(listenerFunctions[index]);
      });
    });
    it("should keep the state when the cache brings what it already holds", () => {
      const { result, rerender } = renderHelpers();
      const response = {
        data: user,
        error: null,
        status: 200,
        success: true,
        extra: client.adapter.defaultExtra,
        requestTimestamp: 1000,
        responseTimestamp: 2000,
      };
      const details = { retries: 0, isCanceled: false, isOffline: false, willRetry: false };
      const write = () => {
        act(() => {
          result.current.tracked[2].setCacheData({
            ...response,
            ...details,
            version: client.cache.version,
            cacheKey: request.cacheKey,
            scope: request.scope,
            staleTime: request.staleTime,
            cacheTime: request.cacheTime,
            cached: true,
          } as Parameters<(typeof result.current.tracked)[2]["setCacheData"]>[0]);
        });
        rerender();
      };

      write();
      const [state] = result.current.tracked;
      expect(state.data).toStrictEqual(user);

      write();

      expect(result.current.tracked[0]).toBe(state);
      expect(result.current.tracked[0].data).toBe(state.data);
      expect(result.current.tracked[0].responseTimestamp).toBe(state.responseTimestamp);
    });
    it("should return a new tuple of the state when it is replaced", async () => {
      const { result, rerender } = renderHook(
        ({ id }) => {
          const logger = client.loggerManager.initialize(client, "test");
          return useTrackedState({
            logger,
            request: request.setQueryParams({ id }),
            dispatcher: client.fetchDispatcher,
            initialResponse: null,
            deepCompare: true,
            dependencyTracking: true,
            keepPreviousData: "clean",
          });
        },
        { initialProps: { id: 1 } },
      );
      const first = result.current;

      rerender({ id: 2 });

      expect(result.current).not.toBe(first);
      expect(result.current[0]).not.toBe(first[0]);
      expect(result.current[1]).toBe(first[1]);
    });
  });

  describe("when the handlers run after the next renders", () => {
    it("should refresh with the options of the latest render", async () => {
      const blur = () => {
        act(() => {
          client.appManager.setFocused(false);
        });
      };
      const { rerender } = renderWhole({ refresh: true, refreshTime: 1000, refetchBlurred: false });
      await advance();
      calls[0].succeed(user);
      await settle();
      blur();

      // The timer keeps running - refetchBlurred does not restart it
      rerender({ refresh: true, refreshTime: 1000, refetchBlurred: true });
      await advance(1000);

      expect(calls).toHaveLength(2);
      act(() => {
        client.appManager.setFocused(true);
      });
    });
    it("should bounce the request of the latest render", async () => {
      const { rerender } = renderHook(
        ({ page }) => {
          const { data } = useFetch(request.setQueryParams({ page }), { bounce: true, bounceTime: 100 });
          return data;
        },
        { initialProps: { page: 1 } },
      );
      await advance();
      calls[0].succeed(user);
      await settle();

      rerender({ page: 2 });
      await advance(50);
      rerender({ page: 3 });
      await advance(100);

      expect(calls).toHaveLength(2);
      expect(calls[1].request.queryParams).toStrictEqual({ page: 3 });
    });
    it("should answer the window events with the request of the latest render", async () => {
      const { rerender } = renderHook(
        ({ page, dependencies }) => {
          const { data } = useFetch(request.setQueryParams({ page }).setCacheKey("shared"), {
            refetchOnFocus: true,
            dependencies,
          });
          return data;
        },
        { initialProps: { page: 1, dependencies: [1] } },
      );
      await advance();
      calls[0].succeed(user);
      await settle();
      rerender({ page: 2, dependencies: [1] });
      await advance();
      calls.slice(1).forEach((call) => call.succeed(user));
      await settle();
      const callsBefore = calls.length;

      act(() => {
        client.appManager.setFocused(false);
        client.appManager.setFocused(true);
      });
      await advance();

      expect(calls).toHaveLength(callsBefore + 1);
      expect(calls.at(-1)?.request.queryParams).toStrictEqual({ page: 2 });
    });
    it("should call the callback registered by the latest render", async () => {
      const first = vi.fn();
      const second = vi.fn();
      const { rerender } = renderHook(
        ({ callback }) => {
          const { data, onSuccess } = useFetch(request);
          onSuccess(callback);
          return data;
        },
        { initialProps: { callback: first } },
      );
      await advance();
      rerender({ callback: second });
      calls[0].succeed(user);
      await settle();

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledOnce();
    });
  });
});
