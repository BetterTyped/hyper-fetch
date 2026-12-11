import type { AdapterInstance } from "adapter";
import type { Client } from "client";
import type {
  RequestAbortEventType,
  RequestEventType,
  RequestLoadingEventType,
  RequestProgressEventType,
  RequestResponseEventType,
  RequestRemovedEventType,
  RequestDeduplicatedEventType,
  RequestRetryEventType,
} from "managers";
import {
  getRequestStarByQueryKey,
  getResponseStartByQueryKey,
  getDownloadProgressByQueryKey,
  getUploadProgressByQueryKey,
  getResponseByIdKey,
  getAbortByAbortKey,
  getAbortByIdKey,
  getResponseByCacheKey,
  getUploadProgressByIdKey,
  getDownloadProgressByIdKey,
  getResponseStartByIdKey,
  getRequestStartByIdKey,
  getLoadingByQueryKey,
  getLoadingByIdKey,
  getRemoveByQueryKey,
  getRemoveByIdKey,
  getLoadingKey,
  getRequestStartKey,
  getUploadProgressKey,
  getDownloadProgressKey,
  getResponseKey,
  getAbortKey,
  getRemoveKey,
  getResponseStartKey,
  getLoadingByCacheKey,
  getRequestDeduplicatedKey,
  getRequestFailedKey,
  getRequestFailedByQueryKey,
  getRequestFailedByIdKey,
  getRequestDeduplicatedByIdKey,
  getRequestDeduplicatedByCacheKey,
  getRequestDeduplicatedByQueryKey,
  getRetryKey,
  getRetryByIdKey,
  getRetryByQueryKey,
  getRequestEventGroup,
  requestEventGroups as groups,
} from "managers";
import type { RequestInstance } from "request";
import type { ExtendRequest } from "types";
/* eslint-disable max-params */
import type { EventEmitterLike } from "utils";
import { EventEmitter as CountingEmitter } from "utils";

/** Create event emitters and listeners for the request lifecycle: loading, progress, response, retry, abort, deduplication, and removal. */
export const getRequestManagerEvents = (emitter: EventEmitterLike) => {
  // The emitter of the request manager counts the listeners of every kind of event. Any other emitter gets them all.
  const counts = emitter instanceof CountingEmitter && emitter.getGroup === getRequestEventGroup ? emitter : null;

  /**
   * Whether the events of a group have to be emitted: something listens for one of them, or observes every event
   * (devtools). An event nothing listens for is left out before its name is built.
   */
  const isHeard = (group: number) => {
    return !counts || counts.emitCallbacks.length > 0 || counts.groupListenerCount(group) > 0;
  };

  /**
   * Adds a listener of an event and returns the function which removes it. The group of the event is known here, so
   * the emitter counts the listener without finding the group from the name.
   */
  const listen = (group: number, name: string, callback: (...args: any[]) => void): VoidFunction => {
    if (counts) {
      counts.on(name, callback, group);
      return () => {
        counts.off(name, callback, group);
      };
    }
    emitter.on(name, callback);
    return () => {
      emitter.removeListener(name, callback);
    };
  };

  return {
    /**
     * Emitters
     */

    /** Emit when a request is deduplicated (skipped because an identical one is in-flight) */
    emitDeduplicated: (data: RequestDeduplicatedEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.deduplicated)) {
        emitter.emit(getRequestDeduplicatedKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.deduplicatedById)) {
        emitter.emit(getRequestDeduplicatedByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.deduplicatedByCache)) {
        emitter.emit(getRequestDeduplicatedByCacheKey(data.request.cacheKey), data, isTriggeredExternally);
      }
      if (isHeard(groups.deduplicatedByQuery)) {
        emitter.emit(getRequestDeduplicatedByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit loading state changes for a request */
    emitLoading: (data: RequestLoadingEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.loading)) {
        emitter.emit(getLoadingKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.loadingById)) {
        emitter.emit(getLoadingByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.loadingByCache)) {
        emitter.emit(getLoadingByCacheKey(data.request.cacheKey), data, isTriggeredExternally);
      }
      if (isHeard(groups.loadingByQuery)) {
        emitter.emit(getLoadingByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit when a request starts being sent */
    emitRequestStart: (data: RequestEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.requestStart)) {
        emitter.emit(getRequestStartKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.requestStartById)) {
        emitter.emit(getRequestStartByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.requestStartByQuery)) {
        emitter.emit(getRequestStarByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },
    /** Emit when the response starts being received */
    emitResponseStart: (data: RequestEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.responseStart)) {
        emitter.emit(getResponseStartKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.responseStartById)) {
        emitter.emit(getResponseStartByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.responseStartByQuery)) {
        emitter.emit(getResponseStartByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit upload progress updates */
    emitUploadProgress: (data: RequestProgressEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.uploadProgress)) {
        emitter.emit(getUploadProgressKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.uploadProgressById)) {
        emitter.emit(getUploadProgressByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.uploadProgressByQuery)) {
        emitter.emit(getUploadProgressByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },
    /** Emit download progress updates */
    emitDownloadProgress: (data: RequestProgressEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.downloadProgress)) {
        emitter.emit(getDownloadProgressKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.downloadProgressById)) {
        emitter.emit(getDownloadProgressByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.downloadProgressByQuery)) {
        emitter.emit(getDownloadProgressByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit when a response is received */
    emitResponse: <Adapter extends AdapterInstance>(
      data: RequestResponseEventType<ExtendRequest<RequestInstance, { client: Client<any, Adapter> }>>,
      isTriggeredExternally = false,
    ): void => {
      if (isHeard(groups.response)) {
        emitter.emit(getResponseKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.responseById)) {
        emitter.emit(getResponseByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.responseByCache)) {
        emitter.emit(getResponseByCacheKey(data.request.cacheKey), data, isTriggeredExternally);
      }
    },

    /**
     * Emit when a request failed for good - its last response is an error and nothing will send it again. Aborted
     * requests are not failures, they have their own event.
     */
    emitRequestFailed: <Adapter extends AdapterInstance>(
      data: RequestResponseEventType<ExtendRequest<RequestInstance, { client: Client<any, Adapter> }>>,
      isTriggeredExternally = false,
    ): void => {
      if (isHeard(groups.failed)) {
        emitter.emit(getRequestFailedKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.failedById)) {
        emitter.emit(getRequestFailedByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.failedByQuery)) {
        emitter.emit(getRequestFailedByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit when a failed attempt schedules a retry - after its response, before the wait for the next attempt */
    emitRetry: (data: RequestRetryEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.retry)) {
        emitter.emit(getRetryKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.retryById)) {
        emitter.emit(getRetryByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.retryByQuery)) {
        emitter.emit(getRetryByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /** Emit when a request is aborted */
    emitAbort: (data: RequestAbortEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.abort)) {
        emitter.emit(getAbortKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.abortById)) {
        emitter.emit(getAbortByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.abortByKey)) {
        emitter.emit(getAbortByAbortKey(data.request.abortKey), data, isTriggeredExternally);
      }
    },

    /** Emit when a request is removed from the dispatcher queue */
    emitRemove: (data: RequestRemovedEventType<RequestInstance>, isTriggeredExternally = false): void => {
      if (isHeard(groups.remove)) {
        emitter.emit(getRemoveKey(), data, isTriggeredExternally);
      }
      if (isHeard(groups.removeById)) {
        emitter.emit(getRemoveByIdKey(data.requestId), data, isTriggeredExternally);
      }
      if (isHeard(groups.removeByQuery)) {
        emitter.emit(getRemoveByQueryKey(data.request.queryKey), data, isTriggeredExternally);
      }
    },

    /**
     * Listeners
     */

    /** Listen for deduplicated request events */
    onDeduplicated: <T extends RequestInstance>(
      callback: (data: RequestDeduplicatedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.deduplicated, getRequestDeduplicatedKey(), callback);
    },
    onDeduplicatedByQueue: <T extends RequestInstance>(
      queryKey: string,
      callback: (data: RequestDeduplicatedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.deduplicatedByQuery, getRequestDeduplicatedByQueryKey(queryKey), callback);
    },
    onDeduplicatedByCache: <T extends RequestInstance>(
      cacheKey: string,
      callback: (data: RequestDeduplicatedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.deduplicatedByCache, getRequestDeduplicatedByCacheKey(cacheKey), callback);
    },
    onDeduplicatedById: <T extends RequestInstance>(
      requestId: string,
      callback: (data: RequestDeduplicatedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.deduplicatedById, getRequestDeduplicatedByIdKey(requestId), callback);
    },

    // Loading
    onLoading: <T extends RequestInstance>(callback: (data: RequestLoadingEventType<T>) => void): VoidFunction => {
      return listen(groups.loading, getLoadingKey(), callback);
    },
    onLoadingByQueue: <T extends RequestInstance>(
      queryKey: string,
      callback: (data: RequestLoadingEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.loadingByQuery, getLoadingByQueryKey(queryKey), callback);
    },
    onLoadingByCache: <T extends RequestInstance>(
      cacheKey: string,
      callback: (data: RequestLoadingEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.loadingByCache, getLoadingByCacheKey(cacheKey), callback);
    },
    onLoadingById: <T extends RequestInstance>(
      requestId: string,
      callback: (data: RequestLoadingEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.loadingById, getLoadingByIdKey(requestId), callback);
    },

    // Request Start
    onRequestStart: <T extends RequestInstance>(callback: (details: RequestEventType<T>) => void): VoidFunction => {
      return listen(groups.requestStart, getRequestStartKey(), callback);
    },
    onRequestStartByQueue: <T extends RequestInstance>(
      queryKey: string,
      callback: (details: RequestEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.requestStartByQuery, getRequestStarByQueryKey(queryKey), callback);
    },
    onRequestStartById: <T extends RequestInstance>(
      requestId: string,
      callback: (details: RequestEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.requestStartById, getRequestStartByIdKey(requestId), callback);
    },

    // Response Start
    onResponseStart: <T extends RequestInstance>(callback: (details: RequestEventType<T>) => void): VoidFunction => {
      return listen(groups.responseStart, getResponseStartKey(), callback);
    },
    onResponseStartByQueue: <T extends RequestInstance>(
      queryKey: string,
      callback: (details: RequestEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.responseStartByQuery, getResponseStartByQueryKey(queryKey), callback);
    },
    onResponseStartById: <T extends RequestInstance>(
      requestId: string,
      callback: (details: RequestEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.responseStartById, getResponseStartByIdKey(requestId), callback);
    },

    // Progress
    onUploadProgress: <T extends RequestInstance = RequestInstance>(
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.uploadProgress, getUploadProgressKey(), callback);
    },
    onUploadProgressByQueue: <T extends RequestInstance = RequestInstance>(
      queryKey: string,
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.uploadProgressByQuery, getUploadProgressByQueryKey(queryKey), callback);
    },
    onUploadProgressById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.uploadProgressById, getUploadProgressByIdKey(requestId), callback);
    },

    onDownloadProgress: <T extends RequestInstance = RequestInstance>(
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.downloadProgress, getDownloadProgressKey(), callback);
    },
    onDownloadProgressByQueue: <T extends RequestInstance = RequestInstance>(
      queryKey: string,
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.downloadProgressByQuery, getDownloadProgressByQueryKey(queryKey), callback);
    },
    onDownloadProgressById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestProgressEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.downloadProgressById, getDownloadProgressByIdKey(requestId), callback);
    },

    // Response
    onResponse: <T extends RequestInstance>(callback: (data: RequestResponseEventType<T>) => void): VoidFunction => {
      return listen(groups.response, getResponseKey(), callback);
    },
    onResponseByCache: <T extends RequestInstance>(
      cacheKey: string,
      callback: (data: RequestResponseEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.responseByCache, getResponseByCacheKey(cacheKey), callback);
    },
    onResponseById: <T extends RequestInstance>(
      requestId: string,
      callback: (data: RequestResponseEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.responseById, getResponseByIdKey(requestId), callback);
    },

    // Failure
    /**
     * Listen for the requests that failed for good - once per request, after its last attempt. Retried attempts,
     * requests kept for the network and aborted requests are not reported.
     */
    onRequestFailed: <T extends RequestInstance = RequestInstance>(
      callback: (data: RequestResponseEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.failed, getRequestFailedKey(), callback);
    },
    onRequestFailedByQueue: <T extends RequestInstance = RequestInstance>(
      queryKey: string,
      callback: (data: RequestResponseEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.failedByQuery, getRequestFailedByQueryKey(queryKey), callback);
    },
    onRequestFailedById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestResponseEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.failedById, getRequestFailedByIdKey(requestId), callback);
    },

    // Abort
    onAbort: <T extends RequestInstance = RequestInstance>(
      callback: (request: RequestAbortEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.abort, getAbortKey(), callback);
    },
    onAbortByKey: <T extends RequestInstance = RequestInstance>(
      abortKey: string,
      callback: (request: RequestAbortEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.abortByKey, getAbortByAbortKey(abortKey), callback);
    },
    onAbortById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestAbortEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.abortById, getAbortByIdKey(requestId), callback);
    },

    // Retry
    /** Listen to every scheduled retry - the event carries the failed response, the retry number and its delay */
    onRetry: <T extends RequestInstance = RequestInstance>(
      callback: (data: RequestRetryEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.retry, getRetryKey(), callback);
    },
    /** Listen to the retries scheduled by the requests of the queue */
    onRetryByQueue: <T extends RequestInstance = RequestInstance>(
      queryKey: string,
      callback: (data: RequestRetryEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.retryByQuery, getRetryByQueryKey(queryKey), callback);
    },
    /** Listen to the retries scheduled by one request */
    onRetryById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestRetryEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.retryById, getRetryByIdKey(requestId), callback);
    },

    // Remove
    onRemove: <T extends RequestInstance = RequestInstance>(
      callback: (data: RequestRemovedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.remove, getRemoveKey(), callback);
    },
    onRemoveByQueue: <T extends RequestInstance = RequestInstance>(
      queryKey: string,
      callback: (data: RequestRemovedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.removeByQuery, getRemoveByQueryKey(queryKey), callback);
    },
    onRemoveById: <T extends RequestInstance = RequestInstance>(
      requestId: string,
      callback: (data: RequestRemovedEventType<T>) => void,
    ): VoidFunction => {
      return listen(groups.removeById, getRemoveByIdKey(requestId), callback);
    },
  };
};
