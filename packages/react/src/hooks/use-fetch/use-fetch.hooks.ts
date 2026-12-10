import type {
  CacheValueType,
  RequestInstance,
  ExtractAdapterStatusType,
  ExtractAdapterType,
  ExtractAdapterExtraType,
  ExtractErrorType,
  ExtractResponseType,
} from "@hyper-fetch/core";
import type { UseFetchOptionsType, UseFetchReturnType } from "hooks/use-fetch";
import { useHydration } from "hydrate/hydrate";
import { useProvider } from "provider";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createTrackedProxy, getBounceData } from "utils";
import { createBounceController } from "utils/bounce-controller.utils";
import { getUpdateKey } from "utils/key.utils";
import { isSameScope } from "utils/scope.utils";

// Imported from its file - the defaults are read when this module loads, before the index of the hook is ready
import { useFetchDefaultOptions } from "./use-fetch.constants";
import { suspenseFreshTime } from "./use-fetch.fetching";
import type { FetchOptions } from "./use-fetch.store";
import { FetchStore, idleBounce } from "./use-fetch.store";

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
  const mergedOptions = mergeOptions<FetchOptions & UseFetchOptionsType<R, TSelected>>(
    globalConfig.useFetchConfig,
    options,
  );
  const {
    suspense,
    dependencies,
    disabled,
    dependencyTracking,
    refresh,
    refreshTime,
    refetchOnBlur,
    refetchOnFocus,
    refetchOnReconnect,
    bounceType,
    throwOnError,
  } = mergedOptions;

  const updateKey = getUpdateKey(request);

  const { cacheKey, client } = request;
  const { cache, fetchDispatcher: dispatcher, appManager } = client;
  const hydration = useHydration();

  // Everything the hook keeps is created with the first render, in a single ref
  const storeRef = useRef<FetchStore<R, TSelected> | null>(null);
  let fetchStore = storeRef.current;
  if (!fetchStore) {
    fetchStore = new FetchStore<R, TSelected>(request, { options: mergedOptions, select: options?.select, hydration });
    storeRef.current = fetchStore;
  } else {
    fetchStore.select = options?.select;
    fetchStore.update(request, mergedOptions, hydration);
  }
  // Cache storage and dispatcher queues are keyed with the scope of the request
  const { scopedCacheKey, scopedQueryKey } = fetchStore;
  // The bounce timers are created with the first render which bounces. They stay when the option is turned off
  // again - a call can still wait for its timer. A change of their state renders the hook like any other.
  if (mergedOptions.bounce && fetchStore.bounce === idleBounce) {
    const bouncedStore = fetchStore;
    fetchStore.bounce = createBounceController(() => bouncedStore.emitChange());
  }
  fetchStore.updateKey = updateKey;

  fetchStore.prepareRender();
  useSyncExternalStore(fetchStore.subscribe, fetchStore.getSnapshot, fetchStore.getSnapshot);
  if (!dependencyTracking) {
    fetchStore.trackEveryKey();
  }

  const { state, actions, callbacks } = fetchStore;

  // ******************
  // Lifecycle
  // ******************

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- created once with the store, it reads the latest render
  useEffect(fetchStore.mount, [fetchStore]);

  // Every group compares its own inputs - the array only tells React that one of them has changed
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- created once with the store, it reads the latest render
  useEffect(
    fetchStore.runGroups,
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [
      fetchStore,
      scopedCacheKey,
      scopedQueryKey,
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
        state.data = fetchStore.selectData(suspenseResult.data, state.data);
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
    fetchStore.setRenderKey("error");
    fetchStore.setRenderKey("loading");
    fetchStore.setRenderKey("success");

    const details = fetchStore.responseDetails;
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

  // ******************
  // Result
  // ******************

  const isThrottled = bounceType === "throttle";
  const { bounce: bounceController } = fetchStore;
  const isBounceActive = isThrottled ? bounceController.getIsThrottling() : bounceController.getIsDebouncing();
  const resetBounce = isThrottled ? bounceController.resetThrottle : bounceController.resetDebounce;

  // The returned object is built again only when one of its parts changed - the state is also changed in place
  // by the actions, so its fields are compared, not the object
  const values = fetchStore.resultValues;
  const hasSameBounce = !!values && values.bounce.active === isBounceActive && values.bounce.reset === resetBounce;
  if (
    fetchStore.result &&
    values &&
    values.data === state.data &&
    values.error === state.error &&
    values.loading === state.loading &&
    values.status === state.status &&
    values.success === state.success &&
    values.extra === state.extra &&
    values.retries === state.retries &&
    values.responseTimestamp === state.responseTimestamp &&
    values.requestTimestamp === state.requestTimestamp &&
    hasSameBounce
  ) {
    return fetchStore.result;
  }

  // Every response builds this object in every hook showing it. The fields are listed one by one, in the order they
  // always had: spreading the actions and the callbacks copies them key by key, several times slower than a literal.
  const resultValues: UseFetchReturnType<R, TSelected> = {
    data: state.data,
    error: state.error,
    loading: state.loading,
    status: state.status as ExtractAdapterStatusType<ExtractAdapterType<R>>,
    success: state.success,
    extra: state.extra as ExtractAdapterExtraType<ExtractAdapterType<R>>,
    retries: state.retries,
    responseTimestamp: state.responseTimestamp,
    requestTimestamp: state.requestTimestamp,
    // Kept while its values are the same
    bounce: hasSameBounce ? values.bounce : getBounceData({ active: isBounceActive, reset: resetBounce }),
    setData: actions.setData,
    setError: actions.setError,
    setLoading: actions.setLoading,
    setStatus: actions.setStatus,
    setSuccess: actions.setSuccess,
    setExtra: actions.setExtra,
    setRetries: actions.setRetries,
    setResponseTimestamp: actions.setResponseTimestamp,
    setRequestTimestamp: actions.setRequestTimestamp,
    clearState: actions.clearState,
    abort: callbacks.abort,
    onSuccess: callbacks.onSuccess,
    onError: callbacks.onError,
    onAbort: callbacks.onAbort,
    onOfflineError: callbacks.onOfflineError,
    onFinished: callbacks.onFinished,
    onRequestStart: callbacks.onRequestStart,
    onResponseStart: callbacks.onResponseStart,
    onDownloadProgress: callbacks.onDownloadProgress,
    onUploadProgress: callbacks.onUploadProgress,
    onRetry: callbacks.onRetry,
    refetch: fetchStore.refetch,
  };

  fetchStore.resultValues = resultValues;
  fetchStore.result = createTrackedProxy(resultValues, trackedKeys, fetchStore.setRenderKey);

  return fetchStore.result;
};
