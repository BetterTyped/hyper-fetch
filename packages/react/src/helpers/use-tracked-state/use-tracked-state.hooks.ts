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

type State<T extends RequestInstance, TData> = UseTrackedStateType<T, TData>;
type StateKey<T extends RequestInstance, TData> = keyof State<T, TData>;
type CacheData<T extends RequestInstance> = CacheValueType<
  ExtractResponseType<T>,
  ExtractErrorType<T>,
  ExtractAdapterType<T>
>;

/**
 * Everything the hook keeps between the renders, with the functions working on it. It is created with the first
 * render and kept in a single ref - React stores, compares and cleans up one hook instead of one for every value,
 * and no function is created again by a render. The functions read the request and the options of the latest render.
 */
type TrackedStore<T extends RequestInstance, TData> = {
  /** Props of the latest render */
  props: UseTrackedStateProps<T, TData>;
  /** Cache storage and dispatcher queues are keyed with the scope of the request */
  scopedCacheKey: string;
  scopedQueryKey: string;
  state: State<T, TData>;
  /** State keys read by the component - only their changes render it */
  renderKeys: StateKey<T, TData>[];
  /** Turned on with `dependencyTracking: false` - every state key renders the component from then on */
  isTrackingEveryKey: boolean;
  /** Cache key of the data being mapped at the moment, empty when nothing is */
  processingCacheKey: string;
  previousCacheKey: string;
  previousIdentity: string;
  /** State created from scratch can be filled with the initialResponse, the preserved one (keepPreviousData) can not */
  isFreshState: boolean;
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
  /** What the hook returns - created again only when the state object was replaced */
  result: UseTrackedStateReturn<T, TData>;
  setRenderKey: (renderKey: StateKey<T, TData>) => void;
  selectData: (data: ExtractResponseType<T> | null, previousData?: TData | null) => TData | null;
  /** Sets the state of a key from scratch - on the first render and when the key changes */
  setInitialState: (newState: UseTrackedStateType<T>) => void;
  /** Effect picking up the cache changes done between the render and the commit */
  syncWithCache: VoidFunction;
};

/**
 * The hooks of one request get the same cache event, and mostly they hold the same previous values. The built-in
 * comparison depends on the two values only, so in one event it runs once for a pair and the hooks share its answer.
 * The dates of the event are created once for the same reason. A selector or a custom comparison of a hook still
 * gives the hook its own values and calls. The memo is dropped once the listeners of the event have run.
 */
type CacheEventMemo = {
  event: object;
  /** Compared pairs as [previous, next, result] - an event brings a few of them, so a list is faster than a map */
  comparisons: unknown[];
  /** Created dates as [timestamp, date] */
  dates: unknown[];
};
let cacheEventMemo: CacheEventMemo | null = null;
/** Hooks with their own previous values are not shared - past this many of them they compare on their own */
const maxMemoEntries = 8;

const getCacheEventMemo = (event: object): CacheEventMemo => {
  if (cacheEventMemo?.event === event) {
    return cacheEventMemo;
  }
  const memo: CacheEventMemo = { event, comparisons: [], dates: [] };
  cacheEventMemo = memo;
  queueMicrotask(() => {
    if (cacheEventMemo === memo) {
      cacheEventMemo = null;
    }
  });
  return memo;
};

const isEqualInEvent = (memo: CacheEventMemo, previous: unknown, next: unknown) => {
  const { comparisons } = memo;
  for (let index = 0; index < comparisons.length; index += 3) {
    if (comparisons[index] === previous && comparisons[index + 1] === next) {
      return comparisons[index + 2] as boolean;
    }
  }
  const result = isEqual(previous, next);
  if (comparisons.length < maxMemoEntries * 3) {
    comparisons.push(previous, next, result);
  }
  return result;
};

const getDateInEvent = (memo: CacheEventMemo, timestamp: number) => {
  const { dates } = memo;
  for (let index = 0; index < dates.length; index += 2) {
    if (dates[index] === timestamp) {
      return dates[index + 1] as Date;
    }
  }
  const date = new Date(timestamp);
  if (dates.length < maxMemoEntries * 2) {
    dates.push(timestamp, date);
  }
  return date;
};

/** Fields of the state a cache event brings, in the order they are compared */
const cacheStateKeys = [
  "data",
  "error",
  "status",
  "success",
  "extra",
  "retries",
  "responseTimestamp",
  "requestTimestamp",
  "loading",
] as const;

const createTrackedStore = <T extends RequestInstance, TData>(
  props: UseTrackedStateProps<T, TData>,
  scopedCacheKey: string,
  scopedQueryKey: string,
): TrackedStore<T, TData> => {
  // ******************
  // useSyncExternalStore
  // ******************

  const emitChange = () => {
    store.version += 1;
    store.listener?.();
  };

  // ******************
  // Dependency Tracking
  // ******************

  // Called by every hook of a request for every event of it - loops, so no function is created per call
  const renderKeyTrigger = (keys: readonly StateKey<T, TData>[]) => {
    const { renderKeys } = store;
    for (const key of keys) {
      if (renderKeys.includes(key)) {
        emitChange();
        return;
      }
    }
  };

  const renderOneKeyTrigger = (key: StateKey<T, TData>) => {
    if (store.renderKeys.includes(key)) {
      emitChange();
    }
  };

  const store: TrackedStore<T, TData> = {
    props,
    scopedCacheKey,
    scopedQueryKey,
    state: null as unknown as State<T, TData>,
    renderKeys: [],
    isTrackingEveryKey: false,
    processingCacheKey: "",
    previousCacheKey: scopedCacheKey,
    previousIdentity: getRequestIdentity(props.request),
    isFreshState: true,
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
    result: null as unknown as UseTrackedStateReturn<T, TData>,
    setRenderKey: (renderKey) => {
      if (!store.renderKeys.includes(renderKey)) {
        store.renderKeys.push(renderKey);
      }
    },

    // ******************
    // Data selection
    // ******************

    selectData: (data, previousData = null) => {
      const { select, structuralSharing = true } = store.props;
      if (!select || data === null || data === undefined) {
        return data as TData | null;
      }
      const selected = select(data);
      return structuralSharing ? replaceEqualDeep(previousData, selected) : selected;
    },
    setInitialState: (newState) => {
      store.rawData = newState.data;
      store.isLocalData = false;
      store.responseDetails = null;
      store.appliedSelect = store.props.select;
      store.state = { ...newState, data: store.selectData(newState.data, store.state?.data) };
    },

    // ******************
    // Cache initialization
    // ******************

    syncWithCache: () => {
      const { request, initialResponse, dispatcher, disabled, revalidate } = store.props;
      // The state of the key is already set during the render. Here we pick up the changes done to the cache
      // between the render and the effect and the data that requires asynchronous mapping.
      const cacheData = request.client.cache.get<ExtractResponseType<T>, ExtractErrorType<T>>(store.scopedCacheKey);
      // Initial response is a placeholder for the empty state only - it never replaces the data kept from the previous key
      const cacheState =
        cacheData || (store.isFreshState ? getValidCacheData<T>(request, initialResponse, null) : null);

      if (cacheState) {
        store.state.loading = getIsInitiallyLoading({
          queryKey: store.scopedQueryKey,
          dispatcher,
          disabled,
          revalidate,
          hasState: true,
        });
        setCacheData(cacheState);
      }
      // When state is preserved and no cache exists (e.g. query param change in "auto" mode),
      // don't update loading on the ref — let the dispatcher's loading event handle it (#126)
    },
  };

  // ******************
  // Utils
  // ******************

  const getStaleStatus = (): boolean => {
    const { request } = store.props;
    const cacheData = request.client.cache.get(store.scopedCacheKey);
    // Invalidation marks the cache entry with the stale time of 0 - it has to be fetched again,
    // also when no hook was mounted to refetch it at the moment of the invalidation
    const isInvalidated = cacheData?.staleTime === 0;
    return !cacheData || isInvalidated || isStaleCacheData(request.staleTime, cacheData?.responseTimestamp);
  };

  // ******************
  // Cache data handler
  // ******************

  const handleCompare = (firstValue: unknown, secondValue: unknown, memo: CacheEventMemo | null) => {
    if (Object.is(firstValue, secondValue)) {
      return true;
    }
    const { deepCompare } = store.props;
    if (typeof deepCompare === "function") {
      return deepCompare(firstValue, secondValue);
    }
    if (memo) {
      return isEqualInEvent(memo, firstValue, secondValue);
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
  const getIsWaitingForRetry = (queryKey: string = store.scopedQueryKey) =>
    !!store.responseDetails?.willRetry && store.props.dispatcher.getQueue(queryKey).requests.length > 0;

  /**
   * The built-in comparison keeps the date already in the state when the timestamp did not change. It is picked here,
   * before a new date is created only to be compared and dropped. With the comparison turned off or replaced with
   * a custom function the date is always a new one, as it is their decision whether it has changed.
   */
  const getTimestampDate = (previous: Date | null, timestamp: number, memo: CacheEventMemo | null) => {
    if (!memo) {
      return new Date(timestamp);
    }
    return previous?.getTime() === timestamp ? previous : getDateInEvent(memo, timestamp);
  };

  const handleCacheData = (cacheData: CacheData<T>) => {
    store.rawData = cacheData.data;
    store.isLocalData = false;
    store.appliedSelect = store.props.select;
    store.responseDetails = {
      willRetry: !!cacheData.willRetry,
      isCanceled: !!cacheData.isCanceled,
      isOffline: !!cacheData.isOffline,
    };

    const previousState = store.state;
    // The built-in comparison is shared by the hooks which got the same event
    const memo = store.props.deepCompare === true ? getCacheEventMemo(cacheData) : null;

    let data: TData | null;
    try {
      data = store.selectData(cacheData.data, previousState.data);
    } catch (error) {
      // Never throw inside of the cache events - rethrow it on render instead
      store.selectError = { error };
      emitChange();
      return;
    }

    const newStateValues: State<T, TData> = {
      data,
      error: cacheData.error,
      status: cacheData.status,
      success: cacheData.success,
      extra: cacheData.extra as ExtractAdapterExtraType<ExtractAdapterType<T>>,
      retries: cacheData.retries,
      responseTimestamp: getTimestampDate(previousState.responseTimestamp, cacheData.responseTimestamp, memo),
      requestTimestamp: getTimestampDate(previousState.requestTimestamp, cacheData.requestTimestamp, memo),
      loading: store.props.dispatcher.hasRunningRequests(store.scopedQueryKey) || getIsWaitingForRetry(),
    };

    // Equal values keep their previous reference, so they stay stable between renders. An event which brings nothing
    // new - the same data pushed again, or seen by a hook that already has it - leaves the state as it is.
    let nextState: State<T, TData> | null = null;
    let changedKeys: StateKey<T, TData>[] | null = null;
    for (const key of cacheStateKeys) {
      if (!handleCompare(previousState[key], newStateValues[key], memo)) {
        nextState ??= { ...previousState };
        changedKeys ??= [];
        (nextState as Record<string, unknown>)[key] = newStateValues[key];
        changedKeys.push(key);
      }
    }

    if (nextState && changedKeys) {
      store.state = nextState;
      renderKeyTrigger(changedKeys);
    }
  };

  const setIsDataProcessing = (processingCacheKey: string, isProcessing: boolean) => {
    if (isProcessing) {
      store.processingCacheKey = processingCacheKey;
    }
    // Do not turn off other keys processing
    else if (store.processingCacheKey === processingCacheKey) {
      store.processingCacheKey = "";
    }
  };

  const getIsDataProcessing = (processingCacheKey: string) => {
    return store.processingCacheKey === processingCacheKey;
  };

  const setCacheData = (cacheData: CacheData<T>): Promise<void> | void => {
    const { request } = store.props;
    const { cacheKey } = request;
    setIsDataProcessing(cacheKey, true);
    const data = runResponseMapper(request, cacheData as ResponseType<any, any, ExtractAdapterType<T>>) || cacheData;

    if (data instanceof Promise) {
      return (async () => {
        const promiseData = await data;
        handleCacheData({ ...cacheData, ...promiseData } as CacheData<T>);
        setIsDataProcessing(cacheKey, false);
      })();
    }
    setIsDataProcessing(cacheKey, false);
    // Without a mapper the event itself is handled - the hooks of the event share their comparisons by it
    return handleCacheData(data === cacheData ? cacheData : ({ ...cacheData, ...data } as CacheData<T>));
  };

  // ******************
  // Actions
  // ******************

  // Actions work on the store only, so they are created once - their identity is stable between the renders
  const actions: UseTrackedStateActions<T, TData> = {
    setData: (data) => {
      store.isLocalData = true;
      store.state.data = data instanceof Function ? data(store.state.data ?? null) : data;
      renderOneKeyTrigger("data");
    },
    setError: (error) => {
      store.state.error = error instanceof Function ? error(store.state.error ?? null) : error;
      renderOneKeyTrigger("error");
    },
    setLoading: (loading) => {
      const value = loading instanceof Function ? loading(store.state.loading) : loading;
      if (value === store.state.loading) {
        return;
      }
      store.state.loading = value;
      renderOneKeyTrigger("loading");
    },
    setStatus: (status) => {
      const value = status instanceof Function ? status(store.state.status ?? null) : status;
      if (value === store.state.status) {
        return;
      }
      store.state.status = value;
      renderOneKeyTrigger("status");
    },
    setSuccess: (success) => {
      const value = success instanceof Function ? success(store.state.success || false) : success;
      if (value === store.state.success) {
        return;
      }
      store.state.success = value;
      renderOneKeyTrigger("success");
    },
    setExtra: (extra) => {
      const value = extra instanceof Function ? extra(store.state.extra) : extra;
      if (value === store.state.extra) {
        return;
      }
      store.state.extra = value;
      renderOneKeyTrigger("extra");
    },
    setRetries: (retries) => {
      const value = retries instanceof Function ? retries(store.state.retries || 0) : retries;
      if (value === store.state.retries) {
        return;
      }
      store.state.retries = value;
      renderOneKeyTrigger("retries");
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
      renderOneKeyTrigger("responseTimestamp");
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
      renderOneKeyTrigger("requestTimestamp");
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
        extra: store.props.request.client.adapter.defaultExtra,
        retries: 0,
        responseTimestamp: null,
        requestTimestamp: null,
      } as State<T, TData>;
      renderKeyTrigger(cacheStateKeys);
    },
  };

  store.result = [
    store.state,
    actions,
    {
      setRenderKey: store.setRenderKey,
      setCacheData,
      getStaleStatus,
      getIsDataProcessing,
      getIsWaitingForRetry,
      selectData: (data) => store.selectData(data, store.state.data),
      getResponseDetails: () => store.responseDetails,
    },
  ];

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
export const useTrackedState = <T extends RequestInstance, TData = ExtractResponseType<T>>(
  props: UseTrackedStateProps<T, TData>,
): UseTrackedStateReturn<T, TData> => {
  const {
    request,
    dispatcher,
    initialResponse,
    dependencyTracking,
    keepPreviousData = "auto",
    disabled,
    select,
  } = props;
  const { client, cacheKey, queryKey, scope } = request;
  // Cache storage and dispatcher queues are keyed with the scope of the request
  const scopedCacheKey = scopeKey(cacheKey, scope);
  const scopedQueryKey = scopeKey(queryKey, scope);
  const hydration = useHydration();

  const storeRef = useRef<TrackedStore<T, TData> | null>(null);
  let store = storeRef.current;

  if (!store) {
    store = createTrackedStore<T, TData>(props, scopedCacheKey, scopedQueryKey);
    storeRef.current = store;
    const hydratedEntry = hydration?.get(client, scopedCacheKey);
    store.setInitialState(getInitialState({ initialResponse, dispatcher, request, disabled, hydratedEntry }));
  } else {
    store.props = props;
    store.scopedCacheKey = scopedCacheKey;
    store.scopedQueryKey = scopedQueryKey;

    // Request key changed - the state is switched during the render, so the data of the previous key
    // is never returned for the new one (unless it is kept on purpose with keepPreviousData)
    if (store.previousCacheKey !== scopedCacheKey) {
      const identity = getRequestIdentity(request);
      // "auto" mode keeps the state of the same resource (only its query params changed).
      // Resources are compared by the requests, cache keys can't be parsed reliably.
      const shouldClear =
        keepPreviousData === "auto"
          ? store.previousIdentity !== identity
          : getShouldClearState(keepPreviousData, store.previousCacheKey, scopedCacheKey);
      store.previousCacheKey = scopedCacheKey;
      store.previousIdentity = identity;

      const hasCacheData = !!client.cache.get(scopedCacheKey);
      store.isFreshState = hasCacheData || shouldClear;

      if (store.isFreshState) {
        const hydratedEntry = hydration?.get(client, scopedCacheKey);
        const { revalidate } = props;
        store.setInitialState(
          getInitialState({ initialResponse, dispatcher, request, disabled, revalidate, hydratedEntry }),
        );
      }
      // Otherwise the previous state stays until the response of the new key arrives (#126)
    }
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
    store.state.data = store.selectData(store.rawData, store.state.data);
  }

  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  // Without the dependency tracking every key renders the component, also the ones it never reads. The keys are only
  // added, so it is done once - during the render, like the tracking of the keys which are read.
  if (!dependencyTracking && !store.isTrackingEveryKey) {
    store.isTrackingEveryKey = true;
    (Object.keys(store.state) as StateKey<T, TData>[]).forEach(store.setRenderKey);
  }

  // The effect follows the key - the request and the options are read from the latest render when it runs
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- created once with the store, it reads the latest render
  useEffect(store.syncWithCache, [store, scopedCacheKey, scopedQueryKey]);

  const { result } = store;
  if (result[0] !== store.state) {
    store.result = [store.state, result[1], result[2]];
  }
  return store.result;
};
