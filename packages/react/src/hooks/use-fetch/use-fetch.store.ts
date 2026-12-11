/* eslint-disable @typescript-eslint/naming-convention */
import type {
  CacheValueType,
  ExtractAdapterExtraType,
  ExtractAdapterType,
  ExtractErrorType,
  ExtractResponseType,
  LoggerMethods,
  RequestInstance,
  RequestLoadingEventType,
  RequestResponseEventType,
  ResponseType,
} from "@hyper-fetch/core";
import { replaceEqualDeep, runResponseMapper, scopeKey } from "@hyper-fetch/core";
import type {
  OnErrorCallbackType,
  OnFinishedCallbackType,
  OnProgressCallbackType,
  OnRetryCallbackType,
  OnStartCallbackType,
  OnSuccessCallbackType,
  UseRequestEventsActionsType,
  UseTrackedStateActions,
  UseTrackedStateResponseDetails,
  UseTrackedStateType,
} from "helpers";
import type { CacheEventMemo } from "helpers/use-tracked-state/use-tracked-state.memo";
import {
  cacheStateKeys,
  getCacheEventMemo,
  getDateInEvent,
  isEqualInEvent,
} from "helpers/use-tracked-state/use-tracked-state.memo";
import {
  getInitialState,
  getIsInitiallyLoading,
  getRequestIdentity,
  getShouldClearState,
  getValidCacheData,
  isStaleCacheData,
} from "helpers/use-tracked-state/use-tracked-state.utils";
import type { UseFetchReturnType } from "hooks/use-fetch";
import type { HydrationContextType } from "hydrate/hydrate.types";
import { isEqual } from "utils";
import type { BounceController } from "utils/bounce-controller.utils";
import { createBounceController } from "utils/bounce-controller.utils";

import {
  addQueueListener,
  createFetchActions,
  createFetchCallbacks,
  handleResponseCallbacks,
} from "./use-fetch.actions";
// Imported from its file - the defaults are read when this module loads, before the index of the hook is ready
import type { useFetchDefaultOptions } from "./use-fetch.constants";
import {
  clearRefreshTimer,
  handleFetch,
  handleFetchLifecycle,
  handleRefresh,
  performRefresh,
  haveInputsChanged,
  mountWindowEvents,
} from "./use-fetch.fetching";
import type { FetchKeyHub, FetchKeyHubMember } from "./use-fetch.key-hub";
import { getFetchKeyHub } from "./use-fetch.key-hub";
import type { UseFetchOptionsType } from "./use-fetch.types";

type RefreshTimer = ReturnType<typeof setTimeout> | null;
export type FetchOptions = typeof useFetchDefaultOptions;
type HookOptions<R extends RequestInstance, TSelected> = FetchOptions & UseFetchOptionsType<R, TSelected>;
type State<R extends RequestInstance, TSelected> = UseTrackedStateType<R, TSelected>;
type StateKey<R extends RequestInstance, TSelected> = keyof State<R, TSelected>;
type CacheData<R extends RequestInstance> = CacheValueType<
  ExtractResponseType<R>,
  ExtractErrorType<R>,
  ExtractAdapterType<R>
>;
type Select<R extends RequestInstance, TSelected> = UseFetchOptionsType<R, TSelected>["select"];

/** Events of the queue which the hook listens for only when a callback is registered for them */
export type QueueEventName =
  | "onRequestStart"
  | "onResponseStart"
  | "onUploadProgress"
  | "onDownloadProgress"
  | "onRetry";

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

/**
 * Everything a `useFetch` keeps between the renders: its state, its callbacks and the side effects it started.
 * It is created with the first render and kept in a single ref, and the hook has one subscription and two effects -
 * React stores, compares and cleans up a few hooks instead of one for every value. The work is done by the methods
 * of the class, so a hook creates only the functions it hands out: the actions, the callback setters and its
 * subscription. The events of its key come from the hub of the key, which listens once for all the hooks showing it.
 * Events and timers live longer than a single render, so the methods read the request and the options of the latest one.
 */
export class FetchStore<R extends RequestInstance, TSelected> implements FetchKeyHubMember {
  logger: LoggerMethods;
  bounce: BounceController = idleBounce;
  refreshTimer: RefreshTimer = null;
  /** Async work started by a render checks it before it acts - StrictMode unmounts and mounts again, so it is set back */
  isMounted = false;
  isSuspenseResolved = false;

  // ******************
  // Latest render
  // ******************

  request: R;
  options: HookOptions<R, TSelected>;
  /** The selector of the hook - only the hook can set it, the provider can not */
  select: Select<R, TSelected>;
  updateKey = "";
  /** Cache storage and dispatcher queues are keyed with the scope of the request */
  scopedCacheKey: string;
  scopedQueryKey: string;

  // ******************
  // State
  // ******************

  state: State<R, TSelected> = null as unknown as State<R, TSelected>;
  /** State keys read by the component - only their changes render it */
  renderKeys: StateKey<R, TSelected>[] = [];
  /** Turned on with `dependencyTracking: false` - every state key renders the component from then on */
  isTrackingEveryKey = false;
  /** Cache key of the data being mapped at the moment, empty when nothing is */
  processingCacheKey = "";
  previousCacheKey: string;
  previousIdentity: string;
  /** State created from scratch can be filled with the initialResponse, the preserved one (keepPreviousData) can not */
  isFreshState = true;
  /** Selector the data in the state was selected with */
  appliedSelect: Select<R, TSelected> = undefined;
  /** Response data before applying the selector - allows to re-run it when the selector changes */
  rawData: ExtractResponseType<R> | null = null;
  /** Data set with the setData action has the selected shape and should not get re-selected */
  isLocalData = false;
  selectError: { error: unknown } | null = null;
  responseDetails: UseTrackedStateResponseDetails | null = null;
  /** Snapshot of `useSyncExternalStore` - a new one renders the component */
  version = 0;
  listener: VoidFunction | null = null;

  // ******************
  // Callbacks
  // ******************

  onSuccessCallback: null | OnSuccessCallbackType<R> = null;
  onErrorCallback: null | OnErrorCallbackType<R> = null;
  onAbortCallback: null | OnErrorCallbackType<R> = null;
  onOfflineErrorCallback: null | OnErrorCallbackType<R> = null;
  onFinishedCallback: null | OnFinishedCallbackType<R> = null;
  onRequestStartCallback: null | OnStartCallbackType<R> = null;
  onResponseStartCallback: null | OnStartCallbackType<R> = null;
  onDownloadProgressCallback: null | OnProgressCallbackType = null;
  onUploadProgressCallback: null | OnProgressCallbackType = null;
  onRetryCallback: null | OnRetryCallbackType<R> = null;
  /** Queue the hook follows, with the listeners added once their callback is registered */
  queueListeners: null | { request: R; unmounts: Map<QueueEventName, VoidFunction> } = null;

  // ******************
  // Side effects
  // ******************

  /** The hub of the key the hook listens for, with the request it joined with */
  hub: FetchKeyHub | null = null;
  listenedRequest: R | null = null;
  /** Inputs the fetching was handled for. They outlive the effects, to fetch once per mount and once per change. */
  fetchDependencies: unknown[] | null = null;
  /** Keys the state was synced with the cache for, since the hook mounted - synced once per key and mount */
  syncedKeys: string | null = null;
  /**
   * Groups of side effects with the inputs they were run for last, to redo only the ones which changed.
   * Emptied when the effects are cleaned up (unmount, StrictMode, hidden Activity), so they all run again.
   */
  events: { updateKey: string; disabled: boolean } | null = null;
  windowEvents: {
    appManager: R["client"]["appManager"];
    refetchOnFocus: boolean;
    refetchOnBlur: boolean;
    refetchOnReconnect: boolean;
    unmount: VoidFunction;
  } | null = null;
  refreshInputs: unknown[] | null = null;

  // ******************
  // Handed out
  // ******************

  /** What the hook returned last, with the values it was built from - built again only when one of them changed */
  result: UseFetchReturnType<R, TSelected> | null = null;
  resultValues: UseFetchReturnType<R, TSelected> | null = null;
  readonly actions: UseTrackedStateActions<R, TSelected>;
  readonly callbacks: UseRequestEventsActionsType<R>;
  readonly subscribe: (listener: VoidFunction) => VoidFunction;
  readonly getSnapshot: () => number;
  readonly setRenderKey: (key: StateKey<R, TSelected>) => void;
  /** Stable identity - safe to use in the dependency arrays */
  readonly refetch: VoidFunction;
  /** Effect mounting the hook and removing everything it started */
  readonly mount: () => VoidFunction;
  /** Effect syncing with the cache and running the groups of side effects whose inputs changed */
  readonly runGroups: () => VoidFunction;

  constructor(
    request: R,
    {
      options,
      select,
      hydration,
    }: {
      options: HookOptions<R, TSelected>;
      select: Select<R, TSelected>;
      hydration: HydrationContextType | null;
    },
  ) {
    const { cacheKey, queryKey, scope, client } = request;
    this.logger = getLogger(client);
    this.request = request;
    this.options = options;
    this.select = select;
    this.scopedCacheKey = scopeKey(cacheKey, scope);
    this.scopedQueryKey = scopeKey(queryKey, scope);
    this.previousCacheKey = this.scopedCacheKey;
    this.previousIdentity = getRequestIdentity(request);

    this.subscribe = (listener) => {
      this.listener = listener;
      return () => {
        this.listener = null;
      };
    };
    this.getSnapshot = () => this.version;
    this.setRenderKey = (key) => {
      if (!this.renderKeys.includes(key)) {
        this.renderKeys.push(key);
      }
    };
    this.refetch = () => {
      this.handleFetch(true);
      this.handleRefresh();
    };
    this.mount = () => {
      this.isMounted = true;
      this.syncedKeys = null;
      return () => this.unmount();
    };
    this.runGroups = () => {
      this.runEffects();
      return () => this.removeChangedGroups();
    };
    this.actions = createFetchActions(this);
    this.callbacks = createFetchCallbacks(this);

    const hydratedEntry = hydration?.get(client, this.scopedCacheKey);
    this.setInitialState(
      getInitialState({
        initialResponse: options.initialResponse,
        dispatcher: client.fetchDispatcher,
        request,
        disabled: options.disabled,
        hydratedEntry,
      }),
    );
  }

  // ******************
  // Render
  // ******************

  /**
   * Takes the request and the options of a render - the selector is set before, as it is read here. A new key switches the state during the render, so the data of
   * the previous key is never returned for the new one (unless it is kept on purpose with keepPreviousData).
   */
  update(request: R, options: HookOptions<R, TSelected>, hydration: HydrationContextType | null) {
    const { client } = request;
    this.request = request;
    this.options = options;
    const scopedCacheKey = scopeKey(request.cacheKey, request.scope);
    this.scopedCacheKey = scopedCacheKey;
    this.scopedQueryKey = scopeKey(request.queryKey, request.scope);

    if (this.previousCacheKey === scopedCacheKey) {
      return;
    }
    const { keepPreviousData = "auto", initialResponse, disabled, revalidate } = options;
    const identity = getRequestIdentity(request);
    // "auto" mode keeps the state of the same resource (only its query params changed).
    // Resources are compared by the requests, cache keys can't be parsed reliably.
    const shouldClear =
      keepPreviousData === "auto"
        ? this.previousIdentity !== identity
        : getShouldClearState(keepPreviousData, this.previousCacheKey, scopedCacheKey);
    this.previousCacheKey = scopedCacheKey;
    this.previousIdentity = identity;

    const hasCacheData = !!client.cache.get(scopedCacheKey);
    this.isFreshState = hasCacheData || shouldClear;

    if (this.isFreshState) {
      const hydratedEntry = hydration?.get(client, scopedCacheKey);
      this.setInitialState(
        getInitialState({
          initialResponse,
          dispatcher: client.fetchDispatcher,
          request,
          disabled,
          revalidate,
          hydratedEntry,
        }),
      );
    }
    // Otherwise the previous state stays until the response of the new key arrives (#126)
  }

  /** The checks of the state done during every render, before the hook subscribes */
  prepareRender() {
    // Selector failed while processing incoming data - surface it to the closest error boundary
    if (this.selectError) {
      const { error } = this.selectError;
      this.selectError = null;
      throw error;
    }

    // Selector changed (e.g. it closes over a new prop) - re-run it against the latest response data
    if (this.appliedSelect !== this.select && !this.isLocalData) {
      this.appliedSelect = this.select;
      this.state.data = this.selectData(this.rawData, this.state.data);
    }
  }

  /**
   * Without the dependency tracking every key renders the component, also the ones it never reads. The keys are only
   * added, so it is done once - during the render, like the tracking of the keys which are read.
   */
  trackEveryKey() {
    if (!this.isTrackingEveryKey) {
      this.isTrackingEveryKey = true;
      (Object.keys(this.state) as StateKey<R, TSelected>[]).forEach(this.setRenderKey);
    }
  }

  getStaleStatus(): boolean {
    const { request } = this;
    const cacheData = request.client.cache.get(this.scopedCacheKey);
    // Invalidation marks the cache entry with the stale time of 0 - it has to be fetched again,
    // also when no hook was mounted to refetch it at the moment of the invalidation
    const isInvalidated = cacheData?.staleTime === 0;
    return !cacheData || isInvalidated || isStaleCacheData(request.staleTime, cacheData?.responseTimestamp);
  }

  // ******************
  // State
  // ******************

  emitChange() {
    this.version += 1;
    this.listener?.();
  }

  // Called by every hook of a request for every event of it - loops, so no function is created per call
  renderKeyTrigger(keys: readonly StateKey<R, TSelected>[]) {
    const { renderKeys } = this;
    for (const key of keys) {
      if (renderKeys.includes(key)) {
        this.emitChange();
        return;
      }
    }
  }

  renderOneKeyTrigger(key: StateKey<R, TSelected>) {
    if (this.renderKeys.includes(key)) {
      this.emitChange();
    }
  }

  selectData(data: ExtractResponseType<R> | null, previousData: TSelected | null = null): TSelected | null {
    const { select } = this;
    if (!select || data === null || data === undefined) {
      return data as TSelected | null;
    }
    const selected = select(data);
    return this.options.structuralSharing ? replaceEqualDeep(previousData, selected) : selected;
  }

  /** Sets the state of a key from scratch - on the first render and when the key changes */
  setInitialState(newState: UseTrackedStateType<R>) {
    this.rawData = newState.data;
    this.isLocalData = false;
    this.responseDetails = null;
    this.appliedSelect = this.select;
    this.state = { ...newState, data: this.selectData(newState.data, this.state?.data) } as State<R, TSelected>;
  }

  /**
   * The state of the key is set during the render. Here the changes done to the cache between the render and the
   * effect are picked up, and the data that requires asynchronous mapping.
   */
  syncWithCache() {
    const { request, options, scopedCacheKey } = this;
    const { initialResponse, disabled, revalidate } = options;
    const cacheData = request.client.cache.get<ExtractResponseType<R>, ExtractErrorType<R>>(scopedCacheKey);
    // Initial response is a placeholder for the empty state only - it never replaces the data kept from the previous key
    const cacheState = cacheData || (this.isFreshState ? getValidCacheData<R>(request, initialResponse, null) : null);

    if (cacheState) {
      this.state.loading = getIsInitiallyLoading({
        queryKey: this.scopedQueryKey,
        dispatcher: request.client.fetchDispatcher,
        disabled,
        revalidate,
        hasState: true,
      });
      this.setCacheData(cacheState);
    }
    // When state is preserved and no cache exists (e.g. query param change in "auto" mode),
    // don't update loading on the ref — let the dispatcher's loading event handle it (#126)
  }

  handleCompare(firstValue: unknown, secondValue: unknown, memo: CacheEventMemo | null) {
    if (Object.is(firstValue, secondValue)) {
      return true;
    }
    const { deepCompare } = this.options;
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
  }

  /**
   * A failed attempt with another one scheduled. The request waits in the queue for its retry timer, so it is not
   * running, but its result is not final either - the state stays loading until the retries end.
   */
  getIsWaitingForRetry(queryKey: string = this.scopedQueryKey) {
    return (
      !!this.responseDetails?.willRetry && this.request.client.fetchDispatcher.getQueue(queryKey).requests.length > 0
    );
  }

  /**
   * The built-in comparison keeps the date already in the state when the timestamp did not change. It is picked here,
   * before a new date is created only to be compared and dropped. With the comparison turned off or replaced with
   * a custom function the date is always a new one, as it is their decision whether it has changed.
   */
  getTimestampDate(previous: Date | null, timestamp: number, memo: CacheEventMemo | null) {
    if (!memo) {
      return new Date(timestamp);
    }
    return previous?.getTime() === timestamp ? previous : getDateInEvent(memo, timestamp);
  }

  handleCacheData(cacheData: CacheData<R>) {
    this.rawData = cacheData.data;
    this.isLocalData = false;
    this.appliedSelect = this.select;
    this.responseDetails = {
      willRetry: !!cacheData.willRetry,
      isCanceled: !!cacheData.isCanceled,
      isOffline: !!cacheData.isOffline,
    };

    const previousState = this.state;
    // The built-in comparison is shared by the hooks which got the same event
    const memo = this.options.deepCompare === true ? getCacheEventMemo(cacheData) : null;

    let data: TSelected | null;
    try {
      data = this.selectData(cacheData.data, previousState.data);
    } catch (error) {
      // Never throw inside of the cache events - rethrow it on render instead
      this.selectError = { error };
      this.emitChange();
      return;
    }

    const newStateValues: State<R, TSelected> = {
      data,
      error: cacheData.error,
      status: cacheData.status,
      success: cacheData.success,
      extra: cacheData.extra as ExtractAdapterExtraType<ExtractAdapterType<R>>,
      retries: cacheData.retries,
      responseTimestamp: this.getTimestampDate(previousState.responseTimestamp, cacheData.responseTimestamp, memo),
      requestTimestamp: this.getTimestampDate(previousState.requestTimestamp, cacheData.requestTimestamp, memo),
      loading:
        this.request.client.fetchDispatcher.hasRunningRequests(this.scopedQueryKey) || this.getIsWaitingForRetry(),
    };

    // Equal values keep their previous reference, so they stay stable between renders. An event which brings nothing
    // new - the same data pushed again, or seen by a hook that already has it - leaves the state as it is.
    let nextState: State<R, TSelected> | null = null;
    let changedKeys: StateKey<R, TSelected>[] | null = null;
    for (const key of cacheStateKeys) {
      if (!this.handleCompare(previousState[key], newStateValues[key], memo)) {
        nextState ??= { ...previousState };
        changedKeys ??= [];
        (nextState as Record<string, unknown>)[key] = newStateValues[key];
        changedKeys.push(key);
      }
    }

    if (nextState && changedKeys) {
      this.state = nextState;
      this.renderKeyTrigger(changedKeys);
    }
  }

  setIsDataProcessing(processingCacheKey: string, isProcessing: boolean) {
    if (isProcessing) {
      this.processingCacheKey = processingCacheKey;
    }
    // Do not turn off other keys processing
    else if (this.processingCacheKey === processingCacheKey) {
      this.processingCacheKey = "";
    }
  }

  setCacheData(cacheData: CacheData<R>): Promise<void> | void {
    const { request } = this;
    const { cacheKey } = request;
    this.setIsDataProcessing(cacheKey, true);
    const data = runResponseMapper(request, cacheData as ResponseType<any, any, ExtractAdapterType<R>>) || cacheData;

    if (data instanceof Promise) {
      return (async () => {
        const promiseData = await data;
        this.handleCacheData({ ...cacheData, ...promiseData } as CacheData<R>);
        this.setIsDataProcessing(cacheKey, false);
      })();
    }
    this.setIsDataProcessing(cacheKey, false);
    // Without a mapper the event itself is handled - the hooks of the event share their comparisons by it
    return this.handleCacheData(data === cacheData ? cacheData : ({ ...cacheData, ...data } as CacheData<R>));
  }

  // ******************
  // Events of the key
  // ******************

  onLoading({ loading }: RequestLoadingEventType<RequestInstance>) {
    const listened = this.listenedRequest;
    // When we process the cache data, we don't want to change the loading state during it
    // This prevents the UI from flickering with { data: null, loading: false }
    if (!listened || this.processingCacheKey === listened.cacheKey) {
      return;
    }

    const queryKey = scopeKey(listened.queryKey, listened.scope);
    const canDisableLoading =
      !loading &&
      !this.request.client.fetchDispatcher.hasRunningRequests(queryKey) &&
      !this.getIsWaitingForRetry(queryKey);
    if (loading || canDisableLoading) {
      this.actions.setLoading(loading);
    }
  }

  onCacheData(cacheData: CacheData<R>) {
    this.setCacheData(cacheData);
  }

  onResponse(values: RequestResponseEventType<R>) {
    const listened = this.listenedRequest;
    if (!listened) {
      return;
    }
    // One response reaches every hook of its key, and most of them have nothing to do with it: no callback to call,
    // no mapper to run and no debug log to write
    if (
      !this.onSuccessCallback &&
      !this.onErrorCallback &&
      !this.onAbortCallback &&
      !this.onOfflineErrorCallback &&
      !this.onFinishedCallback &&
      !listened.unstable_responseMapper &&
      !listened.client.debug
    ) {
      return;
    }
    // The mapper of the listened request - it can differ from the request of the current render
    const data = runResponseMapper(listened, values.response);

    if (data instanceof Promise) {
      return (async () => {
        const response = (await data) as ResponseType<any, any, ExtractAdapterType<R>>;
        // The mapper can outlive the component - the unmount cleanup can't stop a response already being mapped
        if (!this.isMounted) {
          return;
        }
        handleResponseCallbacks(this, { ...values, response });
      })();
    }
    // Callbacks receive the same (mapped) response as the hook state - without a mapper it is the one of the event
    return handleResponseCallbacks(
      this,
      data ? { ...values, response: data as ResponseType<any, any, ExtractAdapterType<R>> } : values,
    );
  }

  onCacheChange() {
    this.handleFetch();
  }

  // ******************
  // Fetching
  // ******************

  handleFetch(force?: boolean) {
    handleFetch(this, force);
  }

  handleRefresh() {
    handleRefresh(this);
  }

  /** Called by the timers and the bounce - without arguments, whatever they pass */
  readonly fetchLatest = () => handleFetch(this);

  /** Timer outlives the render which started it - the latest options and request are used */
  readonly handleRefreshTimeout = () => {
    this.refreshTimer = null;
    performRefresh(this);
  };

  // ******************
  // Events
  // ******************

  /** Joins the hub of the key of the request, and listens for the queue events the callbacks need */
  mountEvents() {
    const { request: currentRequest } = this;
    this.listenedRequest = currentRequest;
    const hub = getFetchKeyHub(currentRequest);
    this.hub = hub;
    hub.join(this);

    // The start, progress and retry events are listened for only when somebody registered a callback for them
    this.queueListeners = { request: currentRequest, unmounts: new Map() };
    if (this.onRequestStartCallback) {
      addQueueListener(this, "onRequestStart");
    }
    if (this.onResponseStartCallback) {
      addQueueListener(this, "onResponseStart");
    }
    if (this.onUploadProgressCallback) {
      addQueueListener(this, "onUploadProgress");
    }
    if (this.onDownloadProgressCallback) {
      addQueueListener(this, "onDownloadProgress");
    }
    if (this.onRetryCallback) {
      addQueueListener(this, "onRetry");
    }
  }

  unmountEvents() {
    this.hub?.leave(this, !!this.options.abortOnUnmount);
    this.hub = null;
    this.listenedRequest = null;
    const queue = this.queueListeners;
    if (queue) {
      queue.unmounts.forEach((unmountListener) => unmountListener());
      queue.unmounts.clear();
      this.queueListeners = null;
    }
  }

  // The request and the other options can change without re-registering - they are read when the event happens
  readonly handleWindowEvent = () => {
    if (!this.options.disabled) {
      this.handleFetch();
      this.handleRefresh();
    }
  };

  // ******************
  // Lifecycle
  // ******************

  unmount() {
    this.isMounted = false;
    // Timers must not outlive the component
    this.bounce.clear();
    clearRefreshTimer(this);
    this.refreshInputs = null;
    if (this.events) {
      this.unmountEvents();
      this.events = null;
    }
    this.windowEvents?.unmount();
    this.windowEvents = null;
  }

  /**
   * Listeners of the groups which changed are removed in the cleanup, before any effect of the commit runs - the hooks
   * rendered with this one must not reach the listeners of a key which is not shown anymore.
   */
  removeChangedGroups() {
    const { events, windowEvents, options, updateKey, request: currentRequest } = this;

    if (events && (events.updateKey !== updateKey || events.disabled !== options.disabled)) {
      this.unmountEvents();
      this.events = null;
    }
    if (
      windowEvents &&
      (windowEvents.appManager !== currentRequest.client.appManager ||
        windowEvents.refetchOnFocus !== options.refetchOnFocus ||
        windowEvents.refetchOnBlur !== options.refetchOnBlur ||
        windowEvents.refetchOnReconnect !== options.refetchOnReconnect)
    ) {
      windowEvents.unmount();
      this.windowEvents = null;
    }
  }

  /**
   * The sync of the state with the cache, then the four groups of side effects, in the order they depend on each
   * other: the events of the request, the window events, the fetching and the refresh timer. Each group is redone
   * only when its own inputs changed.
   */
  runEffects() {
    const { updateKey, options } = this;
    const { disabled, refetchOnFocus, refetchOnBlur, refetchOnReconnect, refresh, refreshTime } = options;

    // Changes done to the cache between the render and the effects are picked up once per key and mount
    const syncedKeys = `${this.scopedCacheKey}\u0000${this.scopedQueryKey}`;
    if (this.syncedKeys !== syncedKeys) {
      this.syncedKeys = syncedKeys;
      this.syncWithCache();
    }

    /**
     * Initialization of the events related to data exchange with cache and queue
     * This allows to share the state with other hooks and keep it related
     */
    if (!this.events) {
      this.events = { updateKey, disabled };
      this.mountEvents();
    }

    if (!this.windowEvents) {
      this.windowEvents = {
        appManager: this.request.client.appManager,
        refetchOnFocus,
        refetchOnBlur,
        refetchOnReconnect,
        unmount: mountWindowEvents(this),
      };
    }

    /**
     * Initial fetch triggered once data is stale or we use the refetch strategy
     * and the fetching logic for updates handling
     */
    const fetchDependencies = [updateKey, disabled, ...options.dependencies];
    handleFetchLifecycle(this, fetchDependencies);

    /**
     * Refresh lifecycle handler
     */
    const refreshInputs = [refresh, refreshTime, ...fetchDependencies];
    if (haveInputsChanged(this.refreshInputs, refreshInputs)) {
      this.refreshInputs = refreshInputs;
      this.handleRefresh();
    }
  }
}
