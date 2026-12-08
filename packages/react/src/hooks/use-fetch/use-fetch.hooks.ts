import type {
  CacheValueType,
  LoggerMethods,
  RequestInstance,
  ExtractAdapterStatusType,
  ExtractAdapterType,
  ExtractAdapterExtraType,
  ExtractErrorType,
  ExtractResponseType,
} from "@hyper-fetch/core";
import { scopeKey } from "@hyper-fetch/core";
import { useRequestEvents, useTrackedState } from "helpers";
import type { UseFetchOptionsType, UseFetchReturnType } from "hooks/use-fetch";
import { useProvider } from "provider";
import { useEffect, useRef, useState } from "react";
import { createTrackedProxy, getBounceData } from "utils";
import type { BounceController } from "utils/bounce-controller.utils";
import { createBounceController } from "utils/bounce-controller.utils";
import { keyReplacer } from "utils/key.utils";
import { isSameScope } from "utils/scope.utils";

// Imported from its file - the defaults are read when this module loads, before the index of the hook is ready
import { useFetchDefaultOptions } from "./use-fetch.constants";

type SuspenseEntry = { promise: Promise<void>; resolve: () => void; cleanup: () => void };
type SuspenseResult = Pick<
  CacheValueType<any, any>,
  "data" | "error" | "status" | "extra" | "success" | "retries" | "responseTimestamp" | "requestTimestamp"
> & { receivedTimestamp: number };
type SuspenseStore = { promises: Map<string, SuspenseEntry>; results: Map<string, SuspenseResult> };

/**
 * Suspended components lose their state, so the pending promises and the responses that are not stored in the cache
 * have to live outside of them. They are kept per cache instance - every client (and every cleared client)
 * has its own store, so responses never leak between the clients.
 */
const suspenseStores = new WeakMap<object, SuspenseStore>();
const getSuspenseStore = (cache: object): SuspenseStore => {
  let store = suspenseStores.get(cache);
  if (!store) {
    store = { promises: new Map(), results: new Map() };
    suspenseStores.set(cache, store);
  }
  return store;
};

/**
 * Data received by the suspended component is not fetched again when it mounts right after.
 * Responses waiting for the suspended component are dropped after this time - the component is gone.
 */
const suspenseFreshTime = 1000;

type OptionsSource = Record<string, unknown> | undefined;

const optionNames = Object.keys(useFetchDefaultOptions);
const defaultOptions: Record<string, unknown> = useFetchDefaultOptions;

/**
 * Every option is taken from the hook, then from the provider and then from the defaults.
 * Options passed as `undefined` (e.g. forwarded optional props) fall back instead of overriding the next source.
 */
const mergeOptions = <T extends object>(globalOptions: object | undefined, options: object | undefined): T => {
  // Nothing to merge - the defaults are only read, so they can be used as they are
  if (!options && !globalOptions) {
    return defaultOptions as T;
  }

  const hookOptions = options as OptionsSource;
  const providerOptions = globalOptions as OptionsSource;
  const merged: Record<string, unknown> = {};

  for (const name of optionNames) {
    const hookValue = hookOptions?.[name];
    if (hookValue !== undefined) {
      merged[name] = hookValue;
    } else {
      const providerValue = providerOptions?.[name];
      merged[name] = providerValue !== undefined ? providerValue : defaultOptions[name];
    }
  }
  return merged as T;
};

/**
 * The replacer is there for the `BigInt` values only, and a replacer function makes the serialization several times
 * slower. Requests without a `BigInt` give the same result without it, so it is used only when the plain
 * serialization refuses the value.
 */
const serializeRequest = (request: RequestInstance): string => {
  const json = request.toJSON();
  try {
    return JSON.stringify(json);
  } catch {
    return JSON.stringify(json, keyReplacer);
  }
};

type UpdateKeyEntry = { key: string; isMockerEnabled: boolean; hasMock: boolean };

/**
 * The key tells when the request of the hook has changed. Building it means serializing the whole request, so it is
 * kept for the instance - a request passed again (created outside of the component or memoized) is not serialized
 * with every render. Requests are immutable, apart from their mock, which is set in place and so it is checked.
 * Other instances are still compared by their values, as their keys are built from them.
 */
const updateKeys = new WeakMap<RequestInstance, UpdateKeyEntry>();
const getUpdateKey = (request: RequestInstance): string => {
  const { isMockerEnabled } = request;
  const hasMock = !!request.unstable_mock;
  const entry = updateKeys.get(request);

  if (entry && entry.isMockerEnabled === isMockerEnabled && entry.hasMock === hasMock) {
    return entry.key;
  }

  const key = serializeRequest(request);
  updateKeys.set(request, { key, isMockerEnabled, hasMock });
  return key;
};

/** State keys which re-render the component only when it reads them */
const trackedKeys = [
  "data",
  "error",
  "loading",
  "status",
  "success",
  "extra",
  "retries",
  "responseTimestamp",
  "requestTimestamp",
] as const;

type RefreshTimer = ReturnType<typeof setTimeout> | null;

/** Handlers and options of the latest render, for the events and timers which live longer than a single render */
type LatestHandlers = {
  disabled: boolean;
  fetch: (options?: { force?: boolean }) => void;
  refresh: VoidFunction;
  restartRefresh: VoidFunction;
  refetch: VoidFunction;
};

/** A group of listeners with the inputs it was registered for */
type ListenersGroup = { inputs: unknown[]; unmount: VoidFunction };

/**
 * Everything the hook keeps between the renders. It is created with the first render and kept in a single ref -
 * React stores, compares and cleans up one hook instead of one for every value.
 */
type FetchStore = {
  logger: LoggerMethods;
  bounce: BounceController;
  refreshTimer: RefreshTimer;
  /** Async work started by a render checks it before it acts - StrictMode unmounts and mounts again, so it is set back */
  isMounted: boolean;
  isSuspenseResolved: boolean;
  latest: LatestHandlers;
  /** Stable identity - safe to use in the dependency arrays */
  refetch: VoidFunction;
  /** Inputs the fetching was handled for. They outlive the effects, to fetch once per mount and once per change. */
  fetchDependencies: unknown[] | null;
  /**
   * Groups of side effects with the inputs they were run for last, to redo only the ones which changed.
   * Emptied when the effects are cleaned up (unmount, StrictMode, hidden Activity), so they all run again.
   */
  events: ListenersGroup | null;
  windowEvents: ListenersGroup | null;
  refreshInputs: unknown[] | null;
  /** Inputs of the latest render - the cleanup of the previous one reads them to find the groups to remove */
  eventsInputs: unknown[];
  windowEventsInputs: unknown[];
};

const haveInputsChanged = (previous: unknown[] | null, current: unknown[] | null) =>
  !previous ||
  !current ||
  previous.length !== current.length ||
  current.some((input, index) => !Object.is(input, previous[index]));

/**
 * This hook aims to retrieve data from the server. It automatically fetches on mount and
 * refetches based on dependencies, with support for caching, polling, and suspense.
 * @param request Request instance
 * @param options Hook options
 * @returns
 */
export const useFetch = <R extends RequestInstance, TSelected = ExtractResponseType<R>>(
  request: R,
  options?: UseFetchOptionsType<R, TSelected>,
): UseFetchReturnType<R, TSelected> => {
  // Build the configuration options
  const { config: globalConfig } = useProvider();
  const {
    suspense,
    dependencies,
    disabled,
    dependencyTracking,
    revalidate,
    initialResponse,
    keepPreviousData,
    refresh,
    refreshTime,
    refetchBlurred,
    refetchOnBlur,
    refetchOnFocus,
    refetchOnReconnect,
    bounce,
    bounceType,
    bounceTime,
    bounceTimeout,
    deepCompare,
    structuralSharing,
    throwOnError,
  } = mergeOptions<typeof useFetchDefaultOptions & UseFetchOptionsType<R, TSelected>>(
    globalConfig.useFetchConfig,
    options,
  );

  const updateKey = getUpdateKey(request);

  const { cacheKey, queryKey, client } = request;
  const { cache, fetchDispatcher: dispatcher, appManager, loggerManager } = client;
  // Cache storage and dispatcher queues are keyed with the scope of the request
  const scopedCacheKey = scopeKey(cacheKey, request.scope);
  const scopedQueryKey = scopeKey(queryKey, request.scope);

  // The bounce state is the only one kept outside of the tracked state - it renders the hook when it changes
  const [, setBounceVersion] = useState(0);
  // The logger, the timers and the handled inputs are created once, with the first render
  const storeRef = useRef<FetchStore | null>(null);
  if (!storeRef.current) {
    const store: FetchStore = {
      logger: loggerManager.initialize(client, "useFetch"),
      bounce: createBounceController(() => setBounceVersion((version) => version + 1)),
      refreshTimer: null,
      isMounted: false,
      isSuspenseResolved: false,
      latest: null as unknown as LatestHandlers,
      refetch: () => store.latest.refetch(),
      fetchDependencies: null,
      events: null,
      windowEvents: null,
      refreshInputs: null,
      eventsInputs: [],
      windowEventsInputs: [],
    };
    storeRef.current = store;
  }
  const fetchStore = storeRef.current;
  const { logger, bounce: bounceController } = fetchStore;
  const isThrottled = bounceType === "throttle";

  /**
   * State handler with optimization for re-rendering, that hooks into the cache state and dispatchers queues
   */
  const [
    state,
    actions,
    {
      setRenderKey,
      setCacheData,
      getStaleStatus,
      getIsDataProcessing,
      getIsWaitingForRetry,
      selectData,
      getResponseDetails,
    },
  ] = useTrackedState<R, TSelected>({
    logger,
    request: request as unknown as R,
    dispatcher,
    initialResponse,
    deepCompare,
    dependencyTracking,
    keepPreviousData,
    disabled,
    revalidate,
    select: options?.select,
    structuralSharing,
  });

  /**
   * Handles the data exchange with the core logic - responses, loading, downloading etc
   */
  const [callbacks, listeners] = useRequestEvents<R>({
    logger,
    actions,
    request: request as unknown as R,
    dispatcher,
    setCacheData,
    getIsDataProcessing,
    getIsWaitingForRetry,
  });

  const { addCacheDataListener, addLifecycleListeners, clearCacheDataListener } = listeners;

  // ******************
  // Fetching
  // ******************
  const handleFetch = (options?: { force?: boolean }) => {
    if (!disabled) {
      logger.debug({ title: `Fetching data`, type: "system", extra: { request } });
      // A forced fetch must not be deduplicated into an already running request: that request
      // started earlier, so its response can be older than the state that prompted the call.
      // Manual refetch() promises data at least as fresh as the moment it was called.
      const requestToAdd = options?.force ? request.setDeduplicate(false) : request;
      dispatcher.add(requestToAdd as unknown as R);
    } else {
      logger.debug({ title: `Cannot add to fetch queue`, type: "system", extra: { disabled } });
    }
  };

  // ******************
  // Refreshing
  // ******************

  function handleRefresh() {
    if (fetchStore.refreshTimer !== null) {
      clearTimeout(fetchStore.refreshTimer);
      fetchStore.refreshTimer = null;
    }

    if (!refresh || disabled) {
      return;
    }

    fetchStore.refreshTimer = setTimeout(() => {
      fetchStore.refreshTimer = null;
      // Timer outlives the render which started it - always use the latest options and request
      fetchStore.latest.refresh();
    }, refreshTime);
  }

  const performRefresh = () => {
    const isBlurred = !appManager.isFocused;

    // If window tab is not active should we refresh the cache
    const isFetching = dispatcher.hasRunningRequests(scopedQueryKey);
    const isQueued = dispatcher.getIsActiveQueue(scopedQueryKey);
    const isActive = isFetching || isQueued;
    const canRefreshBlurred = isBlurred && refetchBlurred && !isActive;
    const canRefreshFocused = !isBlurred && !isActive;

    if (canRefreshBlurred || canRefreshFocused) {
      handleFetch();
      logger.debug({ title: `Performing refresh request`, type: "system", extra: { request } });
    }

    // Start new refresh counter
    handleRefresh();
  };

  const handleRefetch = () => {
    handleFetch({ force: true });
    handleRefresh();
  };

  /**
   * Events and timers are registered once and live longer than a single render.
   * The store gives them the handlers and options from the latest render.
   */
  fetchStore.latest = {
    disabled,
    fetch: handleFetch,
    refresh: performRefresh,
    restartRefresh: handleRefresh,
    refetch: handleRefetch,
  };

  // ******************
  // Fetching lifecycle
  // ******************

  // This help us to check for currently running requests
  const getIsFetchingIdentity = () => {
    // We need to check if the queryKey have the same cacheKey elements ongoing
    return dispatcher.getRunningRequests(scopedQueryKey).some((running) => running.request.cacheKey === cacheKey);
  };

  const initialFetchData = () => {
    const hasStaleData = getStaleStatus();
    const isFetching = getIsFetchingIdentity();
    // Suspended component already waited for this response - do not ask for it again right after mounting
    const cacheTimestamp = cache.get(scopedCacheKey)?.responseTimestamp;
    const isFreshSuspenseData =
      suspense &&
      (fetchStore.isSuspenseResolved ||
        (typeof cacheTimestamp === "number" && Date.now() - cacheTimestamp < suspenseFreshTime));
    fetchStore.isSuspenseResolved = false;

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

    const handledDependencies = fetchStore.fetchDependencies;
    const fetchWhenStale = () => {
      // The request or the options changed meanwhile - their own lifecycle takes over
      if (!fetchStore.isMounted || haveInputsChanged(handledDependencies, fetchStore.fetchDependencies)) {
        return;
      }
      if (getStaleStatus() && !getIsFetchingIdentity()) {
        fetchStore.latest.fetch();
      }
    };
    cache.getLazyResource(scopedCacheKey).then(fetchWhenStale, fetchWhenStale);
  };

  const updateFetchData = () => {
    const hasStaleData = getStaleStatus();
    const shouldUpdate = !revalidate ? hasStaleData : true;

    if (shouldUpdate) {
      /**
       * Only the updates are bounced - the initial request is sent right away
       */
      if (bounce) {
        logger.debug({ title: `Bounce request with ${bounceType}`, type: "system", extra: { queryKey, request } });
        // Bounced callback can run after the next renders - it has to use the latest request and options
        const bouncedFetch = () => fetchStore.latest.fetch();
        if (isThrottled) {
          bounceController.throttle(bouncedFetch, bounceTime, bounceTimeout);
        } else {
          bounceController.debounce(bouncedFetch, bounceTime);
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
    const previousDependencies = fetchStore.fetchDependencies;
    fetchStore.fetchDependencies = currentDependencies;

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
    addCacheDataListener(request as unknown as R);
    addLifecycleListeners(request as unknown as R);

    // Invalidation and deletion are emitted by the request cache key, which is shared between the scopes.
    // The event carries the key of the changed element - only our own one has to be fetched again.
    const handleCacheChange = (changedKey: string) => {
      if (changedKey === scopedCacheKey) {
        fetchStore.latest.fetch();
      }
    };
    const invalidateUnmount = cache.events.onInvalidateByKey(cacheKey, handleCacheChange);
    const deletionUnmount = cache.events.onDeleteByKey(cacheKey, handleCacheChange);

    const unmount = () => {
      clearCacheDataListener();
      invalidateUnmount();
      deletionUnmount();
    };

    return unmount;
  };

  /**
   * The window events are listened for only while their option is turned on - hundreds of mounted hooks which
   * do not refetch on focus are not called with every focus of the window.
   */
  const handleWindowEvents = () => {
    // The request and the other options can change without re-registering - they are read when the event happens
    const handleWindowEvent = () => {
      if (!fetchStore.latest.disabled) {
        fetchStore.latest.fetch();
        fetchStore.latest.restartRefresh();
      }
    };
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

  const eventsInputs = [updateKey, disabled];
  const windowEventsInputs = [appManager, refetchOnFocus, refetchOnBlur, refetchOnReconnect];
  fetchStore.eventsInputs = eventsInputs;
  fetchStore.windowEventsInputs = windowEventsInputs;

  /**
   * Mounts the hook and removes everything it started. The groups are emptied, so the effect below runs all of
   * them again when the hook is mounted again (StrictMode, revealed Activity).
   */
  useEffect(() => {
    fetchStore.isMounted = true;
    return () => {
      fetchStore.isMounted = false;
      // Timers must not outlive the component
      fetchStore.bounce.clear();
      if (fetchStore.refreshTimer !== null) {
        clearTimeout(fetchStore.refreshTimer);
        fetchStore.refreshTimer = null;
      }
      fetchStore.refreshInputs = null;
      fetchStore.events?.unmount();
      fetchStore.events = null;
      fetchStore.windowEvents?.unmount();
      fetchStore.windowEvents = null;
    };
  }, [fetchStore]);

  /**
   * One effect for the four groups of side effects, in the order they depend on each other: the events of the request,
   * the window events, the fetching and the refresh timer. Each group is redone only when its own inputs changed.
   */
  useEffect(
    () => {
      /**
       * Initialization of the events related to data exchange with cache and queue
       * This allows to share the state with other hooks and keep it related
       */
      if (!fetchStore.events) {
        fetchStore.events = { inputs: eventsInputs, unmount: handleMountEvents() };
      }

      if (!fetchStore.windowEvents) {
        fetchStore.windowEvents = { inputs: windowEventsInputs, unmount: handleWindowEvents() };
      }

      /**
       * Initial fetch triggered once data is stale or we use the refetch strategy
       * and the fetching logic for updates handling
       */
      const fetchDependencies = [updateKey, disabled, ...dependencies];
      handleFetchLifecycle(fetchDependencies);

      /**
       * Refresh lifecycle handler
       */
      const refreshInputs = [refresh, refreshTime, ...fetchDependencies];
      if (haveInputsChanged(fetchStore.refreshInputs, refreshInputs)) {
        fetchStore.refreshInputs = refreshInputs;
        handleRefresh();
      }

      return () => {
        // Listeners of the groups which changed are removed here, before any effect of the commit runs - the hooks
        // rendered with this one must not reach the listeners of a key which is not shown anymore
        if (fetchStore.events && haveInputsChanged(fetchStore.events.inputs, fetchStore.eventsInputs)) {
          fetchStore.events.unmount();
          fetchStore.events = null;
        }
        if (
          fetchStore.windowEvents &&
          haveInputsChanged(fetchStore.windowEvents.inputs, fetchStore.windowEventsInputs)
        ) {
          fetchStore.windowEvents.unmount();
          fetchStore.windowEvents = null;
        }
      };
    },
    // Every group compares its own inputs - the array only tells React that one of them has changed
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [
      updateKey,
      disabled,
      appManager,
      refetchOnFocus,
      refetchOnBlur,
      refetchOnReconnect,
      refresh,
      refreshTime,
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- dependencies of the user, compared one by one
      ...dependencies,
    ],
  );

  // ******************
  // Suspense
  // ******************
  if (suspense && !disabled) {
    const store = getSuspenseStore(cache);

    // Apply any cached suspense result (covers error responses that aren't stored in cache)
    const storedResult = store.results.get(scopedCacheKey);
    // Nobody picked the response up in time (suspended component got unmounted) - it is outdated now
    const suspenseResult =
      storedResult && Date.now() - storedResult.receivedTimestamp <= suspenseFreshTime ? storedResult : null;
    if (storedResult && !suspenseResult) {
      store.results.delete(scopedCacheKey);
    }
    if (suspenseResult) {
      // Result stays available until the end of the current render pass. React can render the component more than
      // once before it mounts (StrictMode, retry after a thrown error) and other components can wait for the same response.
      queueMicrotask(() => {
        if (store.results.get(scopedCacheKey) === suspenseResult) {
          store.results.delete(scopedCacheKey);
        }
      });
      fetchStore.isSuspenseResolved = true;
      if (suspenseResult.data !== null) {
        state.data = selectData(suspenseResult.data);
      }
      if (suspenseResult.error !== null) {
        state.error = suspenseResult.error;
      }
      if (suspenseResult.status !== null) {
        state.status = suspenseResult.status;
      }
      if (suspenseResult.extra !== null) {
        state.extra = suspenseResult.extra;
      }
      state.success = suspenseResult.success;
      state.loading = dispatcher.hasRunningRequests(scopedQueryKey);
      state.retries = suspenseResult.retries;
      // Timestamps tell that the response was received - also when it came without any data
      state.responseTimestamp = new Date(suspenseResult.responseTimestamp);
      state.requestTimestamp = new Date(suspenseResult.requestTimestamp);
    }

    // Response without data (like 204 No Content) is still a response - suspending on it would never end
    const hasData = state.data !== null || state.error !== null || state.responseTimestamp !== null;

    if (!hasData) {
      let entry = store.promises.get(scopedCacheKey);
      if (!entry) {
        let resolvePromise: () => void;
        const promise = new Promise<void>((r) => {
          resolvePromise = r;
        });

        const unsubscribe = cache.events.onDataByKey(cacheKey, (cacheData: CacheValueType<any, any>) => {
          // Events of the same cache key are shared between the scopes
          if (!isSameScope(cacheData.scope, request.scope)) {
            return;
          }

          store.results.set(scopedCacheKey, {
            data: cacheData.data ?? null,
            error: cacheData.error ?? null,
            status: cacheData.status ?? null,
            extra: cacheData.extra ?? null,
            // Response details are always set in the cache data - like in the cache data of useTrackedState
            success: cacheData.success,
            retries: cacheData.retries,
            responseTimestamp: cacheData.responseTimestamp,
            requestTimestamp: cacheData.requestTimestamp,
            receivedTimestamp: Date.now(),
          });
          resolvePromise();
          unsubscribe();
          store.promises.delete(scopedCacheKey);
        });

        entry = { promise, resolve: resolvePromise!, cleanup: unsubscribe };
        store.promises.set(scopedCacheKey, entry);
      }

      // Ensure the request is dispatched before suspending —
      // effects never run when a component suspends.
      // React may render a suspended component again before the queued request starts running,
      // so a queued request counts as dispatched too.
      if (!dispatcher.hasRunningRequests(scopedQueryKey) && !dispatcher.getIsActiveQueue(scopedQueryKey)) {
        dispatcher.add(request as unknown as R);
      }

      throw entry.promise;
    }

    // Data has arrived — clean up any leftover entry
    const entry = store.promises.get(scopedCacheKey);
    if (entry) {
      entry.cleanup();
      store.promises.delete(scopedCacheKey);
    }
  }

  // ******************
  // Error boundary
  // ******************
  if (throwOnError) {
    // The error has to be observed to rerender (and throw) even if the component does not read it
    setRenderKey("error");
    setRenderKey("loading");
    setRenderKey("success");

    const details = getResponseDetails();
    // Errors of retried, canceled or offline (re-queued) requests are not final
    const isSettled = !state.loading && !details?.willRetry && !details?.isCanceled && !details?.isOffline;
    const hasError = !state.success && state.error !== null && state.error !== undefined;

    if (isSettled && hasError) {
      const error = state.error as ExtractErrorType<R>;
      if (typeof throwOnError === "function" ? throwOnError(error) : throwOnError) {
        throw error;
      }
    }
  }

  return createTrackedProxy(
    {
      data: state.data,
      error: state.error,
      loading: state.loading,
      status: state.status as ExtractAdapterStatusType<ExtractAdapterType<R>>,
      success: state.success,
      extra: state.extra as ExtractAdapterExtraType<ExtractAdapterType<R>>,
      retries: state.retries,
      responseTimestamp: state.responseTimestamp,
      requestTimestamp: state.requestTimestamp,
      bounce: getBounceData({
        active: isThrottled ? bounceController.getIsThrottling() : bounceController.getIsDebouncing(),
        reset: isThrottled ? bounceController.resetThrottle : bounceController.resetDebounce,
      }),
      ...actions,
      ...(callbacks as any),
      refetch: fetchStore.refetch,
    },
    trackedKeys,
    setRenderKey,
  ) as UseFetchReturnType<R, TSelected>;
};
