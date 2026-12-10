/* eslint-disable @typescript-eslint/naming-convention */
import type {
  RequestEventType,
  RequestInstance,
  RequestProgressEventType,
  RequestResponseEventType,
  RequestRetryEventType,
} from "@hyper-fetch/core";
import { scopeKey } from "@hyper-fetch/core";
import type {
  OnErrorCallbackType,
  OnSuccessCallbackType,
  UseRequestEventsActionsType,
  UseTrackedStateActions,
  UseTrackedStateType,
} from "helpers";
import { cacheStateKeys } from "helpers/use-tracked-state/use-tracked-state.memo";
import { isSameScope } from "utils/scope.utils";

import type { FetchStore, QueueEventName } from "./use-fetch.store";

/*
 * What a `useFetch` hands out - its actions and callbacks - and the work they do. Functions of the module working on
 * the store, so the class of the store keeps only what every hook runs.
 */

type State<R extends RequestInstance, TSelected> = UseTrackedStateType<R, TSelected>;

/** Actions work on the store only, so they are created once - their identity is stable between the renders */
export const createFetchActions = <R extends RequestInstance, TSelected>(
  store: FetchStore<R, TSelected>,
): UseTrackedStateActions<R, TSelected> => {
  return {
    setData: (data) => {
      store.isLocalData = true;
      store.state.data = data instanceof Function ? data(store.state.data ?? null) : data;
      store.renderOneKeyTrigger("data");
    },
    setError: (error) => {
      store.state.error = error instanceof Function ? error(store.state.error ?? null) : error;
      store.renderOneKeyTrigger("error");
    },
    setLoading: (loading) => {
      const value = loading instanceof Function ? loading(store.state.loading) : loading;
      if (value === store.state.loading) {
        return;
      }
      store.state.loading = value;
      store.renderOneKeyTrigger("loading");
    },
    setStatus: (status) => {
      const value = status instanceof Function ? status(store.state.status ?? null) : status;
      if (value === store.state.status) {
        return;
      }
      store.state.status = value;
      store.renderOneKeyTrigger("status");
    },
    setSuccess: (success) => {
      const value = success instanceof Function ? success(store.state.success || false) : success;
      if (value === store.state.success) {
        return;
      }
      store.state.success = value;
      store.renderOneKeyTrigger("success");
    },
    setExtra: (extra) => {
      const value = extra instanceof Function ? extra(store.state.extra) : extra;
      if (value === store.state.extra) {
        return;
      }
      store.state.extra = value;
      store.renderOneKeyTrigger("extra");
    },
    setRetries: (retries) => {
      const value = retries instanceof Function ? retries(store.state.retries || 0) : retries;
      if (value === store.state.retries) {
        return;
      }
      store.state.retries = value;
      store.renderOneKeyTrigger("retries");
    },
    setResponseTimestamp: (timestamp) => {
      const value = timestamp instanceof Function ? timestamp(store.state.responseTimestamp) : timestamp;
      if (value === store.state.responseTimestamp) {
        return;
      }
      const previous = store.state.responseTimestamp;
      store.state.responseTimestamp =
        timestamp instanceof Function ? timestamp(previous ? new Date(previous) : null) : timestamp;
      store.renderOneKeyTrigger("responseTimestamp");
    },
    setRequestTimestamp: (timestamp) => {
      const value = timestamp instanceof Function ? timestamp(store.state.requestTimestamp) : timestamp;
      if (value === store.state.requestTimestamp) {
        return;
      }
      const previous = store.state.requestTimestamp;
      store.state.requestTimestamp =
        timestamp instanceof Function ? timestamp(previous ? new Date(previous) : null) : timestamp;
      store.renderOneKeyTrigger("requestTimestamp");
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
        extra: store.request.client.adapter.defaultExtra,
        retries: 0,
        responseTimestamp: null,
        requestTimestamp: null,
      } as State<R, TSelected>;
      store.renderKeyTrigger(cacheStateKeys);
    },
  };
};

export const handleResponseCallbacks = <R extends RequestInstance, TSelected>(
  store: FetchStore<R, TSelected>,
  values: RequestResponseEventType<R>,
) => {
  const { request, logger } = store;
  const { success } = values.response;
  const { isOffline, isCanceled } = values.details;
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
  if (callback || store.onFinishedCallback) {
    const paramsWithContext = { ...values, mutationContext: undefined } as any;
    callback?.(paramsWithContext);
    // Read again - it is the callback registered when it is called, also when the first callback has just set it
    store.onFinishedCallback?.(paramsWithContext);
  }
};

/**
 * Listens for an event of the queue the hook follows, once. Called for the callbacks which are already registered
 * when the hook starts to follow a request, and by the callback setters for the ones registered later.
 */
export const addQueueListener = <R extends RequestInstance, TSelected>(
  store: FetchStore<R, TSelected>,
  name: QueueEventName,
) => {
  const queue = store.queueListeners;
  if (!queue || queue.unmounts.has(name)) {
    return;
  }
  const { request: req } = queue;
  const { events } = req.client.requestManager;
  const { queryKey } = req;
  const isOwnScope = (request: RequestInstance | undefined) => isSameScope(request?.scope, req.scope);

  switch (name) {
    case "onRequestStart": {
      const listener = (details: RequestEventType<R>) => {
        if (isOwnScope(details.request)) {
          store.onRequestStartCallback?.(details);
        }
      };
      queue.unmounts.set(name, events.onRequestStartByQueue(queryKey, listener));
      break;
    }
    case "onResponseStart": {
      const listener = (details: RequestEventType<R>) => {
        if (isOwnScope(details.request)) {
          store.onResponseStartCallback?.(details);
        }
      };
      queue.unmounts.set(name, events.onResponseStartByQueue(queryKey, listener));
      break;
    }
    case "onUploadProgress": {
      const listener = (data: RequestProgressEventType<RequestInstance>) => {
        if (isOwnScope(data.request)) {
          store.onUploadProgressCallback?.(data);
        }
      };
      queue.unmounts.set(name, events.onUploadProgressByQueue(queryKey, listener));
      break;
    }
    case "onDownloadProgress": {
      const listener = (data: RequestProgressEventType<RequestInstance>) => {
        if (isOwnScope(data.request)) {
          store.onDownloadProgressCallback?.(data);
        }
      };
      queue.unmounts.set(name, events.onDownloadProgressByQueue(queryKey, listener));
      break;
    }
    default: {
      const listener = (data: RequestRetryEventType<R>) => {
        if (isOwnScope(data.request)) {
          store.onRetryCallback?.(data);
        }
      };
      queue.unmounts.set(name, events.onRetryByQueue(queryKey, listener));
    }
  }
};

/** Callbacks setters and abort work on the store only, so they are created once - their identity is stable */
export const createFetchCallbacks = <R extends RequestInstance, TSelected>(
  store: FetchStore<R, TSelected>,
): UseRequestEventsActionsType<R> => {
  return {
    abort: () => abortFetch(store),
    onSuccess: (callback) => {
      store.onSuccessCallback = callback;
    },
    onError: (callback) => {
      store.onErrorCallback = callback;
    },
    onAbort: (callback) => {
      store.onAbortCallback = callback;
    },
    onOfflineError: (callback) => {
      store.onOfflineErrorCallback = callback;
    },
    onFinished: (callback) => {
      store.onFinishedCallback = callback;
    },
    onRequestStart: (callback) => {
      store.onRequestStartCallback = callback;
      addQueueListener(store, "onRequestStart");
    },
    onResponseStart: (callback) => {
      store.onResponseStartCallback = callback;
      addQueueListener(store, "onResponseStart");
    },
    onDownloadProgress: (callback) => {
      store.onDownloadProgressCallback = callback;
      addQueueListener(store, "onDownloadProgress");
    },
    onUploadProgress: (callback) => {
      store.onUploadProgressCallback = callback;
      addQueueListener(store, "onUploadProgress");
    },
    onRetry: (callback) => {
      store.onRetryCallback = callback;
      addQueueListener(store, "onRetry");
    },
  };
};

/** Aborts the requests of the hook - the running ones and the ones waiting for their retry */
export const abortFetch = <R extends RequestInstance, TSelected>(store: FetchStore<R, TSelected>) => {
  const { request: currentRequest } = store;
  const dispatcher = currentRequest.client.fetchDispatcher;
  const ak = scopeKey(currentRequest.abortKey, currentRequest.scope);
  const requests = dispatcher.getAllRunningRequests();
  requests.forEach((requestData) => {
    const reqAk = scopeKey(requestData.request.abortKey, requestData.request.scope);
    if (reqAk === ak) {
      const qk = scopeKey(requestData.request.queryKey, requestData.request.scope);
      dispatcher.delete(qk, requestData.requestId, reqAk);
    }
  });

  // A failed attempt waiting for its retry is not running, but it is still in flight for the user - remove it so
  // the retry does not start after the abort
  const queryKey = scopeKey(currentRequest.queryKey, currentRequest.scope);
  const waitingForRetry = dispatcher.getQueue(queryKey).requests.filter((item) => {
    const reqAk = scopeKey(item.request.abortKey, item.request.scope);
    return reqAk === ak && item.retries > 0 && !dispatcher.hasRunningRequest(queryKey, item.requestId);
  });
  waitingForRetry.forEach((item) => {
    dispatcher.delete(queryKey, item.requestId, scopeKey(item.request.abortKey, item.request.scope));
  });
  // They were not running, so no loading event is going to end the loading state they kept
  if (waitingForRetry.length > 0 && !dispatcher.hasRunningRequests(queryKey)) {
    store.actions.setLoading(false);
  }
};
