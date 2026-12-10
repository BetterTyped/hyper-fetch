import type { LoggerMethods, RequestInstance } from "@hyper-fetch/core";
import type { UseRequestEventsReturnType, UseTrackedStateReturn } from "helpers";
import type { UseFetchReturnType } from "hooks/use-fetch";
import type { BounceController } from "utils/bounce-controller.utils";
import { createBounceController } from "utils/bounce-controller.utils";

// Imported from its file - the defaults are read when this module loads, before the index of the hook is ready
import { useFetchDefaultOptions } from "./use-fetch.constants";

/**
 * Data received by the suspended component is not fetched again when it mounts right after.
 * Responses waiting for the suspended component are dropped after this time - the component is gone.
 */
export const suspenseFreshTime = 1000;

type RefreshTimer = ReturnType<typeof setTimeout> | null;
export type FetchOptions = typeof useFetchDefaultOptions;

/**
 * Everything the hook keeps between the renders, with the handlers working on it. It is created with the first render
 * and kept in a single ref - React stores, compares and cleans up one hook instead of one for every value, and no
 * handler is created again by a render. Events and timers live longer than a single render, so the handlers read
 * the request and the options of the latest one.
 */
export type FetchStore<R extends RequestInstance, TSelected> = {
  logger: LoggerMethods;
  bounce: BounceController;
  refreshTimer: RefreshTimer;
  /** Async work started by a render checks it before it acts - StrictMode unmounts and mounts again, so it is set back */
  isMounted: boolean;
  isSuspenseResolved: boolean;

  /** Request, options and helpers of the latest render */
  request: R;
  options: FetchOptions;
  updateKey: string;
  /** Cache storage and dispatcher queues are keyed with the scope of the request */
  scopedCacheKey: string;
  scopedQueryKey: string;
  tracked: UseTrackedStateReturn<R, TSelected>[2];
  listeners: UseRequestEventsReturnType<R>[1];

  /** Inputs the fetching was handled for. They outlive the effects, to fetch once per mount and once per change. */
  fetchDependencies: unknown[] | null;
  /**
   * Groups of side effects with the inputs they were run for last, to redo only the ones which changed.
   * Emptied when the effects are cleaned up (unmount, StrictMode, hidden Activity), so they all run again.
   */
  events: { updateKey: string; disabled: boolean; unmount: VoidFunction } | null;
  windowEvents: {
    appManager: R["client"]["appManager"];
    refetchOnFocus: boolean;
    refetchOnBlur: boolean;
    refetchOnReconnect: boolean;
    unmount: VoidFunction;
  } | null;
  refreshInputs: unknown[] | null;

  /** What the hook returned last, with the parts it was built from - built again only when one of them changed */
  result: UseFetchReturnType<R, TSelected> | null;
  resultValues: UseFetchReturnType<R, TSelected> | null;
  resultActions: UseTrackedStateReturn<R, TSelected>[1] | null;
  resultCallbacks: UseRequestEventsReturnType<R>[0] | null;
  /** Stable identity - safe to use in the dependency arrays */
  refetch: VoidFunction;
  /** Effect mounting the hook and removing everything it started */
  mount: () => VoidFunction;
  /** Effect running the groups of side effects whose inputs changed */
  runGroups: () => VoidFunction;
};

export const haveInputsChanged = (previous: unknown[] | null, current: unknown[] | null) =>
  !previous ||
  !current ||
  previous.length !== current.length ||
  current.some((input, index) => !Object.is(input, previous[index]));

/**
 * The logger of the hooks of a client. Its methods only add the module to the log and pass it to the logger manager
 * the client has at that moment, so every hook of the client can use the same ones.
 */
const loggers = new WeakMap<object, LoggerMethods>();
const getLogger = (client: RequestInstance["client"]): LoggerMethods => {
  let logger = loggers.get(client);
  if (!logger) {
    logger = client.loggerManager.initialize(client, "useFetch");
    loggers.set(client, logger);
  }
  return logger;
};

/**
 * The bounce of the hooks which do not bounce. It never gets a call to hold, so it has nothing to tell apart
 * between the hooks: it is never active and its resets have nothing to drop. A hook gets a controller of its own
 * with the first render which turns the `bounce` option on.
 */
export const idleBounce = createBounceController(() => undefined);

export const createFetchStore = <R extends RequestInstance, TSelected>(request: R): FetchStore<R, TSelected> => {
  const logger = getLogger(request.client);

  // ******************
  // Fetching
  // ******************

  const handleFetch = (fetchOptions?: { force?: boolean }) => {
    const { request: currentRequest, options } = store;
    if (!options.disabled) {
      logger.debug({ title: `Fetching data`, type: "system", extra: { request: currentRequest } });
      // A forced fetch must not be deduplicated into an already running request: that request
      // started earlier, so its response can be older than the state that prompted the call.
      // Manual refetch() promises data at least as fresh as the moment it was called.
      const requestToAdd = fetchOptions?.force ? currentRequest.setDeduplicate(false) : currentRequest;
      currentRequest.client.fetchDispatcher.add(requestToAdd as unknown as R);
    } else {
      logger.debug({ title: `Cannot add to fetch queue`, type: "system", extra: { disabled: options.disabled } });
    }
  };

  /** Called by the events, the timers and the bounce - without arguments, whatever they pass */
  const fetchLatest = () => handleFetch();

  // ******************
  // Refreshing
  // ******************

  const clearRefreshTimer = () => {
    if (store.refreshTimer !== null) {
      clearTimeout(store.refreshTimer);
      store.refreshTimer = null;
    }
  };

  const performRefresh = () => {
    const { request: currentRequest, options, scopedQueryKey } = store;
    const { fetchDispatcher: dispatcher, appManager } = currentRequest.client;
    const isBlurred = !appManager.isFocused;

    // If window tab is not active should we refresh the cache
    const isFetching = dispatcher.hasRunningRequests(scopedQueryKey);
    const isQueued = dispatcher.getIsActiveQueue(scopedQueryKey);
    const isActive = isFetching || isQueued;
    const canRefreshBlurred = isBlurred && options.refetchBlurred && !isActive;
    const canRefreshFocused = !isBlurred && !isActive;

    if (canRefreshBlurred || canRefreshFocused) {
      handleFetch();
      logger.debug({ title: `Performing refresh request`, type: "system", extra: { request: currentRequest } });
    }

    // Start new refresh counter
    handleRefresh();
  };

  const handleRefreshTimeout = () => {
    store.refreshTimer = null;
    // Timer outlives the render which started it - the latest options and request are used
    performRefresh();
  };

  function handleRefresh() {
    clearRefreshTimer();

    const { refresh, disabled, refreshTime } = store.options;
    // `refetch()` can be called after the unmount - nothing would clear the timer of an unmounted hook
    if (!refresh || disabled || !store.isMounted) {
      return;
    }

    store.refreshTimer = setTimeout(handleRefreshTimeout, refreshTime);
  }

  // ******************
  // Fetching lifecycle
  // ******************

  // This help us to check for currently running requests
  const getIsFetchingIdentity = () => {
    const { request: currentRequest, scopedQueryKey } = store;
    // We need to check if the queryKey have the same cacheKey elements ongoing
    return currentRequest.client.fetchDispatcher
      .getRunningRequests(scopedQueryKey)
      .some((running) => running.request.cacheKey === currentRequest.cacheKey);
  };

  const initialFetchData = () => {
    const { request: currentRequest, options, scopedCacheKey, tracked } = store;
    const { cache } = currentRequest.client;
    const { suspense, revalidate } = options;
    const hasStaleData = tracked.getStaleStatus();
    const isFetching = getIsFetchingIdentity();
    // Suspended component already waited for this response - do not ask for it again right after mounting
    const cacheTimestamp = cache.get(scopedCacheKey)?.responseTimestamp;
    const isFreshSuspenseData =
      suspense &&
      (store.isSuspenseResolved ||
        (typeof cacheTimestamp === "number" && Date.now() - cacheTimestamp < suspenseFreshTime));
    store.isSuspenseResolved = false;

    if (!(revalidate || hasStaleData) || isFetching || isFreshSuspenseData) {
      return;
    }

    // Without revalidation only stale data is fetched. Data kept only in the lazy storage (IndexedDB, AsyncStorage)
    // is read asynchronously, so it is awaited first - fresh persisted data needs no request.
    const isLazyDataPending = !revalidate && !suspense && !!cache.lazyStorage && !cache.storage.get(scopedCacheKey);
    if (!isLazyDataPending) {
      handleFetch();
      return;
    }

    const handledDependencies = store.fetchDependencies;
    const fetchWhenStale = () => {
      // The request or the options changed meanwhile - their own lifecycle takes over
      if (!store.isMounted || haveInputsChanged(handledDependencies, store.fetchDependencies)) {
        return;
      }
      if (store.tracked.getStaleStatus() && !getIsFetchingIdentity()) {
        handleFetch();
      }
    };
    cache.getLazyResource(scopedCacheKey).then(fetchWhenStale, fetchWhenStale);
  };

  const updateFetchData = () => {
    const { request: currentRequest, options, tracked, bounce: bounceController } = store;
    const { revalidate, bounce, bounceType, bounceTime, bounceTimeout } = options;
    const hasStaleData = tracked.getStaleStatus();
    const shouldUpdate = !revalidate ? hasStaleData : true;

    if (shouldUpdate) {
      /**
       * Only the updates are bounced - the initial request is sent right away
       */
      if (bounce) {
        logger.debug({
          title: `Bounce request with ${bounceType}`,
          type: "system",
          extra: { queryKey: currentRequest.queryKey, request: currentRequest },
        });
        // Bounced callback can run after the next renders - it uses the latest request and options
        if (bounceType === "throttle") {
          bounceController.throttle(fetchLatest, bounceTime, bounceTimeout as number | false);
        } else {
          bounceController.debounce(fetchLatest, bounceTime);
        }
      } else {
        handleFetch();
      }
    }
  };

  /**
   * Effects can run again without any change - on StrictMode remount or when the hidden <Activity> is revealed.
   * We compare the dependencies with the ones already handled, to fetch once on mount and once per change.
   */
  const handleFetchLifecycle = (currentDependencies: unknown[]) => {
    const previousDependencies = store.fetchDependencies;
    store.fetchDependencies = currentDependencies;

    if (!previousDependencies) {
      initialFetchData();
      return;
    }

    if (haveInputsChanged(previousDependencies, currentDependencies)) {
      updateFetchData();
    }
  };

  // ******************
  // Events
  // ******************

  const handleMountEvents = () => {
    const { request: currentRequest, scopedCacheKey, listeners } = store;
    const { cache } = currentRequest.client;
    listeners.addCacheDataListener(currentRequest);
    listeners.addLifecycleListeners(currentRequest);

    // Invalidation and deletion are emitted by the request cache key, which is shared between the scopes.
    // The event carries the key of the changed element - only our own one has to be fetched again.
    const handleCacheChange = (changedKey: string) => {
      if (changedKey === scopedCacheKey) {
        handleFetch();
      }
    };
    const invalidateUnmount = cache.events.onInvalidateByKey(currentRequest.cacheKey, handleCacheChange);
    const deletionUnmount = cache.events.onDeleteByKey(currentRequest.cacheKey, handleCacheChange);

    return () => {
      listeners.clearCacheDataListener();
      invalidateUnmount();
      deletionUnmount();
    };
  };

  // The request and the other options can change without re-registering - they are read when the event happens
  const handleWindowEvent = () => {
    if (!store.options.disabled) {
      handleFetch();
      handleRefresh();
    }
  };

  /**
   * The window events are listened for only while their option is turned on - hundreds of mounted hooks which
   * do not refetch on focus are not called with every focus of the window.
   */
  const handleWindowEvents = () => {
    const { appManager } = store.request.client;
    const { refetchOnFocus, refetchOnBlur, refetchOnReconnect } = store.options;
    const focusUnmount = refetchOnFocus ? appManager.events.onFocus(handleWindowEvent) : null;
    const blurUnmount = refetchOnBlur ? appManager.events.onBlur(handleWindowEvent) : null;
    const onlineUnmount = refetchOnReconnect ? appManager.events.onOnline(handleWindowEvent) : null;

    return () => {
      focusUnmount?.();
      blurUnmount?.();
      onlineUnmount?.();
    };
  };

  // ******************
  // Lifecycle
  // ******************

  const unmount = () => {
    const currentStore = store;
    currentStore.isMounted = false;
    // Timers must not outlive the component
    currentStore.bounce.clear();
    clearRefreshTimer();
    currentStore.refreshInputs = null;
    currentStore.events?.unmount();
    currentStore.events = null;
    currentStore.windowEvents?.unmount();
    currentStore.windowEvents = null;
  };

  /**
   * Listeners of the groups which changed are removed in the cleanup, before any effect of the commit runs - the hooks
   * rendered with this one must not reach the listeners of a key which is not shown anymore.
   */
  const removeChangedGroups = () => {
    const { events, windowEvents, options, updateKey, request: currentRequest } = store;

    if (events && (events.updateKey !== updateKey || events.disabled !== options.disabled)) {
      events.unmount();
      store.events = null;
    }
    if (
      windowEvents &&
      (windowEvents.appManager !== currentRequest.client.appManager ||
        windowEvents.refetchOnFocus !== options.refetchOnFocus ||
        windowEvents.refetchOnBlur !== options.refetchOnBlur ||
        windowEvents.refetchOnReconnect !== options.refetchOnReconnect)
    ) {
      windowEvents.unmount();
      store.windowEvents = null;
    }
  };

  const store: FetchStore<R, TSelected> = {
    logger,
    bounce: idleBounce,
    refreshTimer: null,
    isMounted: false,
    isSuspenseResolved: false,
    request,
    options: useFetchDefaultOptions,
    updateKey: "",
    scopedCacheKey: "",
    scopedQueryKey: "",
    tracked: null as unknown as UseTrackedStateReturn<R, TSelected>[2],
    listeners: null as unknown as UseRequestEventsReturnType<R>[1],
    fetchDependencies: null,
    events: null,
    windowEvents: null,
    refreshInputs: null,
    result: null,
    resultValues: null,
    resultActions: null,
    resultCallbacks: null,
    refetch: () => {
      handleFetch({ force: true });
      handleRefresh();
    },
    /**
     * Mounts the hook and removes everything it started. The groups are emptied, so all of them run again
     * when the hook is mounted again (StrictMode, revealed Activity).
     */
    mount: () => {
      store.isMounted = true;
      return unmount;
    },
    /**
     * The four groups of side effects, in the order they depend on each other: the events of the request,
     * the window events, the fetching and the refresh timer. Each group is redone only when its own inputs changed.
     */
    runGroups: () => {
      const { updateKey, options } = store;
      const { disabled, refetchOnFocus, refetchOnBlur, refetchOnReconnect, refresh, refreshTime } = options;

      /**
       * Initialization of the events related to data exchange with cache and queue
       * This allows to share the state with other hooks and keep it related
       */
      if (!store.events) {
        store.events = { updateKey, disabled, unmount: handleMountEvents() };
      }

      if (!store.windowEvents) {
        store.windowEvents = {
          appManager: store.request.client.appManager,
          refetchOnFocus,
          refetchOnBlur,
          refetchOnReconnect,
          unmount: handleWindowEvents(),
        };
      }

      /**
       * Initial fetch triggered once data is stale or we use the refetch strategy
       * and the fetching logic for updates handling
       */
      const fetchDependencies = [updateKey, disabled, ...options.dependencies];
      handleFetchLifecycle(fetchDependencies);

      /**
       * Refresh lifecycle handler
       */
      const refreshInputs = [refresh, refreshTime, ...fetchDependencies];
      if (haveInputsChanged(store.refreshInputs, refreshInputs)) {
        store.refreshInputs = refreshInputs;
        handleRefresh();
      }

      return removeChangedGroups;
    },
  };

  return store;
};
