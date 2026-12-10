import type { RequestInstance } from "@hyper-fetch/core";

import type { FetchStore } from "./use-fetch.store";

/**
 * Data received by the suspended component is not fetched again when it mounts right after.
 * Responses waiting for the suspended component are dropped after this time - the component is gone.
 */
export const suspenseFreshTime = 1000;

export const haveInputsChanged = (previous: unknown[] | null, current: unknown[] | null) =>
  !previous ||
  !current ||
  previous.length !== current.length ||
  current.some((input, index) => !Object.is(input, previous[index]));

/*
 * When a `useFetch` asks for its data: on mount, on a change of its inputs, on the refresh timer. Functions of the
 * module working on the store - the timers and the events read the request and the options of the latest render.
 */

// ******************
// Fetching
// ******************

export const handleFetch = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>, force?: boolean) => {
  const { request: currentRequest, options, logger } = store;
  if (!options.disabled) {
    logger.debug({ title: `Fetching data`, type: "system", extra: { request: currentRequest } });
    // A forced fetch must not be deduplicated into an already running request: that request
    // started earlier, so its response can be older than the state that prompted the call.
    // Manual refetch() promises data at least as fresh as the moment it was called.
    const requestToAdd = force ? currentRequest.setDeduplicate(false) : currentRequest;
    currentRequest.client.fetchDispatcher.add(requestToAdd as unknown as R);
  } else {
    logger.debug({ title: `Cannot add to fetch queue`, type: "system", extra: { disabled: options.disabled } });
  }
};

// ******************
// Refreshing
// ******************

export const clearRefreshTimer = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  if (store.refreshTimer !== null) {
    clearTimeout(store.refreshTimer);
    store.refreshTimer = null;
  }
};

export const performRefresh = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { request: currentRequest, options, scopedQueryKey, logger } = store;
  const { fetchDispatcher: dispatcher, appManager } = currentRequest.client;
  const isBlurred = !appManager.isFocused;

  // If window tab is not active should we refresh the cache
  const isFetching = dispatcher.hasRunningRequests(scopedQueryKey);
  const isQueued = dispatcher.getIsActiveQueue(scopedQueryKey);
  const isActive = isFetching || isQueued;
  const canRefreshBlurred = isBlurred && options.refetchBlurred && !isActive;
  const canRefreshFocused = !isBlurred && !isActive;

  if (canRefreshBlurred || canRefreshFocused) {
    handleFetch(store);
    logger.debug({ title: `Performing refresh request`, type: "system", extra: { request: currentRequest } });
  }

  // Start new refresh counter
  handleRefresh(store);
};

export const handleRefresh = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  clearRefreshTimer(store);

  const { refresh, disabled, refreshTime } = store.options;
  // `refetch()` can be called after the unmount - nothing would clear the timer of an unmounted hook
  if (!refresh || disabled || !store.isMounted) {
    return;
  }

  store.refreshTimer = setTimeout(store.handleRefreshTimeout, refreshTime);
};

// ******************
// Fetching lifecycle
// ******************

/** This help us to check for currently running requests */
export const getIsFetchingIdentity = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { request: currentRequest, scopedQueryKey } = store;
  // We need to check if the queryKey have the same cacheKey elements ongoing
  return currentRequest.client.fetchDispatcher
    .getRunningRequests(scopedQueryKey)
    .some((running) => running.request.cacheKey === currentRequest.cacheKey);
};

export const initialFetchData = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { request: currentRequest, options, scopedCacheKey } = store;
  const { cache } = currentRequest.client;
  const { suspense, revalidate } = options;
  const hasStaleData = store.getStaleStatus();
  const isFetching = getIsFetchingIdentity(store);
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
    handleFetch(store);
    return;
  }

  const handledDependencies = store.fetchDependencies;
  const fetchWhenStale = () => {
    // The request or the options changed meanwhile - their own lifecycle takes over
    if (!store.isMounted || haveInputsChanged(handledDependencies, store.fetchDependencies)) {
      return;
    }
    if (store.getStaleStatus() && !getIsFetchingIdentity(store)) {
      handleFetch(store);
    }
  };
  cache.getLazyResource(scopedCacheKey).then(fetchWhenStale, fetchWhenStale);
};

export const updateFetchData = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { request: currentRequest, options, bounce: bounceController, logger } = store;
  const { revalidate, bounce, bounceType, bounceTime, bounceTimeout } = options;
  const hasStaleData = store.getStaleStatus();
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
        bounceController.throttle(store.fetchLatest, bounceTime, bounceTimeout as number | false);
      } else {
        bounceController.debounce(store.fetchLatest, bounceTime);
      }
    } else {
      handleFetch(store);
    }
  }
};

/**
 * Effects can run again without any change - on StrictMode remount or when the hidden <Activity> is revealed.
 * We compare the dependencies with the ones already handled, to fetch once on mount and once per change.
 */
export const handleFetchLifecycle = <R extends RequestInstance, TSelected>(
  store: FetchStore<R, TSelected>,
  currentDependencies: unknown[],
) => {
  const previousDependencies = store.fetchDependencies;
  store.fetchDependencies = currentDependencies;

  if (!previousDependencies) {
    initialFetchData(store);
    return;
  }

  if (haveInputsChanged(previousDependencies, currentDependencies)) {
    updateFetchData(store);
  }
};

/**
 * The window events are listened for only while their option is turned on - hundreds of mounted hooks which
 * do not refetch on focus are not called with every focus of the window.
 */
export const mountWindowEvents = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { appManager } = store.request.client;
  const { refetchOnFocus, refetchOnBlur, refetchOnReconnect } = store.options;
  const focusUnmount = refetchOnFocus ? appManager.events.onFocus(store.handleWindowEvent) : null;
  const blurUnmount = refetchOnBlur ? appManager.events.onBlur(store.handleWindowEvent) : null;
  const onlineUnmount = refetchOnReconnect ? appManager.events.onOnline(store.handleWindowEvent) : null;

  return () => {
    focusUnmount?.();
    blurUnmount?.();
    onlineUnmount?.();
  };
};
