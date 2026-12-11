import type {
  ResponseSuccessType,
  ResponseErrorType,
  ProgressDataType,
  ProgressType,
  AdapterInstance,
  AdapterListenedEventType,
} from "adapter";
import { getErrorMessage, RequestProcessingError } from "adapter";
import type { LoggerMethods } from "managers";
import {
  getDownloadProgressByIdKey,
  getDownloadProgressByQueryKey,
  getDownloadProgressKey,
  getRequestStarByQueryKey,
  getRequestStartByIdKey,
  getRequestStartKey,
  getResponseStartByIdKey,
  getResponseStartByQueryKey,
  getResponseStartKey,
  getUploadProgressByIdKey,
  getUploadProgressByQueryKey,
  getUploadProgressKey,
  canHaveRequestListeners,
  requestEventGroups as groups,
} from "managers";
import type { RequestInstance, ProgressEventType } from "request";
import { getProgressData, scopeKey } from "request";
import type {
  ExtractResponseType,
  ExtractErrorType,
  ExtractPayloadType,
  ExtractAdapterOptionsType,
  ExtractAdapterStatusType,
  ExtractAdapterExtraType,
} from "types";

/** Tells a promise, or anything else which is awaited like one, from a plain value */
const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  !!value &&
  (typeof value === "object" || typeof value === "function") &&
  typeof (value as { then?: unknown }).then === "function";

/**
 * One turn of the microtask queue. A response which nothing intercepts still waits for it: an adapter calls
 * `onSuccess` or `onError` in the middle of its own step, and some close the response after that call. The plugins and
 * the caller hear of the response once that step is done, with interceptors or without them.
 */
const adapterStepDone = Promise.resolve();

export const getAdapterBindings = async <T extends AdapterInstance>({
  request: baseRequest,
  requestId,
  resolve,
  onStartTime,
  internalErrorMapping,
}: {
  request: RequestInstance;
  requestId: string;
  resolve: (value: ResponseSuccessType<any, T> | ResponseErrorType<any, T>) => void;
  onStartTime: (timestamp: number) => void;
  internalErrorMapping: (error: ReturnType<typeof getErrorMessage>) => any;
}) => {
  const { requestManager, loggerManager } = baseRequest.client;
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const { unstable_payloadMapper } = baseRequest.client.adapter;

  // The adapter keeps its logger - bindings created without an initialized adapter get their own
  const logger = baseRequest.client.adapter?.logger ?? loggerManager.initialize(baseRequest.client, "Adapter");

  let requestStartTimestamp: null | number = null;
  let responseStartTimestamp: null | number = null;
  let request = baseRequest;

  // Progress
  let requestTotal = 1;
  let responseTotal = 1;
  // Last emitted progress - an identical update is not emitted again
  let previousRequestProgress: { total: number; loaded: number } | null = null;
  let previousResponseProgress: { total: number; loaded: number } | null = null;

  const isSameProgress = (previous: { total: number; loaded: number } | null, next: ProgressType) =>
    !!previous && previous.total === next.total && previous.loaded === next.loaded;

  // Pre request modifications
  logger.debug({
    title: `Running middleware callbacks`,
    type: "request",
    extra: {
      request,
      requestId,
    },
  });

  // A step nothing is registered for is not waited for: every await is a turn of the microtask queue, and a client
  // without interceptors would spend several of them before its request reaches the transport
  if (request.client.unstable_onRequestCallbacks.length) {
    request = await request.client.unstable_modifyRequest(request);
  }

  if (request.auth && request.client.unstable_onAuthCallbacks.length) {
    request = await request.client.unstable_modifyAuth(request);
  }

  if (request.unstable_requestMapper) {
    request = await request.unstable_requestMapper(request, requestId);
  }

  // Request Setup
  const { client, abortKey } = request;
  const scopedAbortKey = scopeKey(abortKey, request.scope);

  // eslint-disable-next-line prefer-destructuring
  let payload = request.payload;

  if (request.unstable_payloadMapper) {
    payload = request.unstable_payloadMapper<ExtractPayloadType<RequestInstance>>(request.payload);
  } else if (unstable_payloadMapper) {
    payload = unstable_payloadMapper(payload);
  }
  // Only a mapper which returns a promise is waited for
  if (isThenable(payload)) {
    payload = await payload;
  }

  // Defaults from `adapter.setAdapterDefaults()`, overridden by the options of the request
  const adapterDefaults = client.adapter.unstable_getAdapterDefaults?.(request as any);
  const adapterOptions = (adapterDefaults ? { ...adapterDefaults, ...request.options } : request.options) as
    | ExtractAdapterOptionsType<T>
    | undefined;
  const startTime = Date.now();
  onStartTime(startTime);

  const getRequestStartTimestamp = () => {
    return requestStartTimestamp;
  };

  const getResponseStartTimestamp = () => {
    return responseStartTimestamp;
  };

  // Progress

  const getTotal = (previousTotal: number, progress?: ProgressDataType) => {
    if (!progress) {
      return previousTotal;
    }
    const total = Number(progress.total || 0);
    const loaded = Number(progress.loaded || 0);
    return Math.max(total, loaded, previousTotal);
  };

  /**
   * Tells if anything listens for an event of this request right now: a callback or a hook of the call, a listener
   * of its queue or of every request, or an observer of all the events like the devtools. Adapters use it to skip the
   * work a transport needs only for reporting, e.g. following the progress of a transfer. Listeners come and go
   * while the request is running, so ask at the moment the work would be done.
   */
  const hasListeners = (event: AdapterListenedEventType): boolean => {
    const { emitter } = requestManager;

    if (emitter.emitCallbacks.length > 0) {
      return true;
    }

    const { queryKey } = request;

    switch (event) {
      case "requestStart": {
        return (
          (canHaveRequestListeners(emitter, groups.requestStartById) &&
            emitter.listenerCount(getRequestStartByIdKey(requestId)) > 0) ||
          (canHaveRequestListeners(emitter, groups.requestStartByQuery) &&
            emitter.listenerCount(getRequestStarByQueryKey(queryKey)) > 0) ||
          (canHaveRequestListeners(emitter, groups.requestStart) && emitter.listenerCount(getRequestStartKey()) > 0)
        );
      }
      case "responseStart": {
        return (
          (canHaveRequestListeners(emitter, groups.responseStartById) &&
            emitter.listenerCount(getResponseStartByIdKey(requestId)) > 0) ||
          (canHaveRequestListeners(emitter, groups.responseStartByQuery) &&
            emitter.listenerCount(getResponseStartByQueryKey(queryKey)) > 0) ||
          (canHaveRequestListeners(emitter, groups.responseStart) && emitter.listenerCount(getResponseStartKey()) > 0)
        );
      }
      case "uploadProgress": {
        return (
          (canHaveRequestListeners(emitter, groups.uploadProgressById) &&
            emitter.listenerCount(getUploadProgressByIdKey(requestId)) > 0) ||
          (canHaveRequestListeners(emitter, groups.uploadProgressByQuery) &&
            emitter.listenerCount(getUploadProgressByQueryKey(queryKey)) > 0) ||
          (canHaveRequestListeners(emitter, groups.uploadProgress) && emitter.listenerCount(getUploadProgressKey()) > 0)
        );
      }
      default: {
        return (
          (canHaveRequestListeners(emitter, groups.downloadProgressById) &&
            emitter.listenerCount(getDownloadProgressByIdKey(requestId)) > 0) ||
          (canHaveRequestListeners(emitter, groups.downloadProgressByQuery) &&
            emitter.listenerCount(getDownloadProgressByQueryKey(queryKey)) > 0) ||
          (canHaveRequestListeners(emitter, groups.downloadProgress) &&
            emitter.listenerCount(getDownloadProgressKey()) > 0)
        );
      }
    }
  };

  const handleRequestProgress = (
    startTimestamp: number,
    progressTimestamp: number,
    progressEvent: ProgressEventType,
  ) => {
    // Progress is counted for the ones who listen
    if (!hasListeners("uploadProgress")) {
      return;
    }

    const progress = getProgressData(new Date(startTimestamp), new Date(progressTimestamp), progressEvent);

    if (!isSameProgress(previousRequestProgress, progress)) {
      previousRequestProgress = { total: progress.total, loaded: progress.loaded };
      requestManager.events.emitUploadProgress({ ...progress, requestId, request });
    }
  };

  const handleResponseProgress = (
    startTimestamp: number,
    progressTimestamp: number,
    progressEvent: ProgressEventType,
  ) => {
    if (!hasListeners("downloadProgress")) {
      return;
    }

    const progress = getProgressData(new Date(startTimestamp), new Date(progressTimestamp), progressEvent);

    if (!isSameProgress(previousResponseProgress, progress)) {
      previousResponseProgress = { total: progress.total, loaded: progress.loaded };
      requestManager.events.emitDownloadProgress({ ...progress, requestId, request });
    }
  };

  // Pre-request

  const onBeforeRequest = () => {
    logger.debug({
      title: `Request about to be sent`,
      type: "request",
      extra: {
        request,
        requestId,
      },
    });
    client.triggerPlugins("onRequestTrigger", { request });
  };

  // Request

  const onRequestStart = (progress?: ProgressDataType) => {
    logger.info({
      title: `Request start`,
      type: "request",
      extra: {
        request,
        requestId,
      },
    });
    client.triggerPlugins("onRequestStart", { request });

    if (progress?.total) {
      requestTotal = getTotal(requestTotal, progress);
    }

    const initialPayload = {
      total: requestTotal,
      loaded: progress?.loaded || 0,
    };
    requestStartTimestamp = Date.now();
    handleRequestProgress(requestStartTimestamp, requestStartTimestamp, initialPayload);
    requestManager.events.emitRequestStart({ requestId, request });
    return requestStartTimestamp;
  };

  const onRequestProgress = (progress: ProgressDataType) => {
    if (!requestStartTimestamp) {
      requestStartTimestamp = Date.now();
    }
    requestTotal = getTotal(requestTotal, progress);

    const progressTimestamp = Date.now();

    handleRequestProgress(requestStartTimestamp, progressTimestamp, {
      total: requestTotal,
      loaded: progress.loaded || 0,
    });
    return progressTimestamp;
  };

  const onRequestEnd = () => {
    if (!requestStartTimestamp) {
      requestStartTimestamp = Date.now();
    }

    const progressTimestamp = Date.now();
    handleRequestProgress(requestStartTimestamp, progressTimestamp, {
      total: requestTotal,
      loaded: requestTotal,
    });
    return progressTimestamp;
  };

  // Response

  const onResponseStart = (progress?: ProgressDataType) => {
    responseStartTimestamp = Date.now();

    responseTotal = getTotal(responseTotal, progress);

    const initialPayload = {
      total: responseTotal,
      loaded: progress?.loaded || 0,
    };

    handleResponseProgress(responseStartTimestamp, responseStartTimestamp, initialPayload);
    requestManager.events.emitResponseStart({ requestId, request });
    return responseStartTimestamp;
  };

  const onResponseProgress = (progress: ProgressDataType) => {
    if (!responseStartTimestamp) {
      responseStartTimestamp = Date.now();
    }

    const progressTimestamp = Date.now();
    responseTotal = getTotal(responseTotal, progress);

    // The total never drops below the loaded bytes - e.g. a compressed body is counted after decompression,
    // while its Content-Length tells the compressed size
    handleResponseProgress(responseStartTimestamp, progressTimestamp, {
      total: responseTotal,
      loaded: progress.loaded || 0,
    });
    return progressTimestamp;
  };

  const onResponseEnd = () => {
    if (!responseStartTimestamp) {
      responseStartTimestamp = Date.now();
    }

    const progressTimestamp = Date.now();
    handleResponseProgress(responseStartTimestamp, progressTimestamp, {
      total: responseTotal,
      loaded: responseTotal,
    });
    return progressTimestamp;
  };

  // Success

  const onSuccess = async ({
    data,
    error,
    status,
    extra,
  }: {
    data: any;
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
    error?: ExtractErrorType<T>;
  }): Promise<ResponseSuccessType<ExtractResponseType<T>, T>> => {
    let response: ResponseSuccessType<ExtractResponseType<T>, T> = {
      data,
      error: error ?? null,
      success: true,
      status,
      extra,
      requestTimestamp: startTime,
      responseTimestamp: Date.now(),
    };
    // The client turns a throwing interceptor into an error response and isolates throwing plugins,
    // so none of them can leave the request without any response
    let isIntercepted = false;
    if (request.client.unstable_onResponseCallbacks.length) {
      isIntercepted = true;
      response = (await request.client.unstable_modifyResponse(response, request)) as typeof data;
    }
    if (request.client.unstable_onSuccessCallbacks.length) {
      isIntercepted = true;
      response = (await request.client.unstable_modifySuccessResponse(response, request)) as typeof data;
    }
    if (!isIntercepted) {
      await adapterStepDone;
    }

    client.triggerPlugins("onRequestSuccess", { response, request });
    client.triggerPlugins("onRequestFinished", { response, request });

    resolve(response);

    logger.info({
      title: `Response success`,
      type: "response",
      extra: {
        request,
        requestId,
        response,
      },
    });
    return response;
  };

  // Errors

  // eslint-disable-next-line @typescript-eslint/no-use-before-define
  const onError = getAdapterOnError({
    request,
    requestId,
    startTime,
    logger,
    resolve,
  });

  const onAbortError = ({
    status,
    extra,
  }: {
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
  }) => {
    logger.error({
      title: `Abort error`,
      type: "request",
      extra: {
        request,
        requestId,
      },
    });
    const reason = requestManager.getAbortReason(scopedAbortKey, requestId);
    const error = internalErrorMapping(getErrorMessage("abort", reason));
    return onError({ error, status, extra });
  };

  const onTimeoutError = ({
    status,
    extra,
  }: {
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
  }) => {
    logger.error({
      title: `Timeout error`,
      type: "request",
      extra: {
        request,
        requestId,
      },
    });
    const error = internalErrorMapping(getErrorMessage("timeout"));
    return onError({ error, status, extra });
  };

  const onUnexpectedError = ({
    status,
    extra,
  }: {
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
  }) => {
    logger.error({
      title: `Unexpected error`,
      type: "request",
      extra: {
        request,
        requestId,
      },
    });
    const error = internalErrorMapping(getErrorMessage());
    return onError({ error, status, extra });
  };

  // Abort

  const getAbortController = () => {
    return requestManager.getAbortController(scopedAbortKey, requestId);
  };

  const createAbortListener = ({
    status,
    extra,
    onAbort = () => {},
  }: {
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
    onAbort?: () => void;
  }) => {
    const controller = getAbortController();
    if (!controller) {
      throw new RequestProcessingError("Controller is not found");
    }

    const abort = () => {
      onAbortError({ status, extra });
      onAbort();
      const reason = requestManager.getAbortReason(scopedAbortKey, requestId);
      requestManager.events.emitAbort(reason === undefined ? { requestId, request } : { requestId, request, reason });
    };

    // Instant abort when we stack many requests triggered at once, and we receive aborted controller
    if (controller.signal.aborted) {
      abort();
    }

    // Abort during the request
    controller.signal.addEventListener("abort", abort);

    return () => controller.signal.removeEventListener("abort", abort);
  };

  logger.debug({
    title: `Mounted adapter bindings`,
    type: "request",
    extra: {
      request,
      requestId,
      payload,
      adapterOptions,
    },
  });

  const queryParams = baseRequest.client.adapter.unstable_queryParamsMapper(request.queryParams);
  const endpoint = baseRequest.client.adapter.unstable_endpointMapper(request.endpoint);
  const headers = baseRequest.client.adapter.unstable_headerMapper(request);
  const { url } = baseRequest.client;

  return {
    request,
    requestId,
    url,
    endpoint,
    queryParams,
    payload,
    headers,
    adapter: baseRequest.client.adapter,
    adapterOptions,
    getAbortController,
    getRequestStartTimestamp,
    getResponseStartTimestamp,
    createAbortListener,
    hasListeners,
    onBeforeRequest,
    onRequestStart,
    onRequestProgress,
    onRequestEnd,
    onResponseStart,
    onResponseProgress,
    onResponseEnd,
    onSuccess,
    onAbortError,
    onTimeoutError,
    onUnexpectedError,
    onError,
  };
};

export function getAdapterOnError<T extends AdapterInstance>({
  request,
  requestId,
  startTime,
  resolve,
  logger,
}: {
  request: RequestInstance;
  requestId: string;
  startTime: number;
  logger: LoggerMethods;
  resolve: (value: ResponseSuccessType<any, T> | ResponseErrorType<any, T>) => void;
}) {
  const { client } = request;

  return async ({
    error,
    status,
    extra,
  }: {
    error: any;
    status: ExtractAdapterStatusType<T>;
    extra: ExtractAdapterExtraType<T>;
  }): Promise<ResponseErrorType<any, T>> => {
    let response: ResponseErrorType<any, T> = {
      data: null,
      status,
      error,
      success: false,
      extra,
      requestTimestamp: startTime,
      responseTimestamp: Date.now(),
    };

    // The client turns a throwing interceptor into an error response and isolates throwing plugins,
    // so none of them can leave the request without any response
    let isIntercepted = false;
    if (client.unstable_onResponseCallbacks.length) {
      isIntercepted = true;
      response = (await client.unstable_modifyResponse(response, request)) as typeof response;
    }
    if (client.unstable_onErrorCallbacks.length) {
      isIntercepted = true;
      response = (await client.unstable_modifyErrorResponse(response, request)) as typeof response;
    }
    if (!isIntercepted) {
      await adapterStepDone;
    }

    client.triggerPlugins("onRequestError", { response, request });
    client.triggerPlugins("onRequestFinished", { response, request });

    resolve(response);

    logger.error({
      title: `Request error`,
      type: "request",
      extra: {
        request,
        requestId,
        response,
      },
    });

    return response;
  };
}
