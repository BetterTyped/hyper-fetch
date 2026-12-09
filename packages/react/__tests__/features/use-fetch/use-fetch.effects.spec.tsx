import { act, render, renderHook } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";
import { Activity, StrictMode } from "react";

import { client, createRequest } from "../../utils";
import { advance, countListeners, gateRequest, settle } from "../../utils/gate.utils";

type User = { id: number };

type Props = {
  id: number;
  disabled?: boolean;
  dependencies?: unknown[];
  refresh?: boolean;
  refreshTime?: number;
  refetchOnFocus?: boolean;
  refetchOnBlur?: boolean;
  refetchOnReconnect?: boolean;
};

const REFRESH_TIME = 1000;

/**
 * The hook has four groups of side effects: the events of its request, the window events, the fetching and the
 * refresh timer. Each of them is redone only when one of its own inputs changes - an option of another group
 * must not resubscribe, refetch or restart anything.
 */
describe("useFetch [ Effects ]", () => {
  let request = createRequest<User, any, "/users/:id">({ endpoint: "/users/:id" });
  let calls = gateRequest(request);
  let baseline = countListeners(client);

  const renderUser = (initialProps: Props, isStrict = false) =>
    renderHook(
      ({ id, ...options }: Props) => {
        const { data } = useFetch(request.setParams({ id }), options);
        return data;
      },
      { initialProps, wrapper: isStrict ? StrictMode : undefined },
    );

  /** Mounts the hook and answers its first request, so nothing is in flight */
  const renderSettledUser = async (initialProps: Props, isStrict = false) => {
    const view = renderUser(initialProps, isStrict);
    await advance();
    calls[0].succeed({ id: initialProps.id });
    await settle();
    return view;
  };

  /** Listeners added to the emitters of the client from now on */
  const watchSubscriptions = () => {
    const cache = vi.spyOn(client.cache.emitter, "on");
    const requestManager = vi.spyOn(client.requestManager.emitter, "on");
    const appManager = vi.spyOn(client.appManager.emitter, "on");

    return () => ({
      cache: cache.mock.calls.length,
      requestManager: requestManager.mock.calls.length,
      appManager: appManager.mock.calls.length,
    });
  };

  /** Listeners of the hooks - the ones the client holds on its own are left out */
  const getListeners = () => {
    const counts = countListeners(client);
    return {
      cache: counts.cache - baseline.cache,
      requestManager: counts.requestManager - baseline.requestManager,
      appManager: counts.appManager - baseline.appManager,
    };
  };

  const focusWindow = () => {
    act(() => {
      client.appManager.setFocused(true);
    });
  };

  const answerLastCall = async (id = 1) => {
    calls.at(-1)?.succeed({ id });
    await settle();
  };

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

  describe("when nothing changes between the renders", () => {
    it("should not subscribe, fetch or restart the refresh timer", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderSettledUser(props);
      const getAdded = watchSubscriptions();
      await advance(REFRESH_TIME / 2);

      view.rerender({ ...props });
      view.rerender({ ...props });
      await advance();

      expect(getAdded()).toStrictEqual({ cache: 0, requestManager: 0, appManager: 0 });
      expect(calls).toHaveLength(1);

      // The timer started with the mount is still the one running
      await advance(REFRESH_TIME / 2);
      expect(calls).toHaveLength(2);
    });
  });

  describe("when only the refresh options change", () => {
    it("should not subscribe to the events again", async () => {
      const view = await renderSettledUser({ id: 1, refetchOnFocus: true });
      const listeners = getListeners();
      const getAdded = watchSubscriptions();

      view.rerender({ id: 1, refetchOnFocus: true, refresh: true, refreshTime: REFRESH_TIME });
      await advance();

      expect(getAdded()).toStrictEqual({ cache: 0, requestManager: 0, appManager: 0 });
      expect(getListeners()).toStrictEqual(listeners);
    });

    it("should not send a request", async () => {
      const view = await renderSettledUser({ id: 1 });

      view.rerender({ id: 1, refresh: true, refreshTime: REFRESH_TIME });
      await advance();

      expect(calls).toHaveLength(1);
    });

    it("should start the timer when the refresh is turned on", async () => {
      const view = await renderSettledUser({ id: 1 });

      view.rerender({ id: 1, refresh: true, refreshTime: REFRESH_TIME });
      await advance(REFRESH_TIME - 1);
      expect(calls).toHaveLength(1);

      await advance(1);
      expect(calls).toHaveLength(2);
    });

    it("should stop the timer when the refresh is turned off", async () => {
      const view = await renderSettledUser({ id: 1, refresh: true, refreshTime: REFRESH_TIME });

      view.rerender({ id: 1, refresh: false, refreshTime: REFRESH_TIME });
      await advance(REFRESH_TIME * 2);

      expect(calls).toHaveLength(1);
    });

    it("should count the new refresh time from the change", async () => {
      const view = await renderSettledUser({ id: 1, refresh: true, refreshTime: REFRESH_TIME });
      await advance(REFRESH_TIME / 2);

      view.rerender({ id: 1, refresh: true, refreshTime: REFRESH_TIME * 2 });
      // The moment the previous timer would have fired
      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(1);

      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(2);
    });
  });

  describe("when only the window event options change", () => {
    it("should not send a request", async () => {
      const view = await renderSettledUser({ id: 1 });

      view.rerender({ id: 1, refetchOnFocus: true });
      view.rerender({ id: 1, refetchOnFocus: true, refetchOnBlur: true, refetchOnReconnect: true });
      await advance();

      expect(calls).toHaveLength(1);
    });

    it("should not subscribe to the events of the request again", async () => {
      const view = await renderSettledUser({ id: 1 });
      const getAdded = watchSubscriptions();

      view.rerender({ id: 1, refetchOnFocus: true });
      await advance();

      expect(getAdded()).toStrictEqual({ cache: 0, requestManager: 0, appManager: 1 });
    });

    it("should keep the window events which did not change", async () => {
      const view = await renderSettledUser({ id: 1, refetchOnFocus: true });

      view.rerender({ id: 1, refetchOnFocus: true, refetchOnReconnect: true });
      await advance();
      focusWindow();
      await advance();

      expect(getListeners().appManager).toBe(2);
      expect(calls).toHaveLength(2);
    });

    it("should not restart the refresh timer", async () => {
      const view = await renderSettledUser({ id: 1, refresh: true, refreshTime: REFRESH_TIME });
      await advance(REFRESH_TIME / 2);

      view.rerender({ id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true });
      await advance(REFRESH_TIME / 2);

      expect(calls).toHaveLength(2);
    });
  });

  describe("when only the dependencies change", () => {
    it("should send one request", async () => {
      const view = await renderSettledUser({ id: 1, dependencies: [1] });

      view.rerender({ id: 1, dependencies: [2] });
      await advance();

      expect(calls).toHaveLength(2);
    });

    it("should not subscribe to any events again", async () => {
      const view = await renderSettledUser({ id: 1, dependencies: [1], refetchOnFocus: true });
      const listeners = getListeners();
      const added = vi.spyOn(client.cache.emitter, "on");
      const addedWindow = vi.spyOn(client.appManager.emitter, "on");

      view.rerender({ id: 1, dependencies: [2], refetchOnFocus: true });
      await advance();
      await answerLastCall();

      expect(added).not.toHaveBeenCalled();
      expect(addedWindow).not.toHaveBeenCalled();
      expect(getListeners()).toStrictEqual(listeners);
    });

    it("should count the refresh time from the change", async () => {
      const view = await renderSettledUser({
        id: 1,
        dependencies: [1],
        refresh: true,
        refreshTime: REFRESH_TIME,
      });
      await advance(REFRESH_TIME / 2);

      view.rerender({ id: 1, dependencies: [2], refresh: true, refreshTime: REFRESH_TIME });
      await advance();
      await answerLastCall();
      expect(calls).toHaveLength(2);

      // The moment the timer started with the mount would have fired
      await advance(REFRESH_TIME / 2);
      expect(calls).toHaveLength(2);

      await advance(REFRESH_TIME / 2);
      expect(calls).toHaveLength(3);
    });
  });

  describe("when the key changes", () => {
    it("should move the events of the request to the new key and keep the window events", async () => {
      const view = await renderSettledUser({ id: 1, refetchOnFocus: true });
      const listeners = getListeners();
      const addedWindow = vi.spyOn(client.appManager.emitter, "on");

      view.rerender({ id: 2, refetchOnFocus: true });
      await advance();
      await answerLastCall(2);

      expect(addedWindow).not.toHaveBeenCalled();
      expect(getListeners()).toStrictEqual(listeners);
      expect(view.result.current).toStrictEqual({ id: 2 });
    });

    it("should send one request and count the refresh time from the change", async () => {
      const view = await renderSettledUser({ id: 1, refresh: true, refreshTime: REFRESH_TIME });
      await advance(REFRESH_TIME / 2);

      view.rerender({ id: 2, refresh: true, refreshTime: REFRESH_TIME });
      await advance();
      await answerLastCall(2);
      expect(calls.map((call) => call.request.endpoint)).toStrictEqual(["/users/1", "/users/2"]);

      await advance(REFRESH_TIME / 2);
      expect(calls).toHaveLength(2);

      await advance(REFRESH_TIME / 2);
      expect(calls.map((call) => call.request.endpoint)).toStrictEqual(["/users/1", "/users/2", "/users/2"]);
    });
  });

  describe("when the hook gets disabled", () => {
    it("should stop the refresh timer and keep the window events", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderSettledUser(props);
      const addedWindow = vi.spyOn(client.appManager.emitter, "on");

      view.rerender({ ...props, disabled: true });
      await advance(REFRESH_TIME * 2);
      focusWindow();
      await advance();

      expect(addedWindow).not.toHaveBeenCalled();
      expect(getListeners().appManager).toBe(1);
      expect(calls).toHaveLength(1);
    });

    it("should fetch and refresh again once it is enabled", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME };
      const view = await renderSettledUser(props);

      view.rerender({ ...props, disabled: true });
      await advance(REFRESH_TIME * 2);
      view.rerender({ ...props, disabled: false });
      await advance();
      await answerLastCall();
      expect(calls).toHaveLength(2);

      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(3);
    });
  });

  describe("when rendered in StrictMode", () => {
    it("should run every group once", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const getAdded = watchSubscriptions();

      await renderSettledUser(props, true);

      expect(calls).toHaveLength(1);
      expect(getListeners()).toStrictEqual({ cache: 3, requestManager: 2, appManager: 1 });
      // Mounted, unmounted and mounted again - the second mount subscribes like the first one
      expect(getAdded()).toStrictEqual({ cache: 6, requestManager: 4, appManager: 2 });
    });

    it("should run one refresh timer", async () => {
      await renderSettledUser({ id: 1, refresh: true, refreshTime: REFRESH_TIME }, true);

      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(2);
      await answerLastCall();

      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(3);
    });

    it("should refetch once for a window event", async () => {
      await renderSettledUser({ id: 1, refetchOnFocus: true }, true);

      focusWindow();
      await advance();

      expect(calls).toHaveLength(2);
    });

    it("should redo only the group which changed", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderSettledUser(props, true);
      const getAdded = watchSubscriptions();
      await advance(REFRESH_TIME / 2);

      view.rerender({ ...props, refetchOnReconnect: true });
      await advance(REFRESH_TIME / 2);

      // The window events are one group - the focus listener is added again next to the new one
      expect(getAdded()).toStrictEqual({ cache: 0, requestManager: 0, appManager: 2 });
      expect(calls).toHaveLength(2);
    });
  });

  describe("when hidden and revealed with Activity", () => {
    const View = (props: Props) => {
      const { id, ...options } = props;
      const { data } = useFetch(request.setParams({ id }), options);
      return <div>{data?.id}</div>;
    };
    const App = ({ hidden, ...props }: Props & { hidden: boolean }) => (
      <Activity mode={hidden ? "hidden" : "visible"}>
        <View {...props} />
      </Activity>
    );

    const renderApp = async (props: Props) => {
      const view = render(<App {...props} hidden={false} />);
      await advance();
      calls[0].succeed({ id: props.id });
      await settle();
      return view;
    };

    it("should stop every group while it is hidden", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderApp(props);

      view.rerender(<App {...props} hidden />);
      await advance(REFRESH_TIME * 2);
      focusWindow();
      await advance();

      expect(getListeners()).toStrictEqual({ cache: 0, requestManager: 0, appManager: 0 });
      expect(calls).toHaveLength(1);
    });

    it("should run every group once when it is revealed", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderApp(props);
      const listeners = getListeners();

      view.rerender(<App {...props} hidden />);
      await advance(REFRESH_TIME * 2);
      view.rerender(<App {...props} hidden={false} />);
      await advance();

      expect(getListeners()).toStrictEqual(listeners);
      expect(calls).toHaveLength(1);

      await advance(REFRESH_TIME - 1);
      expect(calls).toHaveLength(1);
      await advance(1);
      expect(calls).toHaveLength(2);
    });

    it("should run every group once when an option of one group changed while it was hidden", async () => {
      const props = { id: 1, refresh: true, refreshTime: REFRESH_TIME, refetchOnFocus: true };
      const view = await renderApp(props);
      const listeners = getListeners();

      view.rerender(<App {...props} hidden />);
      view.rerender(<App {...props} refetchOnReconnect hidden />);
      await advance();
      view.rerender(<App {...props} refetchOnReconnect hidden={false} />);
      await advance();

      expect(getListeners()).toStrictEqual({ ...listeners, appManager: 2 });
      expect(calls).toHaveLength(1);

      await advance(REFRESH_TIME);
      expect(calls).toHaveLength(2);
      await answerLastCall();

      focusWindow();
      await advance();
      expect(calls).toHaveLength(3);
    });
  });
});
