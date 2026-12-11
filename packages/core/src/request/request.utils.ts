/* eslint-disable max-lines */
import { AbortError, getErrorMessage } from "adapter";
import type { AdapterInstance, ProgressType, RequestResponseType, ResponseType } from "adapter";
import { SAFE_HTTP_METHODS } from "constants/http.constants";
import type { Dispatcher } from "dispatcher";
import type { RequestRemovedEventType, RequestResponseEventType } from "managers";
import { getRequestEventGroup, requestEventGroups } from "managers";
import type { OptimisticPendingType } from "optimistic";
import { applyOptimistic, getOptimisticResult, optimistic, settleOptimistic } from "optimistic";
import type { ExtractAdapterType, ExtractErrorType } from "types";
import { runUserCode } from "utils";

import type {
  OptimisticCallbackResult,
  OptimisticSendOptionType,
  ProgressEventType,
  RequestInstance,
  RequestJSON,
  RequestSendActionsType,
  RequestSendOptionsType,
  RetryTimeFunctionType,
} from "./request.types";

type MappedResponse =
  | ResponseType<any, any, AdapterInstance>
  | Promise<ResponseType<any, any, AdapterInstance>>
  | undefined;

/**
 * Turns query params given as a callback into data with the adapter's resolver, so a request never stores a function.
 * Without a resolver the value is kept as given.
 */
export const resolveQueryParams = <T>(
  client: { adapter: Pick<AdapterInstance, "unstable_queryParamsResolver"> },
  queryParams: T,
): T => {
  const resolver = client.adapter.unstable_queryParamsResolver;
  if (typeof queryParams === "function" && resolver) {
    return resolver(queryParams as (...args: any[]) => unknown) as T;
  }
  return queryParams;
};

export const scopeKey = (key: string, scope: string | null): string => {
  return scope ? `${scope}__${key}` : key;
};

export const stringifyKey = (value: unknown): string => {
  try {
    if (typeof value === "string") {
      return value;
    }
    if (value === undefined || value === null) {
      return "";
    }
    const data = JSON.stringify(value);
    if (typeof data !== "string") {
      throw new TypeError();
    }
    return data;
  } catch {
    return "";
  }
};

export const getProgressValue = ({ loaded, total }: ProgressEventType): number => {
  if (!loaded || !total) {
    return 0;
  }
  return Number(((loaded * 100) / total).toFixed(0));
};

export const getRequestEta = (
  startDate: Date,
  progressDate: Date,
  { total, loaded }: ProgressEventType,
): { sizeLeft: number; timeLeft: number | null } => {
  const timeElapsed = +progressDate - +startDate || 1;
  const uploadSpeed = loaded / timeElapsed;
  const totalValue = Math.max(total, loaded);
  const sizeLeft = totalValue - loaded;
  const estimatedTimeValue = uploadSpeed ? sizeLeft / uploadSpeed : null;
  const timeLeft = totalValue === loaded ? 0 : estimatedTimeValue;

  return { timeLeft, sizeLeft };
};

export const getProgressData = (
  requestStartTime: Date,
  progressDate: Date,
  progressEvent: ProgressEventType,
): ProgressType => {
  const { total, loaded } = progressEvent;
  if (Number.isNaN(total) || Number.isNaN(loaded)) {
    return {
      progress: 0,
      timeLeft: 0,
      sizeLeft: 0,
      total: 0,
      loaded: 0,
      startTimestamp: +requestStartTime,
    };
  }

  const { timeLeft, sizeLeft } = getRequestEta(requestStartTime, progressDate, progressEvent);

  return {
    progress: getProgressValue(progressEvent),
    timeLeft,
    sizeLeft,
    total,
    loaded,
    startTimestamp: +requestStartTime,
  };
};

// Keys
export const getSimpleKey = (request: RequestInstance | RequestJSON<RequestInstance>): string => {
  return `${request.method}_${request.requestOptions.endpoint}_${request.cancelable}`;
};

/**
 * Cache instance for individual request that collects individual requests responses from
 * the same endpoint (they may differ base on the custom key, endpoint params etc)
 * @param request
 * @param useInitialValues
 * @returns
 */
export const getRequestKey = (
  request: RequestInstance | RequestJSON<RequestInstance>,
  useInitialValues?: boolean,
): string => {
  /**
   * Below stringified values allow to match the response by method, endpoint and query params.
   * That's because we have shared endpoint, but data with queryParams '?user=1' will not match regular request without queries.
   * We want both results to be cached in separate places to not override each other.
   *
   * Values to be stringified:
   *
   * endpoint: string;
   * queryParams: string;
   * params: string;
   */
  if (!useInitialValues) {
    return getRequestKeyOfValues(request.method, request.endpoint, request.queryParams);
  }

  return `${stringifyKey(request.method)}_${request.requestOptions.endpoint}_`;
};

/**
 * The key `getRequestKey` gives a request with these values, for a call which has to know the key of a request
 * before the request is built.
 * @internal
 */
export const getRequestKeyOfValues = (method: unknown, endpoint: unknown, queryParams: unknown): string => {
  return `${stringifyKey(method)}_${stringifyKey(endpoint)}_${stringifyKey(queryParams)}`;
};

export const getRequestDispatcher = <Request extends RequestInstance>(
  request: Request,
  dispatcherType: "auto" | "fetch" | "submit" = "auto",
): [Dispatcher<ExtractAdapterType<Request>>, isFetchDispatcher: boolean] => {
  const { fetchDispatcher, submitDispatcher } = request.client;
  const isSafeRead = SAFE_HTTP_METHODS.includes(request.method as string);
  const isFetchDispatcher = (dispatcherType === "auto" && isSafeRead) || dispatcherType === "fetch";
  const dispatcher = isFetchDispatcher ? fetchDispatcher : submitDispatcher;

  return [dispatcher, isFetchDispatcher];
};

/**
 * Runs the response mapper of the request. Mapper is user code running in the middle of the response handling,
 * so its failure is logged and ends up as a failed response carrying the thrown value as the `error`.
 * Failures are always delivered through a promise, so sync and async mappers fail the same way.
 * @internal
 * @param request request with the optional response mapper
 * @param response response to be mapped
 * @returns mapped response, promise of it for async and failed mappers, `undefined` when there is no mapper
 */
export const runResponseMapper = <Request extends RequestInstance>(
  request: Request,
  response: ResponseType<any, any, AdapterInstance>,
): MappedResponse => {
  // Every hook of a request asks for every response and cache change - nothing is created for a request without one
  if (!request.unstable_responseMapper) {
    return undefined;
  }

  const getFailedResponse = (error: unknown) => {
    request.client.logger.error({
      title: "Response mapper failed",
      type: "system",
      extra: { error, request, response },
    });

    return { ...response, data: null, error, success: false } as ResponseType<any, any, AdapterInstance>;
  };

  try {
    const mapping = request.unstable_responseMapper?.(response as ResponseType<any, any, ExtractAdapterType<Request>>);

    return mapping instanceof Promise ? mapping.catch(getFailedResponse) : mapping;
  } catch (error) {
    return Promise.resolve(getFailedResponse(error));
  }
};

export const mapResponseForSend = async <Request extends RequestInstance>(
  request: Request,
  response: ResponseType<any, any, AdapterInstance>,
  /** Reject with the error of a failed response, as the `throwOnError` option asks */
  shouldThrow?: boolean,
): Promise<RequestResponseType<Request>> => {
  const mapping = runResponseMapper(request, response);
  const mapped = (mapping instanceof Promise ? await mapping : mapping || response) as RequestResponseType<Request>;

  if (shouldThrow && !mapped.success) {
    throw mapped.error;
  }
  return mapped;
};

/**
 * Promise of one call. With `shouldThrow` - the `throwOnError` option of `send()` - a failed response rejects it with
 * its error. It is decided where the promise is settled, with no promise added for it, so a call with the option hears
 * its outcome in the same turn as a call without it.
 */
const createCallPromise = <Request extends RequestInstance>(
  shouldThrow: boolean | undefined,
  start: (resolve: (response: RequestResponseType<Request>) => void) => void,
) => {
  return new Promise<RequestResponseType<Request>>((resolve, reject) => {
    start(shouldThrow ? (response) => (response.success ? resolve(response) : reject(response.error)) : resolve);
  });
};

/**
 * Passes the lifecycle events of one request id to the callbacks given to `send()` / `exec()` and to the request
 * `$hooks`. Only the events which have a callback or a hook are listened for, so it has to be called after
 * `onBeforeSent` - the last place to add hooks to the request which is being sent. Returns the function that removes
 * the listeners.
 */
export const subscribeRequestCallbacks = <Request extends RequestInstance>({
  request,
  requestId,
  options,
  mutationContext,
}: {
  request: Request;
  requestId: string;
  options: RequestSendActionsType<Request> | undefined;
  mutationContext?: OptimisticCallbackResult<any>;
}) => {
  const { events } = request.client.requestManager;
  const { $hooks } = request;
  const unmounts: VoidFunction[] = [];

  if (options?.onRequestStart || $hooks.__has("onRequestStart")) {
    unmounts.push(
      events.onRequestStartById<Request>(requestId, (data) => {
        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onRequestStart?.(enriched));
        runUserCode(() => $hooks.__emit("onRequestStart", enriched));
      }),
    );
  }
  if (options?.onResponseStart || $hooks.__has("onResponseStart")) {
    unmounts.push(
      events.onResponseStartById<Request>(requestId, (data) => {
        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onResponseStart?.(enriched));
        runUserCode(() => $hooks.__emit("onResponseStart", enriched));
      }),
    );
  }
  if (options?.onUploadProgress || $hooks.__has("onUploadProgress")) {
    unmounts.push(
      events.onUploadProgressById<Request>(requestId, (data) => {
        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onUploadProgress?.(enriched));
        runUserCode(() => $hooks.__emit("onUploadProgress", enriched));
      }),
    );
  }
  if (options?.onDownloadProgress || $hooks.__has("onDownloadProgress")) {
    unmounts.push(
      events.onDownloadProgressById<Request>(requestId, (data) => {
        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onDownloadProgress?.(enriched));
        runUserCode(() => $hooks.__emit("onDownloadProgress", enriched));
      }),
    );
  }
  // Failed attempts which are retried do not reach `onResponse` - this is how they are announced
  if (options?.onRetry || $hooks.__has("onRetry")) {
    unmounts.push(
      events.onRetryById<Request>(requestId, (data) => {
        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onRetry?.(enriched));
        runUserCode(() => $hooks.__emit("onRetry", enriched));
      }),
    );
  }

  return () => unmounts.forEach((unmount) => unmount());
};

/**
 * The reason the caller gave to its signal. `abort()` without a reason sets a DOMException named "AbortError" - that
 * one says nothing the `AbortError` of the response does not, so it counts as no reason.
 */
export const getSignalReason = (signal: AbortSignal | undefined): unknown => {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError" && !(reason instanceof AbortError)) {
    return undefined;
  }
  return reason;
};

/**
 * Calls `onAbort` once when the signal of the caller aborts - right away when it is aborted already. The signal only
 * triggers the abort controller HyperFetch keeps for the request, so it ends like `request.abort()` does. Returns the
 * function that stops listening.
 */
export const linkAbortSignal = (signal: AbortSignal | undefined, onAbort: () => void) => {
  if (!signal) {
    return () => {};
  }
  if (signal.aborted) {
    onAbort();
    return () => {};
  }
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
};

/**
 * Response of a call that was aborted before the adapter could answer it - the same as the adapter gives an abort.
 * The `reason` of the abort is the `cause` of the `AbortError`.
 */
export const getAbortedResponse = <Request extends RequestInstance>(
  request: Request,
  reason?: unknown,
): RequestResponseType<Request> => {
  const { adapter } = request.client;
  return {
    data: null,
    error: adapter.unstable_internalErrorMapping(getErrorMessage("abort", reason)) as ExtractErrorType<Request>,
    status: adapter.systemErrorStatus,
    success: false,
    extra: adapter.systemErrorExtra,
    requestTimestamp: Date.now(),
    responseTimestamp: Date.now(),
  };
};

/** Response of a call whose request was taken out of the queue before it was answered */
const getDeletedResponse = <Request extends RequestInstance>(request: Request): RequestResponseType<Request> => {
  return {
    data: null,
    status: null,
    success: false,
    // Mapped like the other errors HyperFetch creates (abort, timeout), so it has the shape of the adapter's errors
    error: request.client.adapter.unstable_internalErrorMapping(
      getErrorMessage("deleted"),
    ) as unknown as ExtractErrorType<Request>,
    extra: request.client.adapter.defaultExtra,
    requestTimestamp: Date.now(),
    responseTimestamp: Date.now(),
  };
};

/** The request a call of `send()` waits for: the dispatcher which holds it, its queue and its id */
type QueuedRequestType = { dispatcher: Dispatcher<any>; queryKey: string; requestId: string };

/** Failed attempts stay in the dispatcher queue when they are going to be sent again */
const isRequestResent = (
  { dispatcher, queryKey, requestId }: QueuedRequestType,
  request: RequestInstance,
  { response, details }: RequestResponseEventType<any>,
): boolean => {
  if (response.success || details.isCanceled) {
    return false;
  }
  // One that was taken out of the queue while it was running (cleared queue) has just given its last response
  if (!dispatcher.getRequest(queryKey, requestId)) {
    return false;
  }
  return details.willRetry || (request.offline && details.isOffline);
};

const hasSendCallbacks = <Request extends RequestInstance>(
  options: RequestSendActionsType<Request> | undefined,
): boolean => {
  return (
    !!options &&
    !!(
      options.onBeforeSent ||
      options.onRequestStart ||
      options.onResponseStart ||
      options.onUploadProgress ||
      options.onDownloadProgress ||
      options.onRetry ||
      options.onResponse ||
      options.onRemove
    )
  );
};

/**
 * A call of `send()` which only waits for the outcome of its request: it has no callbacks, hooks, signal or
 * optimistic update to run on the way.
 */
type WaitingCallType = {
  request: RequestInstance;
  resolve: (response: RequestResponseType<any>) => void;
  /** The calls it waits with */
  waiting: WaitingCallsType;
  /** The dispatcher is done with the request - removal from the queue that follows is not a separate outcome */
  isResolved: boolean;
  isDelivered: boolean;
  /** A request was built for the call, so somebody could add hooks to it. Without one `request` is the one called */
  hasOwnRequest: boolean;
};

/**
 * Calls waiting for one request which were made one right after another. They listen for its response and for its
 * removal from the queue once, in place of a pair of listeners for each call.
 */
type WaitingCallsType = QueuedRequestType & {
  calls: WaitingCallType[];
  /** Number of the calls which did not get their outcome yet */
  pending: number;
  /** Listeners of the responses by id the client had right after the last call joined */
  listeners: number;
  unmount: VoidFunction;
};

/** The calls the last waiting call was added to: the only ones the next call can join */
let latestWaiting: WaitingCallsType | undefined;

/** Gives a waiting call its outcome. The listeners are removed with the last call. */
const settleWaitingCall = (call: WaitingCallType, response: RequestResponseType<any>) => {
  const { waiting } = call;
  call.resolve(response);
  waiting.pending -= 1;

  if (waiting.pending === 0) {
    waiting.unmount();
    if (latestWaiting === waiting) {
      latestWaiting = undefined;
    }
  }
};

/** Hooks can be added to the request of a call while it is sent - they hear about its outcome like any other */
const emitWaitingHook = (
  { request, hasOwnRequest }: WaitingCallType,
  name: "onResponse" | "onRemove",
  data: RequestResponseEventType<any> | RequestRemovedEventType<any>,
) => {
  if (hasOwnRequest && request.$hooks.__has(name)) {
    const enriched = { ...data, mutationContext: undefined };
    runUserCode(() => request.$hooks.__emit(name, enriched));
  }
};

const deliverWaitingResponse = (
  call: WaitingCallType,
  values: RequestResponseEventType<any>,
  response: ResponseType<any, any, AdapterInstance>,
) => {
  call.isDelivered = true;
  emitWaitingHook(call, "onResponse", values);
  settleWaitingCall(call, response);
};

/** Passes a response of the request to the calls waiting for it, each through its own response mapper */
const onWaitingResponse = (waiting: WaitingCallsType, values: RequestResponseEventType<any>) => {
  const { calls } = waiting;
  // A call can't join while its request is being answered, and one that would has to wait for the next response
  const count = calls.length;

  for (let index = 0; index < count; index += 1) {
    const call = calls[index];
    if (!call.isDelivered) {
      const { request } = call;
      // Retries and offline postponing end with another response the call keeps waiting for
      const isResent = isRequestResent(waiting, request, values);
      call.isResolved = !isResent;

      const mapping = request.unstable_responseMapper ? runResponseMapper(request, values.response) : undefined;

      if (mapping instanceof Promise) {
        mapping.then((data) => {
          if (!call.isDelivered && (data.success || !isResent)) {
            deliverWaitingResponse(call, values, data);
          }
        });
      } else {
        const data = mapping || values.response;
        if (data.success || !isResent) {
          deliverWaitingResponse(call, values, data);
        }
      }
    }
  }
};

/** The request left the queue: the calls which did not get its last response end with the response of a deleted one */
const onWaitingRemove = (waiting: WaitingCallsType, data: RequestRemovedEventType<any>) => {
  const { calls } = waiting;
  const count = calls.length;

  for (let index = 0; index < count; index += 1) {
    const call = calls[index];
    if (!call.isResolved && !call.isDelivered) {
      call.isResolved = true;
      call.isDelivered = true;
      const removedResponse = getDeletedResponse(call.request);
      emitWaitingHook(call, "onRemove", data);
      settleWaitingCall(call, removedResponse);
    }
  }
};

/**
 * Sends a request for a call which only waits for its outcome. Such calls do not need listeners of their own: the
 * ones made one right after another for the same request in flight - a request and the calls deduplicated into it -
 * share one listener of the response and one of the removal, so a thousand of them cost two listeners.
 *
 * A call joins the calls before it only when it keeps the order the listeners would be called in: nothing else
 * started or stopped listening for a response since the last call joined, and the request is still in flight.
 * Otherwise it listens on its own, as the first of the next calls.
 */
const waitForRequest = <Request extends RequestInstance>(
  request: Request,
  dispatcher: Dispatcher<any>,
  shouldThrow: boolean | undefined,
): Promise<RequestResponseType<Request>> => {
  return createCallPromise<Request>(shouldThrow, (resolve) => {
    const queryKey = scopeKey(request.queryKey, request.scope);
    addWaitingCall(request, dispatcher, queryKey, dispatcher.add(request), resolve, true);
  });
};

/** Adds a call to the ones waiting for the request with this id, or starts listening for the request with it */
// eslint-disable-next-line max-params -- runs for every send(), so no object is built only to pass its arguments
const addWaitingCall = (
  request: RequestInstance,
  dispatcher: Dispatcher<any>,
  queryKey: string,
  requestId: string,
  resolve: (response: RequestResponseType<any>) => void,
  hasOwnRequest: boolean,
) => {
  const { emitter, events } = request.client.requestManager;
  const joined = latestWaiting;

  if (
    joined &&
    joined.requestId === requestId &&
    joined.dispatcher === dispatcher &&
    // Without the count of the listeners there is no telling that the order is kept
    emitter.getGroup === getRequestEventGroup &&
    joined.listeners === emitter.groupListenerCount(requestEventGroups.responseById) &&
    dispatcher.hasRunningRequest(queryKey, requestId)
  ) {
    joined.calls.push({ request, resolve, waiting: joined, isResolved: false, isDelivered: false, hasOwnRequest });
    joined.pending += 1;
    return;
  }

  const waiting: WaitingCallsType = {
    dispatcher,
    queryKey,
    requestId,
    calls: [],
    pending: 1,
    listeners: 0,
    unmount: () => {},
  };
  waiting.calls.push({ request, resolve, waiting, isResolved: false, isDelivered: false, hasOwnRequest });
  const unmountResponse = events.onResponseById(requestId, (values) => onWaitingResponse(waiting, values));
  const unmountRemove = events.onRemoveById(requestId, (data) => onWaitingRemove(waiting, data));
  waiting.unmount = () => {
    unmountResponse();
    unmountRemove();
  };
  waiting.listeners = emitter.groupListenerCount(requestEventGroups.responseById);
  latestWaiting = waiting;
};

/**
 * Lets a call of `send()` wait for the request in flight it would be deduplicated into, without the request of the
 * call being built: `request` is the one `send()` was called on and `queryKey` the scoped key of the one it would
 * build. Returns `undefined` when there is nothing to join, or when somebody is told about the joining call - it is
 * then sent the usual way. The request must have no response mapper, hooks or optimistic update.
 * @internal
 */
export const joinRequestInFlight = <Request extends RequestInstance>(
  request: Request,
  dispatcher: Dispatcher<any>,
  queryKey: string,
): Promise<RequestResponseType<Request>> | undefined => {
  const requestId = dispatcher.unstable_getJoinedRequestId(queryKey, request);

  if (requestId === undefined) {
    return undefined;
  }
  // The same single promise `sendRequest` gives a call which only waits, so both settle in the order of the calls
  return createCallPromise<Request>(request.throwOnError, (resolve) => {
    addWaitingCall(request, dispatcher, queryKey, requestId, resolve, false);
  });
};

/** Response of a call whose optimistic callback threw or rejected. Nothing was sent for it */
const getOptimisticFailure = <Request extends RequestInstance>(request: Request, error: unknown) => {
  return {
    data: null,
    error: new Error(
      `Optimistic callback failed: ${error instanceof Error ? error.message : error}`,
    ) as unknown as ExtractErrorType<Request>,
    status: null,
    success: false,
    extra: request.client.adapter.defaultExtra,
    requestTimestamp: Date.now(),
    responseTimestamp: Date.now(),
  } as RequestResponseType<Request>;
};

/** Promise of a call which failed before anything was sent for it */
const getFailedCall = <Request extends RequestInstance>(
  response: RequestResponseType<Request>,
  shouldThrow: boolean,
): Promise<RequestResponseType<Request>> => {
  return shouldThrow ? Promise.reject(response.error) : Promise.resolve(response);
};

/**
 * Sends the request and resolves with its response, also with a failed one: `throwOnError` belongs to `send()`.
 *
 * It is not an `async` function on purpose: the promise it returns is the one the response settles, so the caller
 * continues in the turn the response is delivered - with callbacks and without them, which keeps calls made together
 * settling in the order they were made. Only an async optimistic callback is waited for. What throws on the way ends
 * as a rejection, as it would in an `async` function.
 */
export const sendRequest = <Request extends RequestInstance>(
  request: Request,
  options?: RequestSendOptionsType<Request>,
): Promise<RequestResponseType<Request>> => sendRequestCall(request, options, false);

/**
 * `sendRequest` for `send()`: with `shouldThrow` the promise rejects with the error of a failed response
 * @internal
 */
export const sendRequestCall = <Request extends RequestInstance>(
  request: Request,
  options: RequestSendOptionsType<Request> | undefined,
  shouldThrow: boolean,
): Promise<RequestResponseType<Request>> => {
  try {
    // Nothing is queued, sent or optimistically changed for a call that was aborted before it started
    if (options?.signal?.aborted) {
      return getFailedCall(getAbortedResponse(request, getSignalReason(options.signal)), shouldThrow);
    }

    // The per-call option replaces the optimistic callback of the request
    const optimisticSource = (options?.optimistic ?? request.optimistic) as
      | OptimisticSendOptionType<RequestInstance>
      | undefined;

    if (!optimisticSource) {
      return startRequest(request, options, shouldThrow);
    }

    let result: ReturnType<Extract<typeof optimisticSource, (...args: any[]) => any>>;
    try {
      result = Array.isArray(optimisticSource)
        ? optimisticSource
        : optimisticSource({
            request,
            client: request.client,
            payload: request.payload,
            params: request.params,
            queryParams: request.queryParams,
            optimistic,
          });
    } catch (error) {
      return getFailedCall(getOptimisticFailure(request, error), shouldThrow);
    }

    // Synchronous callbacks change the cache within the send() call, async ones once they resolve
    if (result instanceof Promise) {
      return result.then(
        (value) => startRequest(request, options, shouldThrow, getOptimisticResult(value)),
        (error) => getFailedCall(getOptimisticFailure(request, error), shouldThrow),
      );
    }
    return startRequest(request, options, shouldThrow, getOptimisticResult(result));
  } catch (error) {
    return Promise.reject(error);
  }
};

/** Queues the request and listens for its outcome, with the optimistic changes of the call already decided */
// eslint-disable-next-line max-params -- runs for every send(), so no object is built only to pass its arguments
const startRequest = <Request extends RequestInstance>(
  request: Request,
  options: RequestSendOptionsType<Request> | undefined,
  shouldThrow: boolean,
  mutationContext?: OptimisticCallbackResult<any>,
): Promise<RequestResponseType<Request>> => {
  const { client } = request;
  const { requestManager } = client;
  const [dispatcher] = getRequestDispatcher(request, options?.dispatcherType);
  const signal = options?.signal;
  const pendingOptimistic = mutationContext && applyOptimistic(client, mutationContext);

  // A call with nothing of its own to run shares the listeners of the calls waiting for the same request
  if (!mutationContext && !signal && !hasSendCallbacks(options) && !request.$hooks.__hasAny()) {
    return waitForRequest(request, dispatcher, shouldThrow);
  }

  return createCallPromise<Request>(shouldThrow, (resolve) => {
    // The dispatcher is done with the request - removal from the queue that follows is not a separate outcome
    let isResolved = false;
    let isDelivered = false;
    let isSettled = false;
    const queryKey = scopeKey(request.queryKey, request.scope);
    // A deduplicated call gets the id of the request it joined, which was in the queue before
    const queuedIds = signal ? new Set(dispatcher.getQueue(queryKey).requests.map((item) => item.requestId)) : null;
    const requestId = dispatcher.add(request);
    const isJoined = !!queuedIds?.has(requestId);
    // Set when the signal of the caller took the request out of the queue before it was sent
    let isRemovedBySignal = false;
    let unlinkSignal = () => {};
    const { $hooks } = request;

    const queued: QueuedRequestType = { dispatcher, queryKey, requestId };
    const getWillBeResent = (values: RequestResponseEventType<Request>) => isRequestResent(queued, request, values);

    // Settlement and delivery read the same event - the mapper has to run only once per response
    let mappedEvent: RequestResponseEventType<Request> | undefined;
    let mappedResponse: MappedResponse;
    const getMapping = (values: RequestResponseEventType<Request>) => {
      if (mappedEvent !== values) {
        mappedEvent = values;
        mappedResponse = runResponseMapper(request, values.response);
      }
      return mappedResponse;
    };

    // Attached ahead of `onBeforeSent`, so listeners added there already observe the settled cache
    const unmountSettlement = pendingOptimistic
      ? requestManager.events.onResponseById<Request>(requestId, (values) => {
          const pending = pendingOptimistic as OptimisticPendingType;
          const willBeResent = getWillBeResent(values);

          const settle = (response: ResponseType<any, any, AdapterInstance>) => {
            if (isSettled || (!response.success && willBeResent)) {
              return;
            }
            isSettled = true;

            if (values.details.isCanceled) {
              settleOptimistic(pending, { type: "rollback", reason: "abort", response, request });
            } else if (response.success) {
              settleOptimistic(pending, { type: "success", response, request });
            } else {
              settleOptimistic(pending, { type: "rollback", reason: "error", response, request });
            }
          };

          const mapping = getMapping(values);
          if (mapping instanceof Promise) {
            mapping.then(settle);
          } else {
            settle(mapping || values.response);
          }
        })
      : undefined;

    const beforeSentData = { requestId, request, mutationContext };
    runUserCode(() => options?.onBeforeSent?.(beforeSentData));
    runUserCode(() => $hooks.__emit("onBeforeSent", beforeSentData));

    const unmountCallbacks = subscribeRequestCallbacks({ request, requestId, options, mutationContext });

    // When resolved
    const unmountResponse = requestManager.events.onResponseById<Request>(requestId, (values) => {
      const { response } = values;
      const willBeResent = getWillBeResent(values);
      isResolved = !willBeResent;
      const enrichedValues = { ...values, mutationContext };

      const mapping = getMapping(values);

      const handleResponse = (success: boolean, data: ResponseType<any, any, ExtractAdapterType<Request>>) => {
        // Retries and offline postponing end with another response we need to listen for
        if (isDelivered || (!success && willBeResent)) {
          return;
        }
        isDelivered = true;

        runUserCode(() => options?.onResponse?.(enrichedValues));
        runUserCode(() => $hooks.__emit("onResponse", enrichedValues));
        resolve(data);

        // Unmount Listeners
        // eslint-disable-next-line @typescript-eslint/no-use-before-define, @typescript-eslint/no-use-before-define
        umountAll();
      };

      // Create async await ONLY when we make a promise mapper
      if (mapping instanceof Promise) {
        (async () => {
          const responseData = await mapping;

          const { success } = responseData;
          handleResponse(success, responseData as ResponseType<any, any, ExtractAdapterType<Request>>);
        })();
      }
      // For sync mapping operations we should not use async actions
      else {
        const data = mapping || response;
        const { success } = data;
        handleResponse(success, data);
      }
    });

    // When removed from queue storage we need to clean event listeners and return proper error
    const unmountRemoveQueueElement = requestManager.events.onRemoveById<Request>(requestId, (data) => {
      if (!isResolved) {
        isResolved = true;
        isDelivered = true;

        // Taken out of the queue by the signal of the caller, it ends the same way an aborted request does
        const removedResponse = isRemovedBySignal
          ? getAbortedResponse(request, getSignalReason(signal))
          : getDeletedResponse(request);

        if (pendingOptimistic && !isSettled) {
          isSettled = true;
          settleOptimistic(
            pendingOptimistic,
            isRemovedBySignal
              ? { type: "rollback", reason: "abort", response: removedResponse, request }
              : { type: "rollback", reason: "removed", request },
          );
        }

        const enriched = { ...data, mutationContext };
        runUserCode(() => options?.onRemove?.(enriched));
        runUserCode(() => $hooks.__emit("onRemove", enriched));
        resolve(removedResponse);

        // Unmount Listeners
        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        umountAll();
      }
    });

    // Linked last - an abort can remove the request synchronously and the listeners above have to observe it.
    // The delivery unlinks the signal right away, so it can't abort a call that already has its response.
    unlinkSignal = linkAbortSignal(signal, () => {
      // The joined request belongs to the other callers as well - only this call stops waiting for it
      if (isJoined) {
        isResolved = true;
        isDelivered = true;
        const aborted = getAbortedResponse(request, getSignalReason(signal));
        if (pendingOptimistic && !isSettled) {
          isSettled = true;
          settleOptimistic(pendingOptimistic, { type: "rollback", reason: "abort", response: aborted, request });
        }
        resolve(aborted);
        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        umountAll();
        return;
      }
      const abortKey = scopeKey(request.abortKey, request.scope);
      // A running request is aborted like `request.abort()` does, only this one by its id
      if (dispatcher.hasRunningRequest(queryKey, requestId)) {
        requestManager.useAbortController(abortKey, requestId, getSignalReason(signal));
        return;
      }
      // A queued one, or one waiting for its retry or for the connection, is not sent at all
      isRemovedBySignal = true;
      dispatcher.delete(queryKey, requestId, abortKey);
    });

    function umountAll() {
      unmountSettlement?.();
      unmountCallbacks();
      unmountResponse();
      unmountRemoveQueueElement();
      unlinkSignal();
    }
  });
};

/** Above this exponent `min * 2 ** attempt` is past any sane maximum, and a larger one only risks Infinity */
const MAX_BACKOFF_EXPONENT = 30;

/**
 * Retry time that grows exponentially with every attempt: `min * 2 ** attempt`, never above `max`. With `jitter` (the
 * default) the delay is a random value from `min` up to that window, so the clients that failed together do not all
 * retry at the same moment.
 *
 * @example
 * client.createRequest()({ endpoint: "/users", retry: 5, retryTime: exponentialBackoff({ min: 500, max: 10_000 }) });
 */
export const exponentialBackoff = ({
  min = 500,
  max = 30_000,
  jitter = true,
  random = Math.random,
}: {
  /** Delay of the first retry in milliseconds. @default 500 */
  min?: number;
  /** Longest delay in milliseconds. @default 30000 */
  max?: number;
  /** Spread the delays randomly between `min` and the exponential window. @default true */
  jitter?: boolean;
  /** Source of the randomness, for deterministic tests. @default Math.random */
  random?: () => number;
} = {}): RetryTimeFunctionType => {
  return ({ attempt }) => {
    const floor = Math.max(0, min);
    const exponent = Math.min(Math.max(0, attempt), MAX_BACKOFF_EXPONENT);
    const exponential = floor * 2 ** exponent;

    if (!jitter) {
      return Math.min(max, exponential);
    }
    const window = Math.max(0, Math.min(max - floor, exponential));
    return Math.round(floor + random() * window);
  };
};
