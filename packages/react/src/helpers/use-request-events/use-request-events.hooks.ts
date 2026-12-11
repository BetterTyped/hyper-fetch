import type {
  ExtractErrorType,
  ExtractResponseType,
  RequestInstance,
  RequestEventType,
  RequestLoadingEventType,
  RequestRemovedEventType,
  ExtractAdapterType,
  RequestProgressEventType,
  RequestResponseEventType,
  RequestRetryEventType,
  ResponseType,
  OptimisticCallbackResult,
} from "@hyper-fetch/core";
import { getErrorMessage, runResponseMapper, scopeKey } from "@hyper-fetch/core";
import type {
  OnErrorCallbackType,
  OnStartCallbackType,
  OnSuccessCallbackType,
  OnProgressCallbackType,
  OnFinishedCallbackType,
  OnRetryCallbackType,
  UseRequestEventsDataMap,
  UseRequestEventsReturnType,
  UseRequestEventsPropsType,
  UseRequestEventsLifecycleMap,
} from "helpers";
import { useEffect, useRef } from "react";
import { isSameScope } from "utils/scope.utils";

/** Events of the queue which the hook listens for only when a callback is registered for them */
type QueueEventName = "onRequestStart" | "onResponseStart" | "onUploadProgress" | "onDownloadProgress" | "onRetry";

/**
 * Everything the hook keeps between the renders, with the functions working on it. It is created with the first
 * render and kept in a single ref - no map, set, handler or callback setter is created again by a render.
 * The handlers read the request, the dispatcher and the state helpers of the latest render.
 */
type RequestEventsStore<R extends RequestInstance> = {
  /** Props of the latest render */
  props: UseRequestEventsPropsType<R>;
  // Sending can outlive the component - the unmount cleanup never sees listeners attached after it ran
  isMounted: boolean;
  // Callbacks
  onSuccessCallback: null | OnSuccessCallbackType<R>;
  onErrorCallback: null | OnErrorCallbackType<R>;
  onAbortCallback: null | OnErrorCallbackType<R>;
  onOfflineErrorCallback: null | OnErrorCallbackType<R>;
  onFinishedCallback: null | OnFinishedCallbackType<R>;
  onRequestStartCallback: null | OnStartCallbackType<R>;
  onResponseStartCallback: null | OnStartCallbackType<R>;
  onDownloadProgressCallback: null | OnProgressCallbackType;
  onUploadProgressCallback: null | OnProgressCallbackType;
  onRetryCallback: null | OnRetryCallbackType<R>;
  // Listeners unmounting
  lifecycleEvents: UseRequestEventsLifecycleMap;
  dataEvents: UseRequestEventsDataMap | null;
  // Queue the hook follows, with the listeners added once their callback is registered
  queueListeners: null | { request: R; unmounts: Map<QueueEventName, VoidFunction> };
  // The three below are filled only for the requests followed by their ids (useSubmit), so each is created with
  // its first entry - the hooks which follow a request by its keys (useFetch, useCache) never have them.
  // Rollback and invalidation are settled by the core - here we only deliver the context to the callbacks
  optimisticResults: Map<string, OptimisticCallbackResult<any>> | null;
  // Requests followed by their ids which already got their last response - their removal from the queue is only
  // a cleanup. An id is kept as long as its listeners are, so a hook which lives for days does not collect them.
  settledRequests: Set<string> | null;
  // Requests sent with their ids (useSubmit) which are submitted or in flight. The hook is loading as long as there
  // are any - also between two queued requests and when the requests have different keys.
  pendingRequests: Set<string> | null;
  // Queue which the loading and data listeners follow - the one of the latest request
  listenedQueryKey: string | null;
  /** What the hook returns - the same callbacks setters and listeners helpers with every render */
  result: UseRequestEventsReturnType<R>;
  /** Effect of the mount - on unmount it clears all the listeners to prevent memory leaks */
  mount: () => VoidFunction;
};

const createRequestEventsStore = <R extends RequestInstance>(
  props: UseRequestEventsPropsType<R>,
): RequestEventsStore<R> => {
  const removeLifecycleListener = (requestId: string) => {
    const event = store.lifecycleEvents.get(requestId);
    event?.unmount();
    store.lifecycleEvents.delete(requestId);
    // Nothing listens for its removal anymore, so nothing is going to ask whether it was settled
    store.settledRequests?.delete(requestId);
  };

  const clearLifecycleListeners = () => {
    const events = store.lifecycleEvents;
    const listeners = [...events.values()];
    listeners.forEach((value) => {
      value.unmount();
    });
    events.clear();
    store.pendingRequests?.clear();
    store.settledRequests?.clear();
  };

  // ******************
  // Data Listeners
  // ******************

  const clearCacheDataListener = () => {
    store.dataEvents?.unmount();
    store.dataEvents = null;
  };

  const unmount = () => {
    store.isMounted = false;
    // Unmount listeners
    clearLifecycleListeners();
    clearCacheDataListener();
  };

  const store: RequestEventsStore<R> = {
    props,
    isMounted: true,
    onSuccessCallback: null,
    onErrorCallback: null,
    onAbortCallback: null,
    onOfflineErrorCallback: null,
    onFinishedCallback: null,
    onRequestStartCallback: null,
    onResponseStartCallback: null,
    onDownloadProgressCallback: null,
    onUploadProgressCallback: null,
    onRetryCallback: null,
    lifecycleEvents: new Map(),
    dataEvents: null,
    queueListeners: null,
    optimisticResults: null,
    settledRequests: null,
    pendingRequests: null,
    listenedQueryKey: null,
    result: null as unknown as UseRequestEventsReturnType<R>,
    mount: () => {
      store.isMounted = true;
      return unmount;
    },
  };

  // ******************
  // Response handlers
  // ******************

  const handleResponseCallbacks = (values: RequestResponseEventType<R>) => {
    const { request, logger } = store.props;
    const { success } = values.response;
    const { isOffline, isCanceled, willRetry } = values.details;
    const isOfflineError = request.offline && isOffline && !success;

    let callback: OnSuccessCallbackType<R> | OnErrorCallbackType<R> | null;
    if (isOfflineError) {
      logger.debug({ title: "Performing offline error callback", type: "system", extra: values });
      callback = store.onOfflineErrorCallback;
    } else if (isCanceled) {
      logger.debug({ title: "Performing abort callback", type: "system", extra: values });
      callback = store.onAbortCallback;
    } else if (success) {
      logger.debug({ title: "Performing success callback", type: "system", extra: values });
      callback = store.onSuccessCallback;
    } else {
      logger.debug({ title: "Performing error callback", type: "system", extra: values });
      callback = store.onErrorCallback;
    }

    // One response reaches every hook of its request, and most of them registered no callback - what the callbacks
    // receive is built only for a hook which has one to call
    const { onFinishedCallback } = store;
    if (callback || onFinishedCallback) {
      const opt = store.optimisticResults?.get(values.requestId);
      const paramsWithContext = { ...values, mutationContext: opt?.context } as any;
      callback?.(paramsWithContext);
      // Read again - it is the callback registered when it is called, also when the first callback has just set it
      store.onFinishedCallback?.(paramsWithContext);
    }
    // Retried and offline requests respond again, their callbacks still need the context
    if (!willRetry && (!isOfflineError || isCanceled)) {
      store.optimisticResults?.delete(values.requestId);
    }
  };

  // ******************
  // Lifecycle
  // ******************

  const handleGetLoadingEvent = (req: R) => {
    return ({ loading, request: eventRequest }: RequestLoadingEventType<RequestInstance>) => {
      // Loading events are emitted by the logical queryKey - skip requests of other scopes
      if (!isSameScope(eventRequest.scope, req.scope)) {
        return;
      }

      const { getIsDataProcessing, getIsWaitingForRetry, dispatcher, actions } = store.props;
      const isProcessing = getIsDataProcessing(req.cacheKey);

      // When we process the cache data, we don't want to change the loading state during it
      // This prevents the UI from flickering with { data: null, loading: false }
      if (isProcessing) {
        return;
      }

      const queryKey = scopeKey(req.queryKey, req.scope);
      const canDisableLoading =
        !loading &&
        !dispatcher.hasRunningRequests(queryKey) &&
        !getIsWaitingForRetry?.(queryKey) &&
        !store.pendingRequests?.size;
      if (loading || canDisableLoading) {
        actions.setLoading(loading);
      }
    };
  };

  const handleDownloadProgress = (req: R) => {
    return (data: RequestProgressEventType<RequestInstance>) => {
      if (!isSameScope(data.request?.scope, req.scope)) {
        return;
      }
      store.onDownloadProgressCallback?.(data);
    };
  };

  const handleUploadProgress = (req: R) => {
    return (data: RequestProgressEventType<RequestInstance>) => {
      if (!isSameScope(data.request?.scope, req.scope)) {
        return;
      }
      store.onUploadProgressCallback?.(data);
    };
  };

  const handleRequestStart = (req: R) => {
    return (details: RequestEventType<R>) => {
      if (!isSameScope(details.request?.scope, req.scope)) {
        return;
      }
      store.onRequestStartCallback?.(details);
    };
  };
  const handleResponseStart = (req: R) => {
    return (details: RequestEventType<R>) => {
      if (!isSameScope(details.request?.scope, req.scope)) {
        return;
      }
      store.onResponseStartCallback?.(details);
    };
  };

  const handleRetry = (req: R) => {
    return (data: RequestRetryEventType<R>) => {
      if (!isSameScope(data.request?.scope, req.scope)) {
        return;
      }
      store.onRetryCallback?.(data);
    };
  };

  const handleResponse = (req: R) => {
    return (values: RequestResponseEventType<R>) => {
      if (!isSameScope(values.request?.scope, req.scope)) {
        return;
      }

      const { dispatcher, actions } = store.props;

      // This attempt is over - a retried request becomes pending again when its next attempt starts
      store.pendingRequests?.delete(values.requestId);

      // Marked before the mapper runs - an async mapper answers after the dispatcher removed the request.
      // Failed attempts which are retried or kept for the connection to return respond once again.
      const { success } = values.response;
      const { isCanceled, isOffline, willRetry } = values.details;
      const willRespondAgain = !success && !isCanceled && (willRetry || (!!req.offline && isOffline));
      // Only a request followed by its id (useSubmit) listens for its removal. The responses heard by the cache key
      // (useFetch, useCache) have no such listener, so their ids would never be removed.
      if (!willRespondAgain && store.lifecycleEvents.has(values.requestId)) {
        store.settledRequests ??= new Set();
        store.settledRequests.add(values.requestId);
      }

      // The loading listeners follow the queue of the latest request. A request sent earlier to another queue
      // (other params) is not heard by them, so when it is the last one, it ends the loading state here.
      const queryKey = scopeKey(req.queryKey, req.scope);
      const isLastRequest = !store.pendingRequests?.size && !dispatcher.hasRunningRequests(queryKey);
      if (isLastRequest && store.listenedQueryKey !== null && store.listenedQueryKey !== queryKey) {
        actions.setLoading(dispatcher.hasRunningRequests(store.listenedQueryKey));
      }

      // The mapper of the listened request - it can differ from the request of the current render
      const data = runResponseMapper(req, values.response);

      if (data instanceof Promise) {
        return (async () => {
          const response = (await data) as ResponseType<any, any, ExtractAdapterType<R>>;
          // The mapper can outlive the component - the unmount cleanup can't stop a response already being mapped
          if (!store.isMounted) {
            return;
          }
          handleResponseCallbacks({ ...values, response });
        })();
      }
      // Callbacks receive the same (mapped) response as the hook state - without a mapper it is the one of the event
      return handleResponseCallbacks(
        data ? { ...values, response: data as ResponseType<any, any, ExtractAdapterType<R>> } : values,
      );
    };
  };

  const handleRemove = ({ requestId, request: removedRequest }: RequestRemovedEventType<R>) => {
    // Removed before its last response - aborted with the hook, deleted or cleared from the queue. No response is
    // going to reach the listeners anymore, so the removal is what ends the request: the abort callback runs with
    // the same "deleted" response that `submit()` resolves with.
    if (!store.settledRequests?.has(requestId) && store.lifecycleEvents.has(requestId)) {
      const timestamp = Date.now();
      handleResponseCallbacks({
        request: removedRequest,
        requestId,
        response: {
          data: null,
          error: removedRequest.client.adapter.unstable_internalErrorMapping(
            getErrorMessage("deleted"),
          ) as ExtractErrorType<R>,
          status: null,
          success: false,
          extra: removedRequest.client.adapter.defaultExtra,
          requestTimestamp: timestamp,
          responseTimestamp: timestamp,
        },
        details: {
          retries: 0,
          isCanceled: true,
          isOffline: false,
          willRetry: false,
          isFinal: true,
          addedTimestamp: timestamp,
          triggerTimestamp: timestamp,
          requestTimestamp: timestamp,
          responseTimestamp: timestamp,
        },
      });
    }
    store.settledRequests?.delete(requestId);
    store.pendingRequests?.delete(requestId);
    store.optimisticResults?.delete(requestId);
    removeLifecycleListener(requestId);
  };

  const addCacheDataListener = (req: R) => {
    if (!store.isMounted) {
      return () => undefined;
    }

    const { cache, requestManager } = req.client;

    // Data handlers
    // Core emits these events by the logical keys; the handlers skip events of other scopes
    const loadingUnmount = requestManager.events.onLoadingByQueue(req.queryKey, handleGetLoadingEvent(req));
    const getResponseUnmount = cache.events.onDataByKey<
      ExtractResponseType<R>,
      ExtractErrorType<R>,
      ExtractAdapterType<R>
    >(req.cacheKey, (cacheData) => {
      if (!isSameScope(cacheData.scope, req.scope)) {
        return;
      }
      store.props.setCacheData(cacheData);
      // Cache data brings the loading state of its own queue only - other requests of the hook can still be pending
      if (store.pendingRequests?.size) {
        store.props.actions.setLoading(true);
      }
    });

    // The hook shows this data - the cache must not collect it while the hook is mounted
    const stopObserving = cache.observe(scopeKey(req.cacheKey, req.scope));

    const unmountListeners = () => {
      loadingUnmount();
      getResponseUnmount();
      stopObserving();
    };

    clearCacheDataListener();
    store.dataEvents = { unmount: unmountListeners };
    store.listenedQueryKey = scopeKey(req.queryKey, req.scope);

    return unmountListeners;
  };

  // ******************
  // Lifecycle Listeners
  // ******************

  /**
   * Listens for an event of the queue the hook follows, once. Called for the callbacks which are already registered
   * when the hook starts to follow a request, and by the callback setters for the ones registered later.
   */
  const addQueueListener = (name: QueueEventName) => {
    const queue = store.queueListeners;
    if (!queue || queue.unmounts.has(name)) {
      return;
    }
    const { request: req } = queue;
    const { events } = req.client.requestManager;
    const { queryKey } = req;

    switch (name) {
      case "onRequestStart": {
        queue.unmounts.set(name, events.onRequestStartByQueue(queryKey, handleRequestStart(req)));
        break;
      }
      case "onResponseStart": {
        queue.unmounts.set(name, events.onResponseStartByQueue(queryKey, handleResponseStart(req)));
        break;
      }
      case "onUploadProgress": {
        queue.unmounts.set(name, events.onUploadProgressByQueue(queryKey, handleUploadProgress(req)));
        break;
      }
      case "onDownloadProgress": {
        queue.unmounts.set(name, events.onDownloadProgressByQueue(queryKey, handleDownloadProgress(req)));
        break;
      }
      default: {
        queue.unmounts.set(name, events.onRetryByQueue(queryKey, handleRetry(req)));
      }
    }
  };

  const addLifecycleListeners = (req: R, requestId?: string, optimisticResult?: OptimisticCallbackResult<any>) => {
    if (!store.isMounted) {
      return () => undefined;
    }

    const { requestManager } = req.client;

    /**
     * useFetch handles requesting by general keys
     * This makes it possible to deduplicate requests from different places and share data
     */
    if (!requestId) {
      // It's important to clear previously attached listeners to not cause some additional response/request
      // events to be triggered during lifecycle
      clearLifecycleListeners();
      const { queryKey, cacheKey } = req;
      const responseUnmount = requestManager.events.onResponseByCache(cacheKey, handleResponse(req));

      // The start, progress and retry events are listened for only when somebody registered a callback for them
      const queue = { request: req, unmounts: new Map<QueueEventName, VoidFunction>() };
      store.queueListeners = queue;
      if (store.onRequestStartCallback) {
        addQueueListener("onRequestStart");
      }
      if (store.onResponseStartCallback) {
        addQueueListener("onResponseStart");
      }
      if (store.onUploadProgressCallback) {
        addQueueListener("onUploadProgress");
      }
      if (store.onDownloadProgressCallback) {
        addQueueListener("onDownloadProgress");
      }
      if (store.onRetryCallback) {
        addQueueListener("onRetry");
      }

      const unmountListeners = () => {
        queue.unmounts.forEach((unmountListener) => unmountListener());
        queue.unmounts.clear();
        if (store.queueListeners === queue) {
          store.queueListeners = null;
        }
        responseUnmount();
      };

      store.lifecycleEvents.set(queryKey, { unmount: unmountListeners });

      return unmountListeners;
    }
    /**
     * useSubmit handles requesting by requestIds, this makes it possible to track single requests
     */
    if (optimisticResult) {
      store.optimisticResults ??= new Map();
      store.optimisticResults.set(requestId, optimisticResult);
    }
    const pendingRequests = (store.pendingRequests ??= new Set());
    pendingRequests.add(requestId);
    const onRequestStart = handleRequestStart(req);
    const requestRemove = requestManager.events.onRemoveById(requestId, handleRemove);
    const requestStartUnmount = requestManager.events.onRequestStartById<R>(requestId, (details) => {
      // Every attempt, also a retry or one postponed until the connection returned
      pendingRequests.add(requestId);
      onRequestStart(details);
    });
    const responseStartUnmount = requestManager.events.onResponseStartById(requestId, handleResponseStart(req));
    const responseUnmount = requestManager.events.onResponseById(requestId, handleResponse(req));
    const uploadUnmount = requestManager.events.onUploadProgressById(requestId, handleUploadProgress(req));
    const downloadUnmount = requestManager.events.onDownloadProgressById(requestId, handleDownloadProgress(req));
    const retryUnmount = requestManager.events.onRetryById(requestId, handleRetry(req));

    const unmountListeners = () => {
      requestRemove();
      retryUnmount();
      downloadUnmount();
      uploadUnmount();
      requestStartUnmount();
      responseStartUnmount();
      responseUnmount();
    };

    store.lifecycleEvents.set(requestId, { unmount: unmountListeners });

    return unmountListeners;
  };

  // ******************
  // Abort
  // ******************

  const abort = () => {
    const { request: currentRequest, dispatcher: currentDispatcher, actions } = store.props;
    const ak = scopeKey(currentRequest.abortKey, currentRequest.scope);
    const requests = currentDispatcher.getAllRunningRequests();
    requests.forEach((requestData) => {
      const reqAk = scopeKey(requestData.request.abortKey, requestData.request.scope);
      if (reqAk === ak) {
        const qk = scopeKey(requestData.request.queryKey, requestData.request.scope);
        currentDispatcher.delete(qk, requestData.requestId, reqAk);
      }
    });

    // A failed attempt waiting for its retry is not running, but it is still in flight for the user - remove it so
    // the retry does not start after the abort
    const queryKey = scopeKey(currentRequest.queryKey, currentRequest.scope);
    const waitingForRetry = currentDispatcher.getQueue(queryKey).requests.filter((item) => {
      const reqAk = scopeKey(item.request.abortKey, item.request.scope);
      return reqAk === ak && item.retries > 0 && !currentDispatcher.hasRunningRequest(queryKey, item.requestId);
    });
    waitingForRetry.forEach((item) => {
      currentDispatcher.delete(queryKey, item.requestId, scopeKey(item.request.abortKey, item.request.scope));
    });
    // They were not running, so no loading event is going to end the loading state they kept
    if (waitingForRetry.length && !currentDispatcher.hasRunningRequests(queryKey) && !store.pendingRequests?.size) {
      actions.setLoading(false);
    }
  };

  // Callbacks setters and abort work on the store only, so they are created once - their identity is stable between the renders
  store.result = [
    {
      abort,
      onSuccess: (callback: OnSuccessCallbackType<R>) => {
        store.onSuccessCallback = callback;
      },
      onError: (callback: OnErrorCallbackType<R>) => {
        store.onErrorCallback = callback;
      },
      onAbort: (callback: OnErrorCallbackType<R>) => {
        store.onAbortCallback = callback;
      },
      onOfflineError: (callback: OnErrorCallbackType<R>) => {
        store.onOfflineErrorCallback = callback;
      },
      onFinished: (callback: OnFinishedCallbackType<R>) => {
        store.onFinishedCallback = callback;
      },
      onRequestStart: (callback: OnStartCallbackType<R>) => {
        store.onRequestStartCallback = callback;
        addQueueListener("onRequestStart");
      },
      onResponseStart: (callback: OnStartCallbackType<R>) => {
        store.onResponseStartCallback = callback;
        addQueueListener("onResponseStart");
      },
      onDownloadProgress: (callback: OnProgressCallbackType) => {
        store.onDownloadProgressCallback = callback;
        addQueueListener("onDownloadProgress");
      },
      onUploadProgress: (callback: OnProgressCallbackType) => {
        store.onUploadProgressCallback = callback;
        addQueueListener("onUploadProgress");
      },
      onRetry: (callback: OnRetryCallbackType<R>) => {
        store.onRetryCallback = callback;
        addQueueListener("onRetry");
      },
    },
    {
      addCacheDataListener,
      clearCacheDataListener,
      addLifecycleListeners,
      removeLifecycleListener,
      clearLifecycleListeners,
    },
  ];

  return store;
};

/**
 * This is helper hook that handles main Hyper-Fetch event/data flow
 * @internal
 * @param options
 * @returns
 */
export const useRequestEvents = <R extends RequestInstance>(
  props: UseRequestEventsPropsType<R>,
): UseRequestEventsReturnType<R> => {
  const storeRef = useRef<RequestEventsStore<R> | null>(null);
  if (!storeRef.current) {
    storeRef.current = createRequestEventsStore(props);
  }
  const store = storeRef.current;
  store.props = props;

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- created once with the store, it reads the latest render
  useEffect(store.mount, [store]);

  return store.result;
};
