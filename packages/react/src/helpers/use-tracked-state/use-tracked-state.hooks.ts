/* eslint-disable @typescript-eslint/naming-convention */
import type {
  ExtractErrorType,
  CacheValueType,
  ExtractResponseType,
  RequestInstance,
  ExtractAdapterType,
  ExtractAdapterExtraType,
  ResponseType,
} from "@hyper-fetch/core";
import { replaceEqualDeep, runResponseMapper, scopeKey } from "@hyper-fetch/core";
import { useHydration } from "hydrate/hydrate";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { isEqual } from "utils";

import type {
  UseTrackedStateActions,
  UseTrackedStateType,
  UseTrackedStateProps,
  UseTrackedStateReturn,
  UseTrackedStateResponseDetails,
  UseTrackedStateSelect,
} from "./use-tracked-state.types";
import {
  getInitialState,
  getIsInitiallyLoading,
  getRequestIdentity,
  getShouldClearState,
  getValidCacheData,
  isStaleCacheData,
} from "./use-tracked-state.utils";

/**
 * Everything the hook keeps between the renders. It is created with the first render and kept in a single ref -
 * React stores, compares and cleans up one hook instead of one for every value.
 */
type TrackedStore<T extends RequestInstance, TData> = {
  state: UseTrackedStateType<T, TData>;
  /** State keys read by the component - only their changes render it */
  renderKeys: (keyof UseTrackedStateType<T, TData>)[];
  /** Turned on with `dependencyTracking: false` - every state key renders the component from then on */
  isTrackingEveryKey: boolean;
  /** Cache key of the data being mapped at the moment, empty when nothing is */
  processingCacheKey: string;
  previousCacheKey: string;
  previousIdentity: string;
  /** State created from scratch can be filled with the initialResponse, the preserved one (keepPreviousData) can not */
  isFreshState: boolean;
  /** Selector of the latest render */
  select: UseTrackedStateSelect<T, TData> | undefined;
  /** Selector the data in the state was selected with */
  appliedSelect: UseTrackedStateSelect<T, TData> | undefined;
  /** Response data before applying the selector - allows to re-run it when the selector changes */
  rawData: ExtractResponseType<T> | null;
  /** Data set with the setData action has the selected shape and should not get re-selected */
  isLocalData: boolean;
  selectError: { error: unknown } | null;
  responseDetails: UseTrackedStateResponseDetails | null;
  /** Snapshot of `useSyncExternalStore` - a new one renders the component */
  version: number;
  listener: (() => void) | null;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => number;
  actions: UseTrackedStateActions<T, TData> | null;
};

const createTrackedStore = <T extends RequestInstance, TData>(
  cacheKey: string,
  identity: string,
): TrackedStore<T, TData> => {
  const store: TrackedStore<T, TData> = {
    state: null as unknown as UseTrackedStateType<T, TData>,
    renderKeys: [],
    isTrackingEveryKey: false,
    processingCacheKey: "",
    previousCacheKey: cacheKey,
    previousIdentity: identity,
    isFreshState: true,
    select: undefined,
    appliedSelect: undefined,
    rawData: null,
    isLocalData: false,
    selectError: null,
    responseDetails: null,
    version: 0,
    listener: null,
    subscribe: (listener) => {
      store.listener = listener;
      return () => {
        store.listener = null;
      };
    },
    getSnapshot: () => store.version,
    actions: null,
  };
  return store;
};

/**
 *
 * @param request
 * @param initialResponse
 * @param dispatcher
 * @param dependencies
 * @internal
 */
export const useTrackedState = <T extends RequestInstance, TData = ExtractResponseType<T>>({
  request,
  dispatcher,
  initialResponse,
  deepCompare,
  dependencyTracking,
  keepPreviousData = "auto",
  disabled,
  revalidate,
  select,
  structuralSharing = true,
}: UseTrackedStateProps<T, TData>): UseTrackedStateReturn<T, TData> => {
  const { client, cacheKey, queryKey, staleTime } = request;
  const { cache } = client;
  // Cache storage and dispatcher queues are keyed with the scope of the request
  const scopedCacheKey = scopeKey(cacheKey, request.scope);
  const scopedQueryKey = scopeKey(queryKey, request.scope);
  const identity = getRequestIdentity(request);
  const hydration = useHydration();

  const storeRef = useRef<TrackedStore<T, TData> | null>(null);
  const isFirstRender = !storeRef.current;
  if (!storeRef.current) {
    storeRef.current = createTrackedStore<T, TData>(scopedCacheKey, identity);
  }
  const store = storeRef.current;

  // ******************
  // Data selection
  // ******************

  store.select = select;

  const selectData = (data: ExtractResponseType<T> | null, previousData: TData | null = null): TData | null => {
    if (!store.select || data === null || data === undefined) {
      return data as TData | null;
    }
    const selected = store.select(data);
    return structuralSharing ? replaceEqualDeep(previousData, selected) : selected;
  };

  const getSelectedState = (newState: UseTrackedStateType<T>): UseTrackedStateType<T, TData> => {
    store.rawData = newState.data;
    store.isLocalData = false;
    store.responseDetails = null;
    store.appliedSelect = store.select;
    return { ...newState, data: selectData(newState.data, store.state?.data) };
  };

  if (isFirstRender) {
    const hydratedEntry = hydration?.get(client, scopeKey(cacheKey, request.scope));
    store.state = getSelectedState(getInitialState({ initialResponse, dispatcher, request, disabled, hydratedEntry }));
  }
  // Request key changed - the state is switched during the render, so the data of the previous key
  // is never returned for the new one (unless it is kept on purpose with keepPreviousData)
  else if (store.previousCacheKey !== scopedCacheKey) {
    // "auto" mode keeps the state of the same resource (only its query params changed).
    // Resources are compared by the requests, cache keys can't be parsed reliably.
    const shouldClear =
      keepPreviousData === "auto"
        ? store.previousIdentity !== identity
        : getShouldClearState(keepPreviousData, store.previousCacheKey, scopedCacheKey);
    store.previousCacheKey = scopedCacheKey;
    store.previousIdentity = identity;

    const hasCacheData = !!cache.get(scopedCacheKey);
    store.isFreshState = hasCacheData || shouldClear;

    if (store.isFreshState) {
      const hydratedEntry = hydration?.get(client, scopedCacheKey);
      store.state = getSelectedState(
        getInitialState({ initialResponse, dispatcher, request, disabled, revalidate, hydratedEntry }),
      );
    }
    // Otherwise the previous state stays until the response of the new key arrives (#126)
  }

  // Selector failed while processing incoming data - surface it to the closest error boundary
  if (store.selectError) {
    const { error } = store.selectError;
    store.selectError = null;
    throw error;
  }

  // Selector changed (e.g. it closes over a new prop) - re-run it against the latest response data
  if (store.appliedSelect !== select && !store.isLocalData) {
    store.appliedSelect = select;
    store.state.data = selectData(store.rawData, store.state.data);
  }

  // ******************
  // useSyncExternalStore
  // ******************

  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const emitChange = () => {
    store.version += 1;
    store.listener?.();
  };

  // ******************
  // Utils
  // ******************

  const getStaleStatus = (): boolean => {
    const cacheData = cache.get(scopedCacheKey);
    // Invalidation marks the cache entry with the stale time of 0 - it has to be fetched again,
    // also when no hook was mounted to refetch it at the moment of the invalidation
    const isInvalidated = cacheData?.staleTime === 0;
    return !cacheData || isInvalidated || isStaleCacheData(staleTime, cacheData?.responseTimestamp);
  };

  // ******************
  // Dependency Tracking
  // ******************

  const renderKeyTrigger = (keys: (keyof UseTrackedStateType<T, TData>)[]) => {
    const shouldRerender = store.renderKeys.some((renderKey) => keys.includes(renderKey));
    if (shouldRerender) {
      emitChange();
    }
  };

  const setRenderKey = (renderKey: keyof UseTrackedStateType<T, TData>) => {
    if (!store.renderKeys.includes(renderKey)) {
      store.renderKeys.push(renderKey);
    }
  };

  // Without the dependency tracking every key renders the component, also the ones it never reads. The keys are only
  // added, so it is done once - during the render, like the tracking of the keys which are read.
  if (!dependencyTracking && !store.isTrackingEveryKey) {
    store.isTrackingEveryKey = true;
    (Object.keys(store.state) as (keyof UseTrackedStateType<T, TData>)[]).forEach(setRenderKey);
  }

  // ******************
  // Cache initialization
  // ******************

  useEffect(() => {
    // The state of the key is already set during the render. Here we pick up the changes done to the cache
    // between the render and the effect and the data that requires asynchronous mapping.
    const cacheData = cache.get<ExtractResponseType<T>, ExtractErrorType<T>>(scopedCacheKey);
    // Initial response is a placeholder for the empty state only - it never replaces the data kept from the previous key
    const cacheState = cacheData || (store.isFreshState ? getValidCacheData<T>(request, initialResponse, null) : null);

    if (cacheState) {
      store.state.loading = getIsInitiallyLoading({
        queryKey: scopedQueryKey,
        dispatcher,
        disabled,
        revalidate,
        hasState: true,
      });
      // eslint-disable-next-line @typescript-eslint/no-use-before-define
      setCacheData(cacheState);
    }
    // When state is preserved and no cache exists (e.g. query param change in "auto" mode),
    // don't update loading on the ref — let the dispatcher's loading event handle it (#126)

    // The effect follows the key - everything else is read from the render which changed it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedCacheKey, scopedQueryKey]);

  // ******************
  // Cache data handler
  // ******************

  const handleCompare = (firstValue: unknown, secondValue: unknown) => {
    if (Object.is(firstValue, secondValue)) {
      return true;
    }
    if (typeof deepCompare === "function") {
      return deepCompare(firstValue, secondValue);
    }
    if (deepCompare) {
      return isEqual(firstValue, secondValue);
    }
    return false;
  };

  /**
   * A failed attempt with another one scheduled. The request waits in the queue for its retry timer, so it is not
   * running, but its result is not final either - the state stays loading until the retries end.
   */
  const getIsWaitingForRetry = (queryKey: string = scopedQueryKey) =>
    !!store.responseDetails?.willRetry && dispatcher.getQueue(queryKey).requests.length > 0;

  /**
   * The built-in comparison keeps the date already in the state when the timestamp did not change. It is picked here,
   * before a new date is created only to be compared and dropped. With the comparison turned off or replaced with
   * a custom function the date is always a new one, as it is their decision whether it has changed.
   */
  const getTimestampDate = (previous: Date | null, timestamp: number) => {
    return deepCompare === true && previous?.getTime() === timestamp ? previous : new Date(timestamp);
  };

  const handleCacheData = (
    cacheData: CacheValueType<ExtractResponseType<T>, ExtractErrorType<T>, ExtractAdapterType<T>>,
  ) => {
    store.rawData = cacheData.data;
    store.isLocalData = false;
    store.appliedSelect = store.select;
    store.responseDetails = {
      willRetry: !!cacheData.willRetry,
      isCanceled: !!cacheData.isCanceled,
      isOffline: !!cacheData.isOffline,
    };

    let data: TData | null;
    try {
      data = selectData(cacheData.data, store.state.data);
    } catch (error) {
      // Never throw inside of the cache events - rethrow it on render instead
      store.selectError = { error };
      emitChange();
      return;
    }

    const newStateValues: UseTrackedStateType<T, TData> = {
      data,
      error: cacheData.error,
      status: cacheData.status,
      success: cacheData.success,
      extra: cacheData.extra as ExtractAdapterExtraType<ExtractAdapterType<T>>,
      retries: cacheData.retries,
      responseTimestamp: getTimestampDate(store.state.responseTimestamp, cacheData.responseTimestamp),
      requestTimestamp: getTimestampDate(store.state.requestTimestamp, cacheData.requestTimestamp),
      loading: dispatcher.hasRunningRequests(scopedQueryKey) || getIsWaitingForRetry(),
    };

    const previousState = store.state;
    const nextState: UseTrackedStateType<T, TData> = { ...previousState };
    const changedKeys = (Object.keys(newStateValues) as (keyof UseTrackedStateType<T, TData>)[]).filter((key) => {
      const isEqualValue = handleCompare(previousState[key], newStateValues[key]);
      // Equal values keep their previous reference, so they stay stable between renders
      if (!isEqualValue) {
        (nextState as Record<string, unknown>)[key] = newStateValues[key];
      }
      return !isEqualValue;
    });

    store.state = nextState;

    renderKeyTrigger(changedKeys);
  };

  const setIsDataProcessing = ({
    processingCacheKey,
    isProcessing,
  }: {
    processingCacheKey: string;
    isProcessing: boolean;
  }) => {
    if (isProcessing) {
      store.processingCacheKey = processingCacheKey;
    }
    // Do not turn off other keys processing
    else if (store.processingCacheKey === cacheKey) {
      store.processingCacheKey = "";
    }
  };

  const getIsDataProcessing = (processingCacheKey: string) => {
    return store.processingCacheKey === processingCacheKey;
  };

  const setCacheData = (
    cacheData: CacheValueType<ExtractResponseType<T>, ExtractErrorType<T>, ExtractAdapterType<T>>,
  ): Promise<void> | void => {
    setIsDataProcessing({ processingCacheKey: cacheKey, isProcessing: true });
    const data = runResponseMapper(request, cacheData as ResponseType<any, any, ExtractAdapterType<T>>) || cacheData;

    if (data instanceof Promise) {
      return (async () => {
        const promiseData = await data;
        handleCacheData({ ...cacheData, ...promiseData } as CacheValueType<
          ExtractResponseType<T>,
          ExtractErrorType<T>,
          ExtractAdapterType<T>
        >);
        setIsDataProcessing({ processingCacheKey: cacheKey, isProcessing: false });
      })();
    }
    setIsDataProcessing({ processingCacheKey: cacheKey, isProcessing: false });
    return handleCacheData({ ...cacheData, ...data } as CacheValueType<
      ExtractResponseType<T>,
      ExtractErrorType<T>,
      ExtractAdapterType<T>
    >);
  };

  // ******************
  // Actions
  // ******************

  // Actions work on the store only, so they are created once - their identity is stable between the renders
  if (!store.actions) {
    store.actions = {
      setData: (data) => {
        store.isLocalData = true;
        store.state.data = data instanceof Function ? data(store.state.data ?? null) : data;
        renderKeyTrigger(["data"]);
      },
      setError: (error) => {
        store.state.error = error instanceof Function ? error(store.state.error ?? null) : error;
        renderKeyTrigger(["error"]);
      },
      setLoading: (loading) => {
        const value = loading instanceof Function ? loading(store.state.loading) : loading;
        if (value === store.state.loading) {
          return;
        }
        store.state.loading = value;
        renderKeyTrigger(["loading"]);
      },
      setStatus: (status) => {
        const value = status instanceof Function ? status(store.state.status ?? null) : status;
        if (value === store.state.status) {
          return;
        }
        store.state.status = value;
        renderKeyTrigger(["status"]);
      },
      setSuccess: (success) => {
        const value = success instanceof Function ? success(store.state.success || false) : success;
        if (value === store.state.success) {
          return;
        }
        store.state.success = value;
        renderKeyTrigger(["success"]);
      },
      setExtra: (extra) => {
        const value = extra instanceof Function ? extra(store.state.extra) : extra;
        if (value === store.state.extra) {
          return;
        }
        store.state.extra = value;
        renderKeyTrigger(["extra"]);
      },
      setRetries: (retries) => {
        const value = retries instanceof Function ? retries(store.state.retries || 0) : retries;
        if (value === store.state.retries) {
          return;
        }
        store.state.retries = value;
        renderKeyTrigger(["retries"]);
      },
      setResponseTimestamp: (timestamp) => {
        const value = timestamp instanceof Function ? timestamp(store.state.responseTimestamp) : timestamp;
        if (value === store.state.responseTimestamp) {
          return;
        }
        const getTimestamp = (prev: Date | null) => {
          return timestamp instanceof Function ? timestamp(prev ? new Date(prev) : null) : timestamp;
        };

        store.state.responseTimestamp = getTimestamp(store.state.responseTimestamp);
        renderKeyTrigger(["responseTimestamp"]);
      },
      setRequestTimestamp: (timestamp) => {
        const value = timestamp instanceof Function ? timestamp(store.state.requestTimestamp) : timestamp;
        if (value === store.state.requestTimestamp) {
          return;
        }
        const getTimestamp = (prev: Date | null) => {
          return timestamp instanceof Function ? timestamp(prev ? new Date(prev) : null) : timestamp;
        };

        store.state.requestTimestamp = getTimestamp(store.state.requestTimestamp);
        renderKeyTrigger(["requestTimestamp"]);
      },
      clearState: () => {
        store.rawData = null;
        store.isLocalData = false;
        store.responseDetails = null;
        store.state = {
          data: null,
          error: null,
          loading: false,
          status: null,
          success: false,
          extra: client.adapter.defaultExtra,
          retries: 0,
          responseTimestamp: null,
          requestTimestamp: null,
        } as UseTrackedStateType<T, TData>;
        renderKeyTrigger(Object.keys(store.state) as (keyof UseTrackedStateType<T, TData>)[]);
      },
    };
  }
  const actions = store.actions;

  return [
    store.state,
    actions,
    {
      setRenderKey,
      setCacheData,
      getStaleStatus,
      getIsDataProcessing,
      getIsWaitingForRetry,
      selectData: (data) => selectData(data, store.state.data),
      getResponseDetails: () => store.responseDetails,
    },
  ];
};
