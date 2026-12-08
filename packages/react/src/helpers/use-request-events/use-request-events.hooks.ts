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
 * Everything the hook keeps between the renders. It is created once and kept in a single ref - the maps, the sets
 * and the callback holders are not created again with every render, only to be thrown away.
 */
const createStore = <R extends RequestInstance>(
  request: R,
  dispatcher: UseRequestEventsPropsType<R>["dispatcher"],
) => ({
  // Always point to the request and the dispatcher from the latest render - handlers created once can use them safely
  requestRef: { current: request },
  dispatcherRef: { current: dispatcher },
  // Callbacks
  onSuccessCallback: { current: null as null | OnSuccessCallbackType<R> },
  onErrorCallback: { current: null as null | OnErrorCallbackType<R> },
  onAbortCallback: { current: null as null | OnErrorCallbackType<R> },
  onOfflineErrorCallback: { current: null as null | OnErrorCallbackType<R> },
  onFinishedCallback: { current: null as null | OnFinishedCallbackType<R> },
  onRequestStartCallback: { current: null as null | OnStartCallbackType<R> },
  onResponseStartCallback: { current: null as null | OnStartCallbackType<R> },
  onDownloadProgressCallback: { current: null as null | OnProgressCallbackType },
  onUploadProgressCallback: { current: null as null | OnProgressCallbackType },
  onRetryCallback: { current: null as null | OnRetryCallbackType<R> },
  // Listeners unmounting
  lifecycleEvents: { current: new Map() as UseRequestEventsLifecycleMap },
  dataEvents: { current: null as UseRequestEventsDataMap | null },
  // Queue the hook follows, with the listeners added once their callback is registered
  queueListeners: { current: null as null | { request: R; unmounts: Map<QueueEventName, VoidFunction> } },
  // Rollback and invalidation are settled by the core - here we only deliver the context to the callbacks
  optimisticResultsRef: { current: new Map<string, OptimisticCallbackResult<any>>() },
  // Requests which already got their last response - their removal from the queue is only a cleanup
  settledRequests: { current: new Set<string>() },
  // Requests sent with their ids (useSubmit) which are submitted or in flight. The hook is loading as long as there
  // are any - also between two queued requests and when the requests have different keys.
  pendingRequests: { current: new Set<string>() },
  // Queue which the loading and data listeners follow - the one of the latest request
  listenedQueryKey: { current: null as string | null },
  // Sending can outlive the component - the unmount cleanup never sees listeners attached after it ran
  isMounted: { current: true },
  // Callbacks setters and abort, created with the first render
  callbacks: { current: null as UseRequestEventsReturnType<R>[0] | null },
});

/**
 * This is helper hook that handles main Hyper-Fetch event/data flow
 * @internal
 * @param options
 * @returns
 */
export const useRequestEvents = <R extends RequestInstance>({
  request,
  dispatcher,
  logger,
  actions,
  setCacheData,
  getIsDataProcessing,
  getIsWaitingForRetry,
}: UseRequestEventsPropsType<R>): UseRequestEventsReturnType<R> => {
  const { cache, requestManager } = request.client;

  const storeRef = useRef<ReturnType<typeof createStore<R>> | null>(null);
  if (!storeRef.current) {
    storeRef.current = createStore(request, dispatcher);
  }
  const {
    requestRef,
    dispatcherRef,
    onSuccessCallback,
    onErrorCallback,
    onAbortCallback,
    onOfflineErrorCallback,
    onFinishedCallback,
    onRequestStartCallback,
    onResponseStartCallback,
    onDownloadProgressCallback,
    onUploadProgressCallback,
    onRetryCallback,
    lifecycleEvents,
    dataEvents,
    queueListeners,
    optimisticResultsRef,
    settledRequests,
    pendingRequests,
    listenedQueryKey,
    isMounted,
    callbacks,
  } = storeRef.current;
  requestRef.current = request;
  dispatcherRef.current = dispatcher;

  const removeLifecycleListener = (requestId: string) => {
    const event = lifecycleEvents.current.get(requestId);
    event?.unmount();
    lifecycleEvents.current.delete(requestId);
  };

  const clearLifecycleListeners = () => {
    const events = lifecycleEvents.current;
    const listeners = [...events.values()];
    listeners.forEach((value) => {
      value.unmount();
    });
    events.clear();
    pendingRequests.current.clear();
  };

  // ******************
  // Response handlers
  // ******************

  const handleResponseCallbacks = (values: RequestResponseEventType<R>) => {
    const { success } = values.response;
    const { isOffline, isCanceled, willRetry } = values.details;
    const opt = optimisticResultsRef.current.get(values.requestId);
    const paramsWithContext = { ...values, mutationContext: opt?.context } as any;
    const isOfflineError = request.offline && isOffline && !success;

    if (isOfflineError) {
      logger.debug({ title: "Performing offline error callback", type: "system", extra: values });
      onOfflineErrorCallback.current?.(paramsWithContext);
    } else if (isCanceled) {
      logger.debug({ title: "Performing abort callback", type: "system", extra: values });
      onAbortCallback.current?.(paramsWithContext);
    } else if (success) {
      logger.debug({ title: "Performing success callback", type: "system", extra: values });
      onSuccessCallback.current?.(paramsWithContext);
    } else {
      logger.debug({ title: "Performing error callback", type: "system", extra: values });
      onErrorCallback.current?.(paramsWithContext);
    }
    onFinishedCallback.current?.(paramsWithContext);
    // Retried and offline requests respond again, their callbacks still need the context
    if (!willRetry && (!isOfflineError || isCanceled)) {
      optimisticResultsRef.current.delete(values.requestId);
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
        pendingRequests.current.size === 0;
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
      onDownloadProgressCallback.current?.(data);
    };
  };

  const handleUploadProgress = (req: R) => {
    return (data: RequestProgressEventType<RequestInstance>) => {
      if (!isSameScope(data.request?.scope, req.scope)) {
        return;
      }
      onUploadProgressCallback.current?.(data);
    };
  };

  const handleRequestStart = (req: R) => {
    return (details: RequestEventType<R>) => {
      if (!isSameScope(details.request?.scope, req.scope)) {
        return;
      }
      onRequestStartCallback.current?.(details);
    };
  };
  const handleResponseStart = (req: R) => {
    return (details: RequestEventType<R>) => {
      if (!isSameScope(details.request?.scope, req.scope)) {
        return;
      }
      onResponseStartCallback.current?.(details);
    };
  };

  const handleRetry = (req: R) => {
    return (data: RequestRetryEventType<R>) => {
      if (!isSameScope(data.request?.scope, req.scope)) {
        return;
      }
      onRetryCallback.current?.(data);
    };
  };

  const handleResponse = (req: R) => {
    return (values: RequestResponseEventType<R>) => {
      if (!isSameScope(values.request?.scope, req.scope)) {
        return;
      }

      // This attempt is over - a retried request becomes pending again when its next attempt starts
      pendingRequests.current.delete(values.requestId);

      // Marked before the mapper runs - an async mapper answers after the dispatcher removed the request.
      // Failed attempts which are retried or kept for the connection to return respond once again.
      const { success } = values.response;
      const { isCanceled, isOffline, willRetry } = values.details;
      const willRespondAgain = !success && !isCanceled && (willRetry || (!!req.offline && isOffline));
      if (!willRespondAgain) {
        settledRequests.current.add(values.requestId);
      }

      // The loading listeners follow the queue of the latest request. A request sent earlier to another queue
      // (other params) is not heard by them, so when it is the last one, it ends the loading state here.
      const queryKey = scopeKey(req.queryKey, req.scope);
      const isLastRequest = pendingRequests.current.size === 0 && !dispatcher.hasRunningRequests(queryKey);
      if (isLastRequest && listenedQueryKey.current !== null && listenedQueryKey.current !== queryKey) {
        actions.setLoading(dispatcher.hasRunningRequests(listenedQueryKey.current));
      }

      // The mapper of the listened request - it can differ from the request of the current render
      const data = runResponseMapper(req, values.response);

      if (data instanceof Promise) {
        return (async () => {
          const response = (await data) as ResponseType<any, any, ExtractAdapterType<R>>;
          // The mapper can outlive the component - the unmount cleanup can't stop a response already being mapped
          if (!isMounted.current) {
            return;
          }
          handleResponseCallbacks({ ...values, response });
        })();
      }
      // Callbacks receive the same (mapped) response as the hook state
      return handleResponseCallbacks({
        ...values,
        response: (data || values.response) as ResponseType<any, any, ExtractAdapterType<R>>,
      });
    };
  };

  const handleRemove = ({ requestId, request: removedRequest }: RequestRemovedEventType<R>) => {
    // Removed before its last response - aborted with the hook, deleted or cleared from the queue. No response is
    // going to reach the listeners anymore, so the removal is what ends the request: the abort callback runs with
    // the same "deleted" response that `submit()` resolves with.
    if (!settledRequests.current.has(requestId) && lifecycleEvents.current.has(requestId)) {
      const timestamp = Date.now();
      handleResponseCallbacks({
        request: removedRequest,
        requestId,
        response: {
          data: null,
          error: getErrorMessage("deleted") as ExtractErrorType<R>,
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
          addedTimestamp: timestamp,
          triggerTimestamp: timestamp,
          requestTimestamp: timestamp,
          responseTimestamp: timestamp,
        },
      });
    }
    settledRequests.current.delete(requestId);
    pendingRequests.current.delete(requestId);
    optimisticResultsRef.current.delete(requestId);
    removeLifecycleListener(requestId);
  };

  // ******************
  // Data Listeners
  // ******************

  const clearCacheDataListener = () => {
    dataEvents.current?.unmount();
    dataEvents.current = null;
  };

  const addCacheDataListener = (req: R) => {
    if (!isMounted.current) {
      return () => undefined;
    }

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
      setCacheData(cacheData);
      // Cache data brings the loading state of its own queue only - other requests of the hook can still be pending
      if (pendingRequests.current.size > 0) {
        actions.setLoading(true);
      }
    });

    // The hook shows this data - the cache must not collect it while the hook is mounted
    const stopObserving = cache.observe(scopeKey(req.cacheKey, req.scope));

    const unmount = () => {
      loadingUnmount();
      getResponseUnmount();
      stopObserving();
    };

    clearCacheDataListener();
    dataEvents.current = { unmount };
    listenedQueryKey.current = scopeKey(req.queryKey, req.scope);

    return unmount;
  };

  // ******************
  // Lifecycle Listeners
  // ******************

  /**
   * Listens for an event of the queue the hook follows, once. Called for the callbacks which are already registered
   * when the hook starts to follow a request, and by the callback setters for the ones registered later.
   * It reads the store only, so the setters created with the first render can call it.
   */
  const addQueueListener = (name: QueueEventName) => {
    const queue = queueListeners.current;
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
    if (!isMounted.current) {
      return () => undefined;
    }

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
      queueListeners.current = queue;
      if (onRequestStartCallback.current) {
        addQueueListener("onRequestStart");
      }
      if (onResponseStartCallback.current) {
        addQueueListener("onResponseStart");
      }
      if (onUploadProgressCallback.current) {
        addQueueListener("onUploadProgress");
      }
      if (onDownloadProgressCallback.current) {
        addQueueListener("onDownloadProgress");
      }
      if (onRetryCallback.current) {
        addQueueListener("onRetry");
      }

      const unmount = () => {
        queue.unmounts.forEach((unmountListener) => unmountListener());
        queue.unmounts.clear();
        if (queueListeners.current === queue) {
          queueListeners.current = null;
        }
        responseUnmount();
      };

      lifecycleEvents.current.set(queryKey, { unmount });

      return unmount;
    }
    /**
     * useSubmit handles requesting by requestIds, this makes it possible to track single requests
     */
    if (optimisticResult) {
      optimisticResultsRef.current.set(requestId, optimisticResult);
    }
    pendingRequests.current.add(requestId);
    const onRequestStart = handleRequestStart(req);
    const requestRemove = requestManager.events.onRemoveById(requestId, handleRemove);
    const requestStartUnmount = requestManager.events.onRequestStartById<R>(requestId, (details) => {
      // Every attempt, also a retry or one postponed until the connection returned
      pendingRequests.current.add(requestId);
      onRequestStart(details);
    });
    const responseStartUnmount = requestManager.events.onResponseStartById(requestId, handleResponseStart(req));
    const responseUnmount = requestManager.events.onResponseById(requestId, handleResponse(req));
    const uploadUnmount = requestManager.events.onUploadProgressById(requestId, handleUploadProgress(req));
    const downloadUnmount = requestManager.events.onDownloadProgressById(requestId, handleDownloadProgress(req));
    const retryUnmount = requestManager.events.onRetryById(requestId, handleRetry(req));

    const unmount = () => {
      requestRemove();
      retryUnmount();
      downloadUnmount();
      uploadUnmount();
      requestStartUnmount();
      responseStartUnmount();
      responseUnmount();
    };

    lifecycleEvents.current.set(requestId, { unmount });

    return unmount;
  };

  // ******************
  // Abort
  // ******************

  const abort = () => {
    const currentRequest = requestRef.current;
    const currentDispatcher = dispatcherRef.current;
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
    if (waitingForRetry.length && !currentDispatcher.hasRunningRequests(queryKey) && !pendingRequests.current.size) {
      actions.setLoading(false);
    }
  };

  // ******************
  // Lifecycle
  // ******************

  /**
   * On unmount we want to clear all the listeners to prevent memory leaks
   */
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      // Unmount listeners
      clearLifecycleListeners();
      clearCacheDataListener();
    };
    // Mounted once - the cleanup works on the store only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Callbacks setters and abort work on the store only, so they are created once - their identity is stable between the renders
  if (!callbacks.current) {
    callbacks.current = {
      abort,
      onSuccess: (callback: OnSuccessCallbackType<R>) => {
        onSuccessCallback.current = callback;
      },
      onError: (callback: OnErrorCallbackType<R>) => {
        onErrorCallback.current = callback;
      },
      onAbort: (callback: OnErrorCallbackType<R>) => {
        onAbortCallback.current = callback;
      },
      onOfflineError: (callback: OnErrorCallbackType<R>) => {
        onOfflineErrorCallback.current = callback;
      },
      onFinished: (callback: OnFinishedCallbackType<R>) => {
        onFinishedCallback.current = callback;
      },
      onRequestStart: (callback: OnStartCallbackType<R>) => {
        onRequestStartCallback.current = callback;
        addQueueListener("onRequestStart");
      },
      onResponseStart: (callback: OnStartCallbackType<R>) => {
        onResponseStartCallback.current = callback;
        addQueueListener("onResponseStart");
      },
      onDownloadProgress: (callback: OnProgressCallbackType) => {
        onDownloadProgressCallback.current = callback;
        addQueueListener("onDownloadProgress");
      },
      onUploadProgress: (callback: OnProgressCallbackType) => {
        onUploadProgressCallback.current = callback;
        addQueueListener("onUploadProgress");
      },
      onRetry: (callback: OnRetryCallbackType<R>) => {
        onRetryCallback.current = callback;
        addQueueListener("onRetry");
      },
    };
  }

  return [
    callbacks.current,
    {
      addCacheDataListener,
      clearCacheDataListener,
      addLifecycleListeners,
      removeLifecycleListener,
      clearLifecycleListeners,
    },
  ];
};
