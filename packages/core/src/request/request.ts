import type { RequestResponseType, ResponseErrorType, ResponseSuccessType, ResponseType } from "adapter";
import type { ClientInstance } from "client";
import { Time } from "constants/time.constants";
import type { MockerConfigType, MockResponseType } from "mocker";
import type {
  ExtractAdapterType,
  ExtractClientAdapterType,
  ExtractClientGlobalError,
  ExtractEndpointType,
  ExtractParamsType,
  ExtractPayloadType,
  ExtractQueryParamsType,
  EmptyTypes,
  ExtractAdapterMethodType,
  ExtractAdapterOptionsType,
  HydrateDataType,
  SyncOrAsync,
} from "types";
import { runUserCode } from "utils";

import type { RequestHooks } from "./request.hooks";
import { createRequestHooks } from "./request.hooks";
/* eslint-disable max-lines */
import type {
  RequestSendOptionsType,
  ParamType,
  ParamsType,
  RequestSendType,
  PayloadType,
  RequestJSON,
  RequestOptionsType,
  RetryTimeType,
  RetryType,
  RequestConfigurationType,
  PayloadMapperType,
  RequestInstance,
  RequestMapper,
  ResponseMapper,
  ExtractUrlParams,
  RetryOnErrorCallbackType,
  OptimisticCallback,
  RequestCachePolicyType,
} from "./request.types";
import {
  getRequestDispatcher,
  getRequestKey,
  getRequestKeyOfValues,
  joinRequestInFlight,
  linkAbortSignal,
  getSignalReason,
  mapResponseForSend,
  resolveQueryParams,
  scopeKey,
  sendRequest,
  sendRequestCall,
  subscribeRequestCallbacks,
} from "./request.utils";

/** Tells whether the configuration of a clone changes nothing but the params, the query params or the payload */
const changesOnlyValues = (configuration: object | undefined): boolean => {
  let hasValues = false;
  // eslint-disable-next-line no-restricted-syntax, guard-for-in
  for (const name in configuration) {
    if (name !== "params" && name !== "queryParams" && name !== "payload") {
      return false;
    }
    hasValues = true;
  }
  return hasValues;
};

/**
 * The endpoint of a request split at its `:` segments. Kept by the options of the request, which all its clones share,
 * so every clone maps its params without parsing the endpoint again.
 */
const endpointSegments = new WeakMap<object, { endpoint: string; segments: string[] }>();

/**
 * Puts the values of the params into the endpoint. Every `:` segment is replaced once, with the longest matching name.
 * This way `:id` does not eat the beginning of `:idx`, and a value is never parsed again - neither as another param nor
 * as a replacement pattern like `$&`. Each value goes through the adapter's params encoder when it has one.
 */
const mapEndpointParams = (
  requestOptions: { endpoint: unknown },
  params: ParamsType | null | undefined,
  encode: ((value: ParamType) => string) | undefined,
): string => {
  const stringEndpoint = String(requestOptions.endpoint);
  if (!params) {
    return stringEndpoint;
  }
  let parsed = endpointSegments.get(requestOptions);
  // The options may be changed in place - the segments are of the endpoint they have now
  if (parsed?.endpoint !== stringEndpoint) {
    parsed = { endpoint: stringEndpoint, segments: stringEndpoint.split(":") };
    endpointSegments.set(requestOptions, parsed);
  }
  const { segments } = parsed;
  if (segments.length === 1) {
    return stringEndpoint;
  }
  const names = Object.keys(params);
  if (names.length === 0) {
    return stringEndpoint;
  }

  let mapped = segments[0];
  for (let index = 1; index < segments.length; index += 1) {
    const segment = segments[index];
    let name = "";
    for (const current of names) {
      if (current.length > name.length && segment.startsWith(current)) {
        name = current;
      }
    }
    if (!name) {
      mapped += `:${segment}`;
    } else {
      const value = params[name];
      mapped += `${encode ? encode(value) : value}${segment.slice(name.length)}`;
    }
  }
  return mapped;
};

type ClientAdapterOptions<C extends ClientInstance> = ExtractAdapterOptionsType<ExtractClientAdapterType<C>>;
type ClientAdapterMethod<C extends ClientInstance> = ExtractAdapterMethodType<ExtractClientAdapterType<C>>;
type ClientRequestOptions<E, C extends ClientInstance> = RequestOptionsType<
  E,
  ClientAdapterOptions<C>,
  ClientAdapterMethod<C>
>;

/** Where a request keeps its methods once read, bound to it - see `bindOnRead` */
const boundMethods = Symbol("boundMethods");
type BoundMethodsSlot = { [boundMethods]: Record<string, unknown> | null };

/**
 * Request is a class that represents a request sent to the server. It contains all the necessary information to make a request, like endpoint, method, headers, data, and much more.
 * It is executed at any time via methods like `send` or `exec`.
 *
 * We can set it up with options like endpoint, method, headers and more.
 * We can choose some of advanced settings like cache, invalidation patterns, concurrency, retries and much, much more.
 *
 * @info We should not use this class directly in the standard development flow.
 * We can initialize it using the `createRequest` method on the **Client** class.
 *
 * @attention The most important thing about the request is that it keeps data in the format that can be dumped.
 * This is necessary for the persistence and different dispatcher storage types.
 * This class doesn't have any callback methods by design and communicate with dispatcher and cache by events.
 *
 * It should be serializable to JSON and deserializable back to the class.
 * Serialization should not affect the result of the request, so it's methods and functional part should be only syntax sugar for given runtime.
 */

export class Request<
  Response,
  Payload,
  QueryParams,
  LocalError,
  Endpoint extends string,
  Client extends ClientInstance,
  HasPayload extends true | false = false,
  HasParams extends true | false = false,
  HasQuery extends true | false = false,
  MutationContext = undefined,
> {
  endpoint: Endpoint;
  headers?: HeadersInit = undefined;
  auth: boolean;
  method: ClientAdapterMethod<Client>;
  params: ExtractUrlParams<Endpoint> | EmptyTypes;
  payload: PayloadType<Payload>;
  queryParams: QueryParams | EmptyTypes;
  options?: ClientAdapterOptions<Client> | undefined = undefined;
  cancelable: boolean;
  retry: RetryType;
  retryTime: RetryTimeType;
  cacheTime: number;
  cache: boolean;
  staleTime: number;
  queued: boolean;
  offline: boolean;
  abortKey: string;
  cacheKey: string;
  queryKey: string;
  used: boolean;
  deduplicate: boolean;
  deduplicateTime: number | null;
  structuralSharing: boolean;
  throwOnError: boolean;
  scope: string | null;

  /**
   * Instance-level lifecycle hooks. These callbacks fire for every `send()` / `exec()` call
   * made on this request instance (and its clones), without needing to pass them to `send()` each time.
   * Useful for cross-cutting concerns like logging, analytics, or toast notifications.
   *
   * Each method registers a callback and returns an unsubscribe function.
   * Multiple listeners per hook are supported.
   *
   * A call reads the hooks when it starts and listens only for the events which have one. Add them before
   * `send()` / `exec()`, or to the request given to `onBeforeSent` at the latest.
   */
  $hooks: RequestHooks<RequestInstance> = createRequestHooks();

  isMockerEnabled = false;

  static readonly OPTIONAL_FIELDS = [
    "unstable_mock",
    "unstable_payloadMapper",
    "unstable_requestMapper",
    "unstable_responseMapper",
    "retryOnError",
    "optimistic",
    "unstable_origin",
  ] as const;

  // The `= undefined` initializers below are load-bearing. Metro (React Native) compiles
  // class properties in loose mode, which drops field declarations that have no initializer,
  // and the SDK proxy relies on an `in` check to tell request properties apart from deeper
  // API path segments (see OPTIONAL_REQUEST_FIELDS in sdk/sdk.ts).
  unstable_mock?: {
    fn: (options: {
      request: RequestInstance;
      requestId: string;
    }) => MockResponseType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>;
    config: MockerConfigType;
  } = undefined;
  /** @internal */
  unstable_payloadMapper?: PayloadMapperType<Payload> = undefined;
  /** @internal */
  unstable_requestMapper?: RequestMapper<any, any> = undefined;
  /** @internal */
  unstable_responseMapper?: ResponseMapper<this, ResponseSuccessType<any, any> | ResponseErrorType<any, any>> =
    undefined;
  /** @internal */
  retryOnError?: RetryOnErrorCallbackType<RequestInstance> = undefined;
  /** @internal */
  optimistic?: OptimisticCallback<RequestInstance, any> = undefined;
  /**
   * The request this one was made from by changing only its params, query params or payload. Everything else about
   * the two is the same, so the variants of one request can be told apart by these three values, without
   * serializing them whole - the hooks do it on every render. A request changed in any other way has no origin.
   * @internal
   */
  unstable_origin?: RequestInstance = undefined;

  unstable_hasParams: HasParams = false as HasParams;
  unstable_hasPayload: HasPayload = false as HasPayload;
  unstable_hasQuery: HasQuery = false as HasQuery;
  unstable_hasMutationContext: MutationContext = undefined as MutationContext;

  private updatedAbortKey: boolean;
  private updatedCacheKey: boolean;
  private updatedQueryKey: boolean;

  constructor(
    readonly client: Client,
    readonly requestOptions: ClientRequestOptions<Endpoint, Client>,
    readonly initialRequestConfiguration?:
      | RequestConfigurationType<
          Payload,
          Endpoint extends string ? ExtractUrlParams<Endpoint> : never,
          QueryParams,
          Endpoint,
          ClientAdapterOptions<Client>,
          ClientAdapterMethod<Client>
        >
      | undefined,
  ) {
    const configuration: ClientRequestOptions<Endpoint, Client> = {
      ...(this.client.adapter.unstable_getRequestDefaults?.(requestOptions) as ClientRequestOptions<Endpoint, Client>),
      ...requestOptions,
    };
    const {
      endpoint,
      headers,
      auth = true,
      method = client.adapter.defaultMethod,
      options,
      cancelable = false,
      retry = 0,
      retryTime = 500,
      cacheTime = Time.MIN * 5,
      cache = true,
      staleTime = Time.MIN * 5,
      queued = false,
      offline = true,
      abortKey,
      cacheKey,
      queryKey,
      deduplicate = false,
      deduplicateTime = null,
      structuralSharing = true,
      throwOnError = false,
    } = configuration;
    this.endpoint = initialRequestConfiguration?.endpoint ?? endpoint;
    this.headers = initialRequestConfiguration?.headers ?? headers;
    this.auth = initialRequestConfiguration?.auth ?? auth;
    this.method = method as ExtractAdapterMethodType<ExtractClientAdapterType<Client>>;
    this.params = initialRequestConfiguration?.params;
    this.payload = initialRequestConfiguration?.payload;
    this.queryParams = resolveQueryParams(client, initialRequestConfiguration?.queryParams);
    this.options = initialRequestConfiguration?.options ?? options;
    this.cancelable = initialRequestConfiguration?.cancelable ?? cancelable;
    this.retry = initialRequestConfiguration?.retry ?? retry;
    this.retryTime = initialRequestConfiguration?.retryTime ?? retryTime;
    this.cacheTime = initialRequestConfiguration?.cacheTime ?? cacheTime;
    this.cache = initialRequestConfiguration?.cache ?? cache;
    this.staleTime = initialRequestConfiguration?.staleTime ?? staleTime;
    this.queued = initialRequestConfiguration?.queued ?? queued;
    this.offline = initialRequestConfiguration?.offline ?? offline;
    this.abortKey = initialRequestConfiguration?.abortKey ?? abortKey ?? this.client.unstable_abortKeyMapper(this);
    const givenCacheKey = initialRequestConfiguration?.cacheKey ?? cacheKey;
    this.cacheKey = givenCacheKey ?? this.client.unstable_cacheKeyMapper(this);
    this.queryKey =
      initialRequestConfiguration?.queryKey ??
      queryKey ??
      // The default mappers read only the method, the endpoint and the query params - one key serves both
      (givenCacheKey === undefined &&
      client.unstable_queryKeyMapper === getRequestKey &&
      client.unstable_cacheKeyMapper === getRequestKey
        ? this.cacheKey
        : client.unstable_queryKeyMapper(this));
    this.used = initialRequestConfiguration?.used ?? false;
    this.deduplicate = initialRequestConfiguration?.deduplicate ?? deduplicate;
    this.deduplicateTime = initialRequestConfiguration?.deduplicateTime ?? deduplicateTime;
    this.structuralSharing = initialRequestConfiguration?.structuralSharing ?? structuralSharing;
    this.throwOnError = initialRequestConfiguration?.throwOnError ?? throwOnError;
    this.scope = initialRequestConfiguration?.scope ?? null;
    this.updatedAbortKey = initialRequestConfiguration?.updatedAbortKey ?? false;
    this.updatedCacheKey = initialRequestConfiguration?.updatedCacheKey ?? false;
    this.updatedQueryKey = initialRequestConfiguration?.updatedQueryKey ?? false;
    // Every request gets the slot when it is created, so reading a method does not change the shape of the object
    (this as unknown as BoundMethodsSlot)[boundMethods] = null;
  }

  /** Set the request headers. Returns a cloned request with the new headers applied. */
  declare setHeaders: (
    headers: HeadersInit,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set whether authentication interceptors should run for this request. */
  declare setAuth: (
    auth: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set the URL path parameters (e.g., `:userId`). */
  declare setParams: <P extends ExtractParamsType<this>>(
    params: P,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    P extends null ? false : true,
    HasQuery,
    MutationContext
  >;

  /** Set the request body payload. Passing `null` removes the payload set before. */
  declare setPayload: <P extends Payload>(
    payload: P,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    P extends null ? false : true,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set the query parameters appended to the URL. */
  declare setQueryParams: (
    queryParams: QueryParams,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    true,
    MutationContext
  >;

  /** Set adapter-specific options (e.g., axios config, fetch init). */
  declare setOptions: (
    options: ClientAdapterOptions<Client>,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    true,
    MutationContext
  >;

  /**
   * Set a scope identifier for this request.
   * All keys (cache, queue, abort) are prefixed with this scope, isolating
   * the request from other scopes. In "server" client mode, setting a scope
   * also enables caching (which is otherwise disabled to prevent cross-request leaks).
   */
  declare setScope: (
    scopeId: string,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set whether in-flight requests with the same abort key are cancelled when a new one is dispatched. */
  declare setCancelable: (
    cancelable: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set how many times a failed request is retried, or a function deciding it for each failure. */
  declare setRetry: (
    retry: ClientRequestOptions<Endpoint, Client>["retry"],
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set the delay in milliseconds between retry attempts, or a function that returns it for each attempt. */
  declare setRetryTime: (
    retryTime: ClientRequestOptions<Endpoint, Client>["retryTime"],
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /**
   * Set a callback that controls whether a failed request should be retried.
   * Called on each failed attempt before scheduling the next retry.
   * Return `true` to allow the retry, `false` to stop retrying immediately.
   */
  declare setRetryOnError: (
    callback: RetryOnErrorCallbackType<
      Request<Response, Payload, QueryParams, LocalError, Endpoint, Client, HasPayload, HasParams, HasQuery>
    >,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /**
   * Configure optimistic update behavior for this request.
   * The callback runs before the request is sent and receives `{ request, client, payload, params, queryParams,
   * optimistic }`. A synchronous callback changes the cache within the `send()` call.
   *
   * Return an array of changes built with `optimistic()` - core applies them, runs their `.commit()` on success or
   * `.rollback()` on final failure, abort or queue removal, and refreshes the targets after the last pending mutation
   * on them. Or return an object with `updates`, `context` (available in lifecycle callbacks as `mutationContext`),
   * `rollback` (called once on failure, abort or queue removal), `invalidate` (requests invalidated on success),
   * `rollbackOnError` and `revalidate`.
   * Everything runs for every way of sending the request, not only inside of framework hooks.
   *
   * @example
   * toggleTodo.setOptimistic(({ params, payload }) => [optimistic(getTodos).patch(params.todoId, payload)]);
   */
  declare setOptimistic: <Ctx = undefined>(
    callback: OptimisticCallback<this, Ctx>,
  ) => Request<Response, Payload, QueryParams, LocalError, Endpoint, Client, HasPayload, HasParams, HasQuery, Ctx>;

  /** Set how long (in ms) the response remains in cache before being garbage collected. */
  declare setCacheTime: (
    cacheTime: ClientRequestOptions<Endpoint, Client>["cacheTime"],
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set whether this request should use the cache. */
  declare setCache: (
    cache: ClientRequestOptions<Endpoint, Client>["cache"],
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set how long (in ms) cached data is considered fresh before triggering a revalidation. */
  declare setStaleTime: (
    staleTime: ClientRequestOptions<Endpoint, Client>["staleTime"],
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set whether the request should be queued and executed sequentially rather than immediately. */
  declare setQueued: (
    queued: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Override the abort key used to cancel this request. */
  declare setAbortKey: (
    abortKey: string,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Override the cache key used to store/retrieve the response. */
  declare setCacheKey: (
    cacheKey: string,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Override the query key that identifies this request in the dispatcher queue. */
  declare setQueryKey: (
    queryKey: string,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Enable or disable request deduplication. When enabled, concurrent identical requests share a single response. */
  declare setDeduplicate: (
    deduplicate: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set the time window (in ms) during which identical requests are deduplicated. */
  declare setDeduplicateTime: (
    deduplicateTime: number,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Enable or disable structural sharing - keeping references of unchanged parts of the response data in cache. */
  declare setStructuralSharing: (
    structuralSharing: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /**
   * Make `send()` and `exec()` reject with the `error` of a failed response instead of resolving with it - for the
   * query functions of React Query, the fetchers of SWR and other code which tells failures by a rejected promise.
   */
  declare setThrowOnError: (
    throwOnError: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Mark the request as used (prevents automatic refetching in hooks). */
  declare setUsed: (
    used: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Set whether the request should be stored in the offline queue when there is no network connection. */
  declare setOffline: (
    offline: boolean,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Attach a mock handler to this request. When mocking is enabled, the handler is called instead of the real adapter. */
  declare setMock: (
    fn: (options: {
      request: Request<Response, Payload, QueryParams, LocalError, Endpoint, Client, HasPayload, HasParams, HasQuery>;
      requestId: string;
    }) => SyncOrAsync<
      MockResponseType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>
    >,
    config?: MockerConfigType,
  ) => this;

  /** Remove any attached mock handler and disable mocking for this request. */
  declare clearMock: () => this;

  /** Enable or disable the mocker for this request without removing the mock handler. */
  declare setMockingEnabled: (isMockerEnabled: boolean) => this;

  /**
   * Map data before it gets send to the server
   * @param payloadMapper
   * @returns
   */
  declare setPayloadMapper: <MappedPayload extends any | Promise<any>>(
    payloadMapper: (data: Payload) => MappedPayload,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /**
   * Map request before it gets send to the server
   * @param requestMapper mapper of the request
   * @returns new request
   */
  declare setRequestMapper: <NewRequest extends RequestInstance>(
    requestMapper: RequestMapper<this, NewRequest>,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /**
   * Map the response to the new interface
   * @param responseMapper our mapping callback
   * @returns new response
   */
  declare setResponseMapper: <MappedResponse extends ResponseSuccessType<any, any> | ResponseErrorType<any, any>>(
    responseMapper?: ResponseMapper<this, MappedResponse>,
  ) => Request<
    MappedResponse extends ResponseType<infer R, any, any> ? R : Response,
    Payload,
    QueryParams,
    MappedResponse extends ResponseType<any, infer E, any> ? E : LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Serialize the request configuration into a plain JSON object for persistence or transfer. */
  public toJSON(): RequestJSON<this> {
    return {
      requestOptions: this.requestOptions as unknown as RequestOptionsType<
        ExtractEndpointType<this>,
        ExtractAdapterOptionsType<ExtractAdapterType<this>>,
        ExtractAdapterMethodType<ExtractAdapterType<this>>
      >,
      endpoint: this.endpoint as ExtractEndpointType<this>,
      headers: this.headers,
      auth: this.auth,
      // TODO: fix this type
      method: this.method as any,
      params: this.params as ExtractParamsType<this>,
      payload: this.payload as ExtractPayloadType<this>,
      queryParams: this.queryParams as ExtractQueryParamsType<this>,
      options: this.options,
      cancelable: this.cancelable,
      retry: this.retry,
      retryTime: this.retryTime,
      cacheTime: this.cacheTime,
      cache: this.cache,
      staleTime: this.staleTime,
      queued: this.queued,
      offline: this.offline,
      abortKey: this.abortKey,
      cacheKey: this.cacheKey,
      queryKey: this.queryKey,
      used: this.used,
      disableResponseInterceptors: this.requestOptions.disableResponseInterceptors,
      disableRequestInterceptors: this.requestOptions.disableRequestInterceptors,
      updatedAbortKey: this.updatedAbortKey,
      updatedCacheKey: this.updatedCacheKey,
      updatedQueryKey: this.updatedQueryKey,
      deduplicate: this.deduplicate,
      deduplicateTime: this.deduplicateTime,
      structuralSharing: this.structuralSharing,
      throwOnError: this.throwOnError,
      scope: this.scope,
      isMockerEnabled: this.isMockerEnabled,
      hasMock: !!this.unstable_mock,
    };
  }

  /** Create a new request instance with optional configuration overrides. Used internally by all setter methods. */
  public clone<
    NewData extends true | false = HasPayload,
    NewParams extends true | false = HasParams,
    NewQueryParams extends true | false = HasQuery,
  >(
    configuration?: RequestConfigurationType<
      Payload,
      (typeof this)["params"],
      QueryParams,
      Endpoint,
      ClientAdapterOptions<Client>,
      ClientAdapterMethod<Client>
    >,
  ) {
    const json = this.toJSON();
    const initialRequestConfiguration: RequestConfigurationType<
      Payload,
      Endpoint extends string ? ExtractUrlParams<Endpoint> : never,
      QueryParams,
      Endpoint,
      ClientAdapterOptions<Client>,
      ClientAdapterMethod<Client>
    > = {
      ...json,
      ...configuration,
      options: configuration?.options || this.options,
      // A key given by hand is kept by all the next clones, an auto-generated one is generated again
      abortKey: configuration?.abortKey || (this.updatedAbortKey ? this.abortKey : undefined),
      cacheKey: configuration?.cacheKey || (this.updatedCacheKey ? this.cacheKey : undefined),
      queryKey: configuration?.queryKey || (this.updatedQueryKey ? this.queryKey : undefined),
      updatedAbortKey: !!configuration?.abortKey || this.updatedAbortKey,
      updatedCacheKey: !!configuration?.cacheKey || this.updatedCacheKey,
      updatedQueryKey: !!configuration?.queryKey || this.updatedQueryKey,
      endpoint: mapEndpointParams(
        this.requestOptions,
        configuration?.params || this.params,
        this.client.adapter.unstable_paramsEncoder,
      ) as Endpoint,
      queryParams: configuration?.queryParams || this.queryParams,
      // Falsy payloads like `0`, `false` or an empty string are valid values, `null` removes the payload
      payload: configuration?.payload === null ? undefined : (configuration?.payload ?? this.payload),
      params: (configuration?.params || this.params) as
        | EmptyTypes
        | (Endpoint extends string ? ExtractUrlParams<Endpoint> : never),
    };

    const cloned = new Request<
      Response,
      Payload,
      QueryParams,
      LocalError,
      Endpoint,
      Client,
      NewData,
      NewParams,
      NewQueryParams,
      MutationContext
    >(this.client, this.requestOptions, initialRequestConfiguration);

    // Inherit methods
    cloned.unstable_payloadMapper = this.unstable_payloadMapper;
    cloned.unstable_responseMapper = this.unstable_responseMapper as typeof cloned.unstable_responseMapper;
    cloned.unstable_requestMapper = this.unstable_requestMapper;
    cloned.retryOnError = this.retryOnError;

    cloned.unstable_mock = this.unstable_mock;
    cloned.isMockerEnabled = this.isMockerEnabled;
    cloned.optimistic = this.optimistic;
    if (changesOnlyValues(configuration)) {
      cloned.unstable_origin = this.unstable_origin || this;
    }
    // A new request starts with its own empty hooks - they are replaced only when there is something to inherit
    if (this.$hooks.__hasAny()) {
      cloned.$hooks = createRequestHooks(this.$hooks.__snapshot());
    }

    return cloned;
  }

  /**
   * Abort the requests sharing this request's abort key - those in flight, and the queued ones waiting for a retry,
   * the network or their turn. They resolve with an `AbortError` whose `cause` is the `reason`.
   */
  declare abort: (
    reason?: unknown,
  ) => Request<
    Response,
    Payload,
    QueryParams,
    LocalError,
    Endpoint,
    Client,
    HasPayload,
    HasParams,
    HasQuery,
    MutationContext
  >;

  /** Extract the current cache data for this request into a portable hydration payload (useful for SSR). */
  declare dehydrate: (config?: {
    /** in case of using adapter without cache we can provide response to dehydrate */
    response?: ResponseType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>;
    /** override cache data */
    override?: boolean;
  }) =>
    | HydrateDataType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>
    | undefined;

  /**
   * Read the response from cache data
   *
   * If it returns error and data at the same time, it means that latest request was failed
   * and we show previous data from cache together with error received from actual request
   */
  public read():
    | ResponseType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>
    | undefined {
    return this.readCacheKey(scopeKey(this.cacheKey, this.scope));
  }

  /** The response kept in the cache under a scoped key */
  private readCacheKey(
    storageKey: string,
  ):
    | ResponseType<Response, LocalError | ExtractClientGlobalError<Client>, ExtractClientAdapterType<Client>>
    | undefined {
    const cacheData = this.client.cache.get<Response, LocalError | ExtractClientGlobalError<Client>>(storageKey);

    if (cacheData) {
      return {
        data: cacheData.data,
        error: cacheData.error,
        status: cacheData.status,
        success: cacheData.success,
        extra: cacheData.extra,
        requestTimestamp: cacheData.requestTimestamp,
        responseTimestamp: cacheData.responseTimestamp,
      };
    }
    return undefined;
  }

  /**
   * Send the request straight to the adapter, WITHOUT the dispatcher and the cache: it is not queued, deduplicated,
   * retried or cached. Lifecycle callbacks, `$hooks`, interceptors and the response mapper work like in `send()`.
   * Use it when something else owns caching and retries, like React Query or SWR - with `signal` and `throwOnError`.
   * @param options
   * @disableReturns
   * @returns
   * ```tsx
   * Promise<{ data: Data | null, error: Error | null, status: HttpStatus, ... }>
   * ```
   */
  declare exec: RequestSendType<this>;

  /**
   * Method used to perform requests with usage of cache and queues
   * @param options
   * @param requestCallback
   * @disableReturns
   * @returns
   * ```tsx
   * Promise<{ data: Data | null, error: Error | null, status: HttpStatus, ... }>
   * ```
   */
  declare send: RequestSendType<this>;

  /**
   * Answers a call of `send()` without building its request, when the cache or a request in flight has the answer
   * and nobody can tell the difference: the call changes nothing but params, query params and payload, and the
   * request has no response mapper, hooks or optimistic update. The keys are computed the way the built request
   * would get them, so a client with its own key mapper always builds it. Returns `undefined` for every other call.
   */
  private answerWithoutRequest(
    options: RequestSendOptionsType<this> | undefined,
    cachePolicy: RequestCachePolicyType,
  ): Promise<RequestResponseType<this>> | undefined {
    if (cachePolicy === "revalidate" || this.unstable_responseMapper || this.optimistic || this.$hooks.__hasAny()) {
      return undefined;
    }

    const { client, requestOptions } = this;
    const isCacheRead = cachePolicy === "cache-first";
    const [dispatcher] = getRequestDispatcher(this);
    // Only a request which deduplicates can join, and only when something is in flight
    const canJoin = this.deduplicate && dispatcher.unstable_hasJoinableRequests();

    if (!isCacheRead && !canJoin) {
      return undefined;
    }

    let { params } = this;
    let queryParams: unknown = this.queryParams;

    if (options) {
      const call: { params?: typeof params; queryParams?: unknown } = options;
      // eslint-disable-next-line no-restricted-syntax, guard-for-in
      for (const name in call) {
        if (name === "params") {
          params = call.params || params;
        } else if (name === "queryParams") {
          queryParams = call.queryParams || queryParams;
        } else if (name !== "payload" && name !== "cachePolicy") {
          return undefined;
        }
      }
    }

    // What the constructor of the built request would read from the options of the request and the adapter
    const defaults = client.adapter.unstable_getRequestDefaults?.(requestOptions) as
      | Partial<ClientRequestOptions<Endpoint, Client>>
      | undefined;
    const method =
      ("method" in requestOptions ? requestOptions.method : defaults?.method) ?? client.adapter.defaultMethod;

    if (method !== this.method) {
      return undefined;
    }

    let mappedKey: string | undefined;
    /** The key the built request would have, `undefined` when only building it can tell */
    const getKey = (name: "cacheKey" | "queryKey"): string | undefined => {
      const isCacheKey = name === "cacheKey";
      // A key given by hand is kept by the built request
      if (isCacheKey ? this.updatedCacheKey : this.updatedQueryKey) {
        return this[name];
      }
      const given = name in requestOptions ? requestOptions[name] : defaults?.[name];
      if (given !== undefined && given !== null) {
        return given;
      }
      if ((isCacheKey ? client.unstable_cacheKeyMapper : client.unstable_queryKeyMapper) !== getRequestKey) {
        return undefined;
      }
      mappedKey ??= getRequestKeyOfValues(
        method,
        mapEndpointParams(requestOptions, params, client.adapter.unstable_paramsEncoder),
        resolveQueryParams(client, queryParams),
      );
      return mappedKey;
    };

    if (isCacheRead) {
      const cacheKey = getKey("cacheKey");
      if (cacheKey === undefined) {
        return undefined;
      }
      const cached = this.readCacheKey(scopeKey(cacheKey, this.scope));
      if (cached) {
        return mapResponseForSend(this, cached, this.throwOnError);
      }
    }

    if (!canJoin) {
      return undefined;
    }
    const queryKey = getKey("queryKey");
    if (queryKey === undefined) {
      return undefined;
    }
    return joinRequestInFlight(this, dispatcher, scopeKey(queryKey, this.scope));
  }

  /** Reconstruct a Request instance from a previously serialized JSON representation. */
  static fromJSON = <
    NewResponse,
    NewPayload,
    NewQueryParams,
    NewLocalError,
    NewEndpoint extends string,
    NewClient extends ClientInstance,
    NewHasPayload extends true | false = false,
    NewHasParams extends true | false = false,
    NewHasQuery extends true | false = false,
  >(
    client: NewClient,
    json: RequestJSON<
      Request<
        NewResponse,
        NewPayload,
        NewQueryParams,
        NewLocalError,
        NewEndpoint,
        NewClient,
        NewHasPayload,
        NewHasParams,
        NewHasQuery
      >
    >,
  ) => {
    return new Request<
      NewResponse,
      NewPayload,
      NewQueryParams,
      NewLocalError,
      NewEndpoint,
      NewClient,
      NewHasPayload,
      NewHasParams,
      NewHasQuery
    >(client, json.requestOptions, json);
  };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Methods                                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * The methods of a request, typed by the declarations of the class. They live on the prototype instead of being
 * created for every request: every setter and every `send()` clones a request, and the 35 closures a clone created
 * cost more than everything else it copies.
 */
const requestMethods = {
  setHeaders(this: RequestInstance, headers: HeadersInit) {
    return this.clone({ headers });
  },
  setAuth(this: RequestInstance, auth: boolean) {
    return this.clone({ auth });
  },
  setParams(this: RequestInstance, params: RequestInstance["params"]) {
    return this.clone({ params });
  },
  setPayload(this: RequestInstance, payload: RequestInstance["payload"]) {
    return this.clone({ payload });
  },
  setQueryParams(this: RequestInstance, queryParams: RequestInstance["queryParams"]) {
    return this.clone({ queryParams });
  },
  setOptions(this: RequestInstance, options: RequestInstance["options"]) {
    return this.clone({ options });
  },
  setScope(this: RequestInstance, scopeId: string) {
    const cloned = this.clone();
    cloned.scope = scopeId;
    return cloned;
  },
  setCancelable(this: RequestInstance, cancelable: boolean) {
    return this.clone({ cancelable });
  },
  setRetry(this: RequestInstance, retry: RequestInstance["retry"]) {
    return this.clone({ retry });
  },
  setRetryTime(this: RequestInstance, retryTime: RequestInstance["retryTime"]) {
    return this.clone({ retryTime });
  },
  setRetryOnError(this: RequestInstance, callback: RequestInstance["retryOnError"]) {
    const cloned = this.clone();
    cloned.retryOnError = callback;
    return cloned;
  },
  setOptimistic(this: RequestInstance, callback: RequestInstance["optimistic"]) {
    const cloned = this.clone();
    cloned.optimistic = callback;
    return cloned;
  },
  setCacheTime(this: RequestInstance, cacheTime: RequestInstance["cacheTime"]) {
    return this.clone({ cacheTime });
  },
  setCache(this: RequestInstance, cache: RequestInstance["cache"]) {
    return this.clone({ cache });
  },
  setStaleTime(this: RequestInstance, staleTime: RequestInstance["staleTime"]) {
    return this.clone({ staleTime });
  },
  setQueued(this: RequestInstance, queued: boolean) {
    return this.clone({ queued });
  },
  setAbortKey(this: RequestInstance, abortKey: string) {
    return this.clone({ abortKey, updatedAbortKey: true });
  },
  setCacheKey(this: RequestInstance, cacheKey: string) {
    return this.clone({ cacheKey, updatedCacheKey: true });
  },
  setQueryKey(this: RequestInstance, queryKey: string) {
    return this.clone({ queryKey, updatedQueryKey: true });
  },
  setDeduplicate(this: RequestInstance, deduplicate: boolean) {
    return this.clone({ deduplicate });
  },
  setDeduplicateTime(this: RequestInstance, deduplicateTime: number) {
    return this.clone({ deduplicateTime });
  },
  setStructuralSharing(this: RequestInstance, structuralSharing: boolean) {
    return this.clone({ structuralSharing });
  },
  setThrowOnError(this: RequestInstance, throwOnError: boolean) {
    return this.clone({ throwOnError });
  },
  setUsed(this: RequestInstance, used: boolean) {
    return this.clone({ used });
  },
  setOffline(this: RequestInstance, offline: boolean) {
    return this.clone({ offline });
  },
  setMock(
    this: RequestInstance,
    fn: NonNullable<RequestInstance["unstable_mock"]>["fn"],
    config: MockerConfigType = {},
  ) {
    this.unstable_mock = { fn, config };
    this.isMockerEnabled = true;
    return this;
  },
  clearMock(this: RequestInstance) {
    this.unstable_mock = undefined;
    this.isMockerEnabled = false;
    return this;
  },
  setMockingEnabled(this: RequestInstance, isMockerEnabled: boolean) {
    this.isMockerEnabled = isMockerEnabled;
    return this;
  },
  setPayloadMapper(this: RequestInstance, payloadMapper: RequestInstance["unstable_payloadMapper"]) {
    const cloned = this.clone();
    cloned.unstable_payloadMapper = payloadMapper;
    return cloned;
  },
  setRequestMapper(this: RequestInstance, requestMapper: RequestInstance["unstable_requestMapper"]) {
    const cloned = this.clone();
    cloned.unstable_requestMapper = requestMapper;
    return cloned;
  },
  setResponseMapper(this: RequestInstance, responseMapper?: RequestInstance["unstable_responseMapper"]) {
    const cloned = this.clone();
    cloned.unstable_responseMapper = responseMapper;
    return cloned;
  },
  abort(this: RequestInstance, reason?: unknown) {
    const { requestManager } = this.client;
    requestManager.abortByKey(scopeKey(this.abortKey, this.scope), reason);

    return this.clone();
  },
  dehydrate(this: RequestInstance, config?: { response?: RequestResponseType<RequestInstance>; override?: boolean }) {
    const { response, override = true } = config || {};

    if (response) {
      return {
        override,
        cacheTime: this.cacheTime,
        staleTime: this.staleTime,
        cacheKey: this.cacheKey,
        scope: this.scope,
        timestamp: Date.now(),
        hydrated: true,
        cache: true,
        response,
      };
    }

    const cacheData = this.client.cache.get(scopeKey(this.cacheKey, this.scope));

    if (!cacheData) {
      return;
    }

    return {
      override,
      cacheTime: this.cacheTime,
      staleTime: this.staleTime,
      cacheKey: this.cacheKey,
      scope: this.scope,
      timestamp: Date.now(),
      hydrated: true,
      cache: true,
      response: {
        data: cacheData.data,
        error: cacheData.error,
        status: cacheData.status,
        success: cacheData.success,
        extra: cacheData.extra,
        requestTimestamp: cacheData.requestTimestamp,
        responseTimestamp: cacheData.responseTimestamp,
      },
    };
  },
  async exec(this: RequestInstance, options?: RequestSendOptionsType<RequestInstance>) {
    const { signal, ...configuration } = options || {};
    const { adapter, requestManager } = this.client;
    const request = this.clone(configuration);
    const { $hooks } = request;

    const requestId = this.client.unstable_requestIdMapper(this);
    // The adapter finds the controller by the key of the request it sends - the one of this call
    const abortKey = scopeKey(request.abortKey, request.scope);
    const triggerTimestamp = Date.now();

    // Listen for aborting
    requestManager.addAbortController(abortKey, requestId);

    const beforeSentData = { requestId, request };
    runUserCode(() => options?.onBeforeSent?.(beforeSentData));
    runUserCode(() => $hooks.__emit("onBeforeSent", beforeSentData));

    // After `onBeforeSent`, so the hooks added there are listened for
    const unmountCallbacks = subscribeRequestCallbacks({ request, requestId, options });

    // The signal of the caller only triggers the controller of this call
    const unlinkSignal = linkAbortSignal(signal, () =>
      requestManager.useAbortController(abortKey, requestId, getSignalReason(signal)),
    );

    const response = await adapter.fetch(request, requestId);

    // Read before the controller is dropped
    const isCanceled = requestManager.isCanceled(abortKey, requestId);
    unlinkSignal();
    unmountCallbacks();
    // Stop listening for aborting
    requestManager.removeAbortController(abortKey, requestId);

    // A throwing response mapper gives the error response, the same way as in `send()`
    const mappedResponse = await mapResponseForSend(request, response);

    const responseData = {
      requestId,
      request,
      response,
      details: {
        retries: 0,
        isCanceled,
        isOffline: false,
        willRetry: false,
        isFinal: true,
        addedTimestamp: triggerTimestamp,
        triggerTimestamp,
        requestTimestamp: response.requestTimestamp,
        responseTimestamp: response.responseTimestamp,
      },
    };
    runUserCode(() => options?.onResponse?.(responseData));
    runUserCode(() => $hooks.__emit("onResponse", responseData));

    if (request.throwOnError && !mappedResponse.success) {
      throw mappedResponse.error;
    }
    return mappedResponse;
  },
  send(this: RequestInstance, options?: RequestSendOptionsType<RequestInstance>) {
    // Not an `async` method on purpose: the promise of the response is returned as it is, so the caller continues in
    // the turn the response is delivered. What throws on the way ends as a rejection, as it would in an `async` one.
    // `throwOnError` is decided where that promise is settled, so it adds no promise of its own either.
    try {
      const cachePolicy = options?.cachePolicy === undefined ? "network-only" : options.cachePolicy;
      // The cache or a request in flight can answer the call before a request is built for it
      // eslint-disable-next-line dot-notation -- a private method of the class, read from outside of its body
      const answer = this["answerWithoutRequest"](options, cachePolicy);

      if (answer) {
        return answer;
      }

      const {
        dispatcherType: _dispatcherType,
        cachePolicy: _cachePolicy,
        optimistic: _optimistic,
        signal: _signal,
        ...configuration
      } = options || {};

      const request = this.clone(configuration);
      const { throwOnError } = request;
      const sendRequestOptions = options === undefined ? undefined : { ...options, cachePolicy: undefined };
      const cached = cachePolicy === "network-only" ? undefined : request.read();

      if (!cached) {
        return sendRequestCall(request, sendRequestOptions, throwOnError);
      }
      if (cachePolicy === "cache-first") {
        return mapResponseForSend(request, cached, throwOnError);
      }
      // revalidate
      return mapResponseForSend(request, cached).then((resolved) => {
        // Background revalidation; promise from send() already resolved with cache snapshot
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        sendRequest(request, sendRequestOptions);

        if (throwOnError && !resolved.success) {
          throw resolved.error;
        }
        return resolved;
      });
    } catch (error) {
      return Promise.reject(error);
    }
  },
} satisfies Record<string, (this: RequestInstance, ...args: never[]) => unknown>;

/**
 * Puts the methods on the prototype of `Request` as getters: the first read on a request binds the method to it and
 * keeps the bound function in the request's slot, so `const { send } = request`, `onClick={request.send}` and every
 * later read give the same function, which calls the method of that request, as when every request created its own.
 * A method a request never reads costs it nothing. Assigning one (a spy in a test) replaces it on that request only.
 */
const bindOnRead = (methods: Record<string, (this: RequestInstance, ...args: never[]) => unknown>) => {
  Object.entries(methods).forEach(([name, method]) => {
    Object.defineProperty(Request.prototype, name, {
      configurable: true,
      enumerable: false,
      get(this: unknown) {
        // Read from something that is not a request - the prototype, or the descriptor a spy reads it with: the
        // method is called with the request as `this` from there
        if (!(this instanceof Request)) {
          return method;
        }
        const slot = this as unknown as BoundMethodsSlot;
        const bound = slot[boundMethods] ?? (slot[boundMethods] = {});
        return bound[name] ?? (bound[name] = method.bind(this as RequestInstance));
      },
      set(this: unknown, value: unknown) {
        if (this instanceof Request) {
          const slot = this as unknown as BoundMethodsSlot;
          (slot[boundMethods] ?? (slot[boundMethods] = {}))[name] = value;
        }
      },
    });
  });
};

bindOnRead(requestMethods);
