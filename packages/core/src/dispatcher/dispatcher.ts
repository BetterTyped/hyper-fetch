/* eslint-disable max-lines */
import type { AdapterInstance, RequestResponseType } from "adapter";
import { getErrorMessage } from "adapter";
import type { ClientInstance } from "client";
import type {
  QueueDataType,
  DispatcherAsyncStorageType,
  DispatcherOptionsType,
  DispatcherStorageType,
  ResolvedQueueDataType,
  ResolvedQueueItemType,
  RunningRequestValueType,
} from "dispatcher";
import {
  getRequestType,
  canRetryRequest,
  getDispatcherEvents,
  getDispatcherEventGroup,
  DispatcherMode,
} from "dispatcher";
import type { ResponseEventDetailsType, LoggerMethods, RequestAbortTargetType } from "managers";
import {
  getRequestDeduplicatedByCacheKey,
  getRequestDeduplicatedByQueryKey,
  getRequestDeduplicatedKey,
  canHaveRequestListeners,
  requestEventGroups as groups,
} from "managers";
import { isStaleOptimisticResponse } from "optimistic";
import type { RequestInstance, RequestJSON } from "request";
import { Request, scopeKey } from "request";
import { EventEmitter, getUniqueRequestId, throwOutsideLifecycle } from "utils";

/** Whether the request of a queued item is kept as JSON data, the way a persistent storage hands it out */
const isSerializedItem = (item: QueueDataType["requests"][number]) => !(item.request instanceof Request);

/**
 * Dispatcher controls and manages the requests that are going to be executed with adapter. It manages them based on the options provided with request.
 * This class can also run them with different modes like deduplication, cancelation, queueing or run-all-at-once mode. With it's help we can pause,
 * stop, start and cancel requests.
 */
export class Dispatcher<Adapter extends AdapterInstance> {
  /** Counts the listeners of the dispatcher events, so `events` emits nothing when it has none */
  public emitter = new EventEmitter({ getGroup: getDispatcherEventGroup });
  public events = getDispatcherEvents(this.emitter);
  public storage: DispatcherStorageType = new Map<string, QueueDataType<any>>();
  /**
   * The storage created by the dispatcher itself. It gives back the object it was given, so the dispatcher reads its
   * queues without resolving and copying them. A storage given in the options, or one assigned later, can hand out
   * serialized requests and a new object on every read.
   */
  private ownStorage: DispatcherStorageType = this.storage;
  /** The `add` this dispatcher was created with. When it is replaced (a spy, a wrapper), every call goes through it */
  private ownAdd: (request: RequestInstance) => string;

  private requestCount = new Map<string, number>();
  private runningRequests = new Map<string, RunningRequestValueType[]>();
  /** Failed requests waiting for their next attempt, by requestId */
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Requests which got their response and are still in the queue while their listeners run */
  private answeredRequests = new Set<string>();
  /** Order in which the requests were sent - responses can come back in another one */
  private sentCount = 0;
  /**
   * Cache element (by its storage key) to the order number of the request whose data it holds. Only the responses
   * still on their way are compared with it, so it is emptied whenever none is.
   */
  private cachedOrder = new Map<string, number>();
  /** Number of the requests sent and waiting for their response */
  private pendingResponses = 0;

  /** Sends the queue restored from the storage once the client is configured */
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  /** Operations of the lazy storage run one after another, so it always ends with the latest state of the queues */
  private lazyOperations: Promise<void> = Promise.resolve();

  private logger: LoggerMethods;
  private client: ClientInstance<{ adapter: Adapter }>;
  /** Removes the handler of the aborts of queued requests from the request manager of the client */
  private unmountAbortWaiting: VoidFunction | undefined;

  constructor(public options?: DispatcherOptionsType) {
    this.emitter?.setMaxListeners(1000);
    this.ownAdd = this.add;

    if (this.options?.storage) {
      this.storage = this.options.storage;
    }
    if (this.options?.lazyStorage) {
      this.storage = this.withLazyStorage(this.storage, this.options.lazyStorage);
      // The lazy storage is written through - the queues are still read from the storage it wraps
      if (!this.options.storage) {
        this.ownStorage = this.storage;
      }
    }
  }

  /**
   * Queue as it is kept in the storage, for the reads of the dispatcher itself. With its own storage nothing is
   * resolved or copied - `undefined` means there is no queue for the key yet. A stored queue is never changed, every
   * change stores a new one: whoever holds the previous one (a flush in progress, a listener) keeps it as it was.
   * A queue with serialized requests (written to the storage from outside) is resolved the way `getQueue` does it.
   */
  private readQueue = <R extends RequestInstance = RequestInstance>(
    queryKey: string,
  ): ResolvedQueueDataType<R> | undefined => {
    const stored = this.storage.get<R>(queryKey);
    if (stored && (this.storage !== this.ownStorage || stored.requests.some(isSerializedItem))) {
      return this.getQueue<R>(queryKey);
    }
    return stored as ResolvedQueueDataType<R> | undefined;
  };

  // *********************************************************************
  // *********************************************************************
  // Lazy storage
  // *********************************************************************
  // *********************************************************************

  /**
   * Lazy storage is an external resource - its failures are logged, they must not take the requests down
   */
  private runLazyOperation = (action: string, queryKey: string | null, operation: () => Promise<void> | void) => {
    this.lazyOperations = this.lazyOperations.then(async () => {
      try {
        await operation();
      } catch (error) {
        this.logger?.error({ title: `Lazy storage "${action}" failed`, type: "system", extra: { queryKey, error } });
      }
    });
  };

  /**
   * Snapshot of the queue as JSON data - taken right away, as the queue objects change after the write is scheduled
   */
  private getLazyQueueData = (queue: QueueDataType): QueueDataType => {
    return JSON.parse(
      JSON.stringify({
        ...queue,
        requests: queue.requests.map((item) => ({
          ...item,
          request: this.isRequestJSON(item.request) ? item.request : item.request.toJSON(),
        })),
      }),
    );
  };

  /**
   * The sync storage stays the source of truth, its changes are written through to the lazy storage
   */
  private withLazyStorage = (
    storage: DispatcherStorageType,
    lazyStorage: DispatcherAsyncStorageType,
  ): DispatcherStorageType => ({
    get: (key) => storage.get(key),
    keys: () => storage.keys(),
    entries: () => storage.entries(),
    set: (key, data) => {
      storage.set(key, data);
      const snapshot = this.getLazyQueueData(data as QueueDataType);
      this.runLazyOperation("set", key, () => lazyStorage.set(key, snapshot));
    },
    delete: (key) => {
      storage.delete(key);
      this.runLazyOperation("delete", key, () => lazyStorage.delete(key));
    },
    clear: () => {
      storage.clear();
      this.runLazyOperation("clear", null, async () => {
        const keys = [...(await lazyStorage.keys())];
        await Promise.all(keys.map((key) => lazyStorage.delete(key)));
      });
    },
  });

  /**
   * Reads the queues persisted by the previous run. Persisted requests are older than the ones added since the start,
   * so they go first. Requests already in the queue are not added twice.
   */
  private restoreLazyQueues = (lazyStorage: DispatcherAsyncStorageType) => {
    this.runLazyOperation("restore", null, async () => {
      const keys = [...(await lazyStorage.keys())];
      const persistedQueues = await Promise.all(keys.map(async (key) => [key, await lazyStorage.get(key)] as const));

      persistedQueues.forEach(([queryKey, persisted]) => {
        if (!persisted?.requests.length) {
          return;
        }
        const queue = this.getQueue(queryKey);
        const knownIds = new Set(queue.requests.map((item) => item.requestId));
        const restored = persisted.requests
          .filter((item) => !knownIds.has(item.requestId))
          .map((item) => ({
            ...item,
            request: this.isRequestJSON(item.request) ? this.client.fromJSON(item.request) : item.request,
          }));

        if (restored.length) {
          this.setQueue(queryKey, { ...queue, requests: [...restored, ...queue.requests] });
          this.flushQueue(queryKey);
        }
      });
    });
  };

  // eslint-disable-next-line class-methods-use-this
  private isRequestJSON = (
    request: RequestInstance | RequestJSON<RequestInstance>,
  ): request is RequestJSON<RequestInstance> => {
    return !(request instanceof Request);
  };

  initialize = (client: ClientInstance<{ adapter: Adapter }>) => {
    this.client = client;
    this.logger = client.loggerManager.initialize(client, "Dispatcher");

    // Going back from offline should re-trigger all requests - the ones waiting for a retry as well, the failure
    // could come from the lost connection. Returning to the app runs the waiting retries too, as sockets reconnect.
    this.client.appManager.events.onOnline(() => {
      this.runWaitingRetries();
      this.flush();
    });
    this.client.appManager.events.onFocus(() => {
      this.runWaitingRetries();
    });

    // `request.abort()`, `abortByKey`, `abortByRequestId` and `abortAll` cancel the queued requests as well
    this.unmountAbortWaiting?.();
    this.unmountAbortWaiting = client.requestManager.unstable_onAbortWaiting(this.abortQueuedRequests);

    // A queue restored from a persistent storage (e.g. the requests left by the previous page load) has to be sent
    // on start. It waits for the next task, so the configuration chained after the client constructor - adapter,
    // interceptors, plugins - applies to the restored requests too.
    if (this.options?.lazyStorage) {
      this.restoreLazyQueues(this.options.lazyStorage);
    }

    clearTimeout(this.startTimer);
    if (this.getQueuesKeys().length) {
      this.startTimer = setTimeout(() => {
        this.startTimer = undefined;
        this.flush();
      });
    }

    return this;
  };

  // *********************************************************************
  // *********************************************************************
  // Queue
  // *********************************************************************
  // *********************************************************************

  /**
   * Start request handling by queryKey
   */
  start = (queryKey: string) => {
    // Change status to running
    const queue = this.getQueue(queryKey);

    // Start the queue when its stopped
    queue.stopped = false;
    this.setQueue(queryKey, queue);
    this.flushQueue(queryKey);
    this.client.triggerPlugins("onDispatcherQueueRunning", { dispatcher: this, queue, status: "running" });
    this.events.emitQueueStatusChanged(queue);
  };

  /**
   * Pause request queue, but do not cancel already started requests
   */
  pause = (queryKey: string) => {
    // Change state to stopped
    const queue = this.getQueue(queryKey);

    queue.stopped = true;
    this.setQueue(queryKey, queue);
    this.client.triggerPlugins("onDispatcherQueueRunning", { dispatcher: this, queue, status: "paused" });
    this.events.emitQueueStatusChanged(queue);
  };

  /**
   * Stop request queue and cancel all started requests - those will be treated like not started
   */
  stop = (queryKey: string) => {
    // Change state to stopped
    const queue = this.getQueue(queryKey);

    queue.stopped = true;
    this.setQueue(queryKey, queue);

    // Cancel running requests
    this.cancelRunningRequests(queryKey);
    this.client.triggerPlugins("onDispatcherQueueRunning", { dispatcher: this, queue, status: "stopped" });
    this.events.emitQueueStatusChanged(queue);
  };

  /**
   * Return the keys of the queues kept in the dispatcher storage. The storage the dispatcher creates itself keeps the
   * queues with requests and the stopped ones - a queue is dropped from it once its last request is done. A storage
   * given in the options keeps the drained queues as well.
   */
  getQueuesKeys = () => {
    return [...this.storage.keys()];
  };

  /**
   * Return queue state object.
   * Automatically reconstructs any serialized (JSON) requests back into
   * proper Request class instances so the rest of the pipeline can rely on
   * having a real `RequestInstance`.
   */
  getQueue = <R extends RequestInstance = RequestInstance>(queryKey: string): ResolvedQueueDataType<R> => {
    const initialQueueState: ResolvedQueueDataType<R> = { queryKey, requests: [], stopped: false };
    const storedEntity = this.storage.get<R>(queryKey);

    if (!storedEntity) {
      return initialQueueState;
    }

    const resolvedRequests: ResolvedQueueItemType<R>[] = storedEntity.requests.map((item) => {
      if (this.isRequestJSON(item.request)) {
        return { ...item, request: this.client.fromJSON(item.request as RequestJSON<RequestInstance>) as unknown as R };
      }
      return item as ResolvedQueueItemType<R>;
    });

    return { ...storedEntity, requests: resolvedRequests };
  };

  /**
   * Return request from queue state
   */
  getRequest = <Request extends RequestInstance = RequestInstance>(queryKey: string, requestId: string) => {
    return this.storage.get<Request>(queryKey)?.requests.find((req) => req.requestId === requestId);
  };

  /**
   * Get value of the active queue status based on the stopped status
   */
  getIsActiveQueue = (queryKey: string) => {
    const queue = this.readQueue(queryKey);
    if (!queue || queue.stopped) {
      return false;
    }
    return queue.requests.some((req) => !req.stopped);
  };

  /**
   * Add new element to storage
   */
  addQueueItem = <Request extends RequestInstance = RequestInstance>(
    queryKey: string,
    element: ResolvedQueueItemType<Request>,
  ) => {
    const stored = this.readQueue<Request>(queryKey);
    // A new queue for every change - the stored one is read without copying, so it has to stay as it is
    const queue: ResolvedQueueDataType<Request> = stored
      ? { ...stored, requests: [...stored.requests, element] }
      : { queryKey, requests: [element], stopped: false };

    this.client.triggerPlugins("onDispatcherItemAdded", { dispatcher: this, queue, queueItem: element });

    this.setQueue<Request>(queryKey, queue);
  };

  /**
   * Set new queue storage value
   */
  setQueue = <Request extends RequestInstance = RequestInstance>(
    queryKey: string,
    queue: ResolvedQueueDataType<Request>,
  ) => {
    this.storage.set<Request>(queryKey, queue as QueueDataType<Request>);

    // Emit Queue Changes
    this.client.triggerPlugins("onDispatcherQueueCreated", { dispatcher: this, queue });
    this.events.emitQueueChanged(queue);

    return queue;
  };

  /**
   * Clear requests from queue cache
   */
  clearQueue = (queryKey: string) => {
    return this.removeQueueItems(
      queryKey,
      this.getRunningRequests(queryKey).map((running) => running.requestId),
    );
  };

  /**
   * Empty the queue. Requests listed in `answeredIds` are running or were just canceled, so they still report
   * their own response. All the others would never be heard of again - those are reported as removed.
   */
  private removeQueueItems = (queryKey: string, answeredIds: string[]) => {
    const queue = this.readQueue(queryKey);
    const newQueue = { queryKey, requests: [], stopped: !!queue?.stopped };
    this.storage.set(queryKey, newQueue);

    // Emit Queue Changes
    this.client.triggerPlugins("onDispatcherQueueCleared", { dispatcher: this, queue: newQueue });
    this.events.emitQueueChanged(newQueue);
    if (queue) {
      this.emitRemovedItems(queue.requests, answeredIds);
    }
    this.events.emitDrained(newQueue);

    return newQueue;
  };

  private emitRemovedItems = (items: ResolvedQueueItemType[], answeredIds: string[]) => {
    items.forEach((item) => {
      this.cancelRetry(item.requestId);

      if (!answeredIds.includes(item.requestId)) {
        // No response is coming - the loading of the removed request ends here
        this.client.requestManager.events.emitLoading({
          request: item.request,
          requestId: item.requestId,
          loading: false,
          isRetry: !!item.retries,
          isOffline: false,
        });
        this.client.requestManager.events.emitRemove({
          requestId: item.requestId,
          request: item.request,
          resolved: item.resolved,
        });
      }
    });
  };

  /**
   * A request can be sent when it is not in flight, not held by `stopRequest`, not waiting for its retry,
   * not just answered and - for the requests kept for later with the `offline` option - when there is a connection.
   * Nothing is sent while the page unloads - the browser would cancel it right away.
   */
  private canPerformRequest = (item: ResolvedQueueItemType, isRunning: boolean) => {
    const isWaitingForNetwork = !this.client.appManager.isOnline && item.request.offline;

    return (
      !this.client.appManager.isUnloading &&
      !item.stopped &&
      !isWaitingForNetwork &&
      !this.retryTimers.has(item.requestId) &&
      !this.answeredRequests.has(item.requestId) &&
      !isRunning
    );
  };

  /**
   * Method used to flush the queue requests
   */
  flushQueue = async (queryKey: string) => {
    const queue = this.readQueue(queryKey);
    const requests = queue?.requests;
    const runningRequests = this.runningRequests.get(queryKey);
    const queueItem = requests?.find((request) => !request.stopped);

    const isStopped = !!queue?.stopped;
    const isConcurrent = !queueItem?.request.queued;
    const isInactive = !runningRequests?.length;

    // When there are no requests to flush, when its stopped, there is running request
    // or there is no request to trigger - we don't want to perform actions
    if (isStopped || !requests || !queueItem) {
      if (this.client.debug) {
        const isOffline = !this.client.appManager.isOnline;
        this.logger.debug({
          title: "Skipping queue trigger",
          type: "system",
          extra: { isStopped, isOffline, isEmpty: !queueItem },
        });
      }
    } else if (isConcurrent) {
      if (requests.length === 1) {
        // The usual queue of one request - nothing to collect
        if (this.canPerformRequest(queueItem, this.hasRunningRequest(queryKey, queueItem.requestId))) {
          this.performRequest(queueItem);
        }
        return;
      }
      // Collected once - looking for every request in the list of the running ones gets slow with a long queue
      const runningIds = new Set(runningRequests?.map((running) => running.requestId));
      requests.forEach((element) => {
        if (this.canPerformRequest(element, runningIds.has(element.requestId))) {
          runningIds.add(element.requestId);
          this.performRequest(element);
        }
      });
    }
    // One by one - the first request holds the queue also while it waits for its retry or for the network
    else if (isInactive && this.canPerformRequest(queueItem, false)) {
      await this.performRequest(queueItem);
      this.flushQueue(queryKey);
    }
  };

  /**
   * Flush all available requests from all queues
   */
  flush = async () => {
    const keys = this.getQueuesKeys();

    // eslint-disable-next-line no-restricted-syntax
    for (const key of keys) {
      const storageItem = this.getQueue(key);

      if (storageItem) {
        this.flushQueue(key);
      }
    }
  };

  /**
   * Clear all running requests and storage
   */
  clear = () => {
    clearTimeout(this.startTimer);
    this.startTimer = undefined;
    const keys = this.getQueuesKeys();
    // Running requests are canceled and report it on their own, the waiting ones are reported as removed
    const removed = keys.map((queryKey) => ({
      items: this.getQueue(queryKey).requests,
      answeredIds: this.getRunningRequests(queryKey).map((running) => running.requestId),
    }));
    keys.forEach((queryKey) => this.cancelRunningRequests(queryKey));

    [...this.runningRequests.keys()].forEach((queryKey) => this.setRunningRequests(queryKey, []));
    this.runningRequests.clear();
    this.cachedOrder.clear();
    this.storage.clear();
    removed.forEach(({ items, answeredIds }) => this.emitRemovedItems(items, answeredIds));
    this.client.triggerPlugins("onDispatcherCleared", { dispatcher: this });
  };

  /**
   * Cancels the queued requests of an abort - waiting for a retry, the network or their turn. Requests in flight are
   * aborted by their controllers, and paused requests and queues are left alone. Each one ends like an aborted
   * request: a canceled response with an `AbortError`, then it leaves the queue.
   */
  private abortQueuedRequests = ({ abortKey, requestId, reason }: RequestAbortTargetType) => {
    this.getQueuesKeys().forEach((queryKey) => {
      const queue = this.readQueue(queryKey);
      if (!queue || queue.stopped) {
        return;
      }
      queue.requests
        .filter(
          (item) =>
            !item.stopped &&
            (requestId === undefined || item.requestId === requestId) &&
            (abortKey === undefined || scopeKey(item.request.abortKey, item.request.scope) === abortKey) &&
            !this.hasRunningRequest(queryKey, item.requestId),
        )
        .forEach((item) => this.abortQueuedRequest(queryKey, item, reason));
    });
  };

  private abortQueuedRequest = (queryKey: string, item: ResolvedQueueItemType, reason: unknown) => {
    const { request, requestId } = item;
    const { requestManager, adapter, cache } = this.client;
    const abortKey = scopeKey(request.abortKey, request.scope);
    const timestamp = Date.now();
    this.cancelRetry(requestId);

    const response: RequestResponseType<RequestInstance> = {
      data: null,
      error: adapter.unstable_internalErrorMapping(getErrorMessage("abort", reason)),
      status: adapter.systemErrorStatus,
      success: false,
      extra: adapter.systemErrorExtra,
      requestTimestamp: timestamp,
      responseTimestamp: timestamp,
    };
    const details: ResponseEventDetailsType = {
      isCanceled: true,
      isOffline: false,
      retries: item.retries,
      willRetry: false,
      isFinal: true,
      addedTimestamp: item.timestamp,
      triggerTimestamp: timestamp,
      requestTimestamp: timestamp,
      responseTimestamp: timestamp,
    };
    this.logger.debug({ title: "Aborting queued request", type: "system", extra: { request, requestId, reason } });

    requestManager.events.emitAbort(reason === undefined ? { request, requestId } : { request, requestId, reason });
    // Answered like an aborted request in flight - its callers and hooks settle with the canceled response
    requestManager.events.emitResponse({ request, requestId, response, details });
    cache.set(request, { ...response, ...details });
    this.delete(queryKey, requestId, abortKey);
    requestManager.events.emitLoading({
      request,
      requestId,
      loading: false,
      isRetry: !!item.retries,
      isOffline: false,
    });
  };

  /**
   * Sends the requests waiting for their retry timer right away. They keep the number of used attempts, so the
   * number of attempts does not change - only the wait ends early. Paused requests and queues wait for their start.
   */
  runWaitingRetries = () => {
    if (!this.retryTimers.size) {
      return;
    }
    this.getQueuesKeys().forEach((queryKey) => {
      const queue = this.readQueue(queryKey);
      const waiting = queue?.requests.filter((item) => this.retryTimers.has(item.requestId)) ?? [];
      if (!queue || queue.stopped || !waiting.length) {
        return;
      }
      waiting.forEach((item) => {
        if (!item.stopped) {
          this.cancelRetry(item.requestId);
        }
      });
      this.flushQueue(queryKey);
    });
  };

  /**
   * Drop the scheduled retry of the request
   */
  private cancelRetry = (requestId: string) => {
    const timer = this.retryTimers.get(requestId);
    if (timer === undefined) {
      return false;
    }

    clearTimeout(timer);
    return this.retryTimers.delete(requestId);
  };

  // *********************************************************************
  // *********************************************************************
  // Requests
  // *********************************************************************
  // *********************************************************************

  /**
   * Start particular request
   */
  startRequest = (queryKey: string, requestId: string) => {
    // Change status to running
    const queue = this.getQueue(queryKey);
    const request = queue.requests.find((element) => element.requestId === requestId);

    // Start the queue when its stopped
    if (request) {
      request.stopped = false;
      this.setQueue(queryKey, queue);
      this.flushQueue(queryKey);
      this.events.emitQueueStatusChanged(queue);
    }
  };

  /**
   * Stop particular request
   */
  stopRequest = (queryKey: string, requestId: string) => {
    // Change state to stopped
    const queue = this.getQueue(queryKey);
    const request = queue.requests.find((element) => element.requestId === requestId);

    if (request) {
      request.stopped = true;
      this.setQueue(queryKey, queue);

      // Cancel running requests
      this.cancelRunningRequest(queryKey, requestId);
      this.events.emitQueueStatusChanged(queue);
    }
  };

  /**
   * Get currently running requests from all queryKeys
   */
  getAllRunningRequests = () => {
    return [...this.runningRequests.values()].flat();
  };

  /**
   * Get currently running requests
   */
  getRunningRequests = (queryKey: string) => {
    return this.runningRequests.get(queryKey) || [];
  };

  /**
   * Get running request by id
   */
  getRunningRequest = (queryKey: string, requestId: string) => {
    const runningRequests = this.getRunningRequests(queryKey);
    return runningRequests.find((req) => req.requestId === requestId);
  };

  /**
   * Single place for changing the running requests - notifies about the change
   */
  private setRunningRequests = (queryKey: string, runningRequests: RunningRequestValueType[]) => {
    const previousRequests = this.runningRequests.get(queryKey);
    if (runningRequests.length > 0) {
      this.runningRequests.set(queryKey, runningRequests);
    } else if (previousRequests) {
      // Do not keep an empty list for every queryKey that was ever used
      this.runningRequests.delete(queryKey);
    }
    const previousLength = previousRequests ? previousRequests.length : 0;
    if (previousLength !== runningRequests.length || previousRequests?.some((req, i) => req !== runningRequests[i])) {
      this.events.emitRunningRequestsChanged({ queryKey, runningRequests });
    }
  };

  /**
   * Add request to the running requests list
   */
  addRunningRequest = (queryKey: string, requestId: string, request: RequestInstance): RunningRequestValueType => {
    const newRunningRequest = { requestId, request, timestamp: Date.now() };
    const runningRequests = this.runningRequests.get(queryKey);
    this.setRunningRequests(queryKey, runningRequests ? [...runningRequests, newRunningRequest] : [newRunningRequest]);
    return newRunningRequest;
  };

  /**
   * Get the value based on the currently running requests
   */
  hasRunningRequests = (queryKey: string) => {
    return this.getRunningRequests(queryKey).length > 0;
  };

  /**
   * Check if request is currently processing
   */
  hasRunningRequest = (queryKey: string, requestId: string) => {
    const runningRequests = this.runningRequests.get(queryKey);
    if (!runningRequests) {
      return false;
    }
    for (let index = 0; index < runningRequests.length; index += 1) {
      if (runningRequests[index].requestId === requestId) {
        return true;
      }
    }
    return false;
  };

  /**
   * Cancel all started requests, but do NOT remove it from main storage
   */
  cancelRunningRequests = (queryKey: string) => {
    this.runningRequests.get(queryKey)?.forEach((req) => {
      const ak = scopeKey(req.request.abortKey, req.request.scope);
      this.client.requestManager.useAbortController(ak, req.requestId);
    });
    this.deleteRunningRequests(queryKey);
  };
  /**
   * Cancel started request, but do NOT remove it from main storage
   */
  cancelRunningRequest = (queryKey: string, requestId: string) => {
    const requests = this.getRunningRequests(queryKey).filter((request) => {
      if (request.requestId === requestId) {
        const ak = scopeKey(request.request.abortKey, request.request.scope);
        this.client.requestManager.useAbortController(ak, request.requestId);
        return false;
      }
      return true;
    });

    this.setRunningRequests(queryKey, requests);
  };

  /**
   * Delete all started requests, but do NOT clear it from queue and do NOT cancel them
   */
  deleteRunningRequests = (queryKey: string) => {
    this.setRunningRequests(queryKey, []);
  };

  /**
   * Delete request by id, but do NOT clear it from queue and do NOT cancel them
   */
  deleteRunningRequest = (queryKey: string, requestId: string) => {
    const runningRequests = this.runningRequests.get(queryKey);
    // Nothing runs for the key - nothing changes and nothing is announced
    if (!runningRequests) {
      return;
    }
    this.setRunningRequests(
      queryKey,
      runningRequests.filter((req) => req.requestId !== requestId),
    );
  };

  /**
   * Get count of requests from the same queryKey
   */
  getQueueRequestCount = (queryKey: string) => {
    return this.requestCount.get(queryKey) || 0;
  };

  /**
   * Add request count to the queryKey
   */
  incrementQueueRequestCount = (queryKey: string) => {
    const count = this.requestCount.get(queryKey) || 0;
    this.requestCount.set(queryKey, count + 1);
  };

  /**
   * Create storage element from request
   */
  // eslint-disable-next-line class-methods-use-this
  createStorageItem = <R extends RequestInstance>(request: R): ResolvedQueueItemType<R> => {
    const requestId = this.client.unstable_requestIdMapper(request);
    return {
      requestId,
      timestamp: Date.now(),
      request,
      retries: 0,
      stopped: false,
      resolved: false,
    };
  };

  /**
   * Whether anything is going to hear about a call which joins the given request. The events by the id of the joining
   * call can be listened for only when the client creates predictable ids, so with a custom id mapper it is always
   * true. The observers of the emitter (devtools) and the debug logs get every joining call as well.
   */
  private getIsDeduplicationObserved = (joinedRequest: RequestInstance) => {
    const { emitter } = this.client.requestManager;

    return (
      this.client.debug ||
      this.client.unstable_requestIdMapper !== getUniqueRequestId ||
      emitter.emitCallbacks.length > 0 ||
      (canHaveRequestListeners(emitter, groups.deduplicated) &&
        emitter.listenerCount(getRequestDeduplicatedKey()) > 0) ||
      (canHaveRequestListeners(emitter, groups.deduplicatedByCache) &&
        emitter.listenerCount(getRequestDeduplicatedByCacheKey(joinedRequest.cacheKey)) > 0) ||
      (canHaveRequestListeners(emitter, groups.deduplicatedByQuery) &&
        emitter.listenerCount(getRequestDeduplicatedByQueryKey(joinedRequest.queryKey)) > 0)
    );
  };

  /**
   * Whether a call of `send()` can be answered by a request in flight without `add` being called for it: something
   * is running, and `add` is the one of the dispatcher.
   * @internal
   */
  unstable_hasJoinableRequests = (): boolean => {
    return this.runningRequests.size > 0 && this.add === this.ownAdd;
  };

  /**
   * The id of the request in flight which `add` would deduplicate a request with this queue key into, when it
   * would do nothing else for it: nobody is told about the joining call. `undefined` otherwise.
   * @internal
   */
  unstable_getJoinedRequestId = (queryKey: string, request: RequestInstance): string | undefined => {
    if (!this.unstable_hasJoinableRequests()) {
      return undefined;
    }
    const stored = this.readQueue(queryKey);
    const latestRequest: ResolvedQueueItemType | undefined = stored?.requests[stored.requests.length - 1];

    if (
      latestRequest &&
      getRequestType(request, latestRequest) === DispatcherMode.DEDUPLICATED &&
      !this.getIsDeduplicationObserved(latestRequest.request)
    ) {
      return latestRequest.requestId;
    }
    return undefined;
  };

  // *********************************************************************
  // *********************************************************************
  // Dispatching
  // *********************************************************************
  // *********************************************************************

  /**
   * Add request to the dispatcher handler
   */
  add = (request: RequestInstance) => {
    const queryKey = scopeKey(request.queryKey, request.scope);

    const stored = this.readQueue(queryKey);
    const latestRequest: ResolvedQueueItemType | undefined = stored?.requests[stored.requests.length - 1];
    const requestType = getRequestType(request, latestRequest);

    // A call which joins a request in flight gets the id of that request. Nothing is stored for it - its own id
    // exists for the deduplication events and the logs, so it is created only when one of them is going to use it.
    if (requestType === DispatcherMode.DEDUPLICATED && latestRequest) {
      if (this.getIsDeduplicationObserved(latestRequest.request)) {
        const requestId = this.client.unstable_requestIdMapper(request);
        this.logger.debug({
          title: "Adding request to queue",
          type: "system",
          extra: { requestType, request, requestId },
        });
        this.client.requestManager.events.emitDeduplicated({
          request: latestRequest.request,
          requestId,
          deduplicatedRequest: request,
        });
      }
      // Return the running requestId to fulfill the events
      return latestRequest.requestId;
    }

    // Create dump of the request to allow storing it in localStorage, AsyncStorage or any other
    // This way we don't save the Class but the instruction of the request to be done
    const storageItem = this.createStorageItem(request);
    const { requestId } = storageItem;

    this.logger.debug({ title: "Adding request to queue", type: "system", extra: { requestType, request, requestId } });

    switch (requestType) {
      case DispatcherMode.ONE_BY_ONE: {
        // Requests will go one by one
        this.addQueueItem(queryKey, storageItem);
        this.flushQueue(queryKey);
        return requestId;
      }
      case DispatcherMode.PREVIOUS_CANCELED: {
        // Cancel all previous on-going requests
        const canceledIds = this.getRunningRequests(queryKey).map((running) => running.requestId);
        this.cancelRunningRequests(queryKey);
        this.removeQueueItems(queryKey, canceledIds);
        this.addQueueItem(queryKey, storageItem);
        this.flushQueue(queryKey);
        return requestId;
      }
      default: {
        this.addQueueItem(queryKey, storageItem);
        this.flushQueue(queryKey);
        return requestId;
      }
    }
  };

  /**
   * Delete from the storage and cancel request
   */
  delete = (queryKey: string, requestId: string, abortKey: string) => {
    this.logger.debug({ title: "Deleting request", type: "system", extra: { queryKey, requestId, abortKey } });
    const stored = this.readQueue(queryKey);
    const queueItem = stored?.requests.find((req) => req.requestId === requestId);

    if (!stored || !queueItem) {
      return;
    }

    // A new queue for every change - the stored one is read without copying, so it has to stay as it is
    const queue: ResolvedQueueDataType<RequestInstance> = {
      ...stored,
      requests: stored.requests.length === 1 ? [] : stored.requests.filter((req) => req.requestId !== requestId),
    };
    // A drained queue is not kept in memory for every key ever used - reading it gives the same empty queue. A stopped
    // one stays, and a storage given to the dispatcher (a persistent one) gets every change written, the empty queue too.
    if (
      queue.requests.length === 0 &&
      !queue.stopped &&
      this.storage === this.ownStorage &&
      !this.options?.lazyStorage
    ) {
      this.storage.delete(queryKey);
    } else {
      this.storage.set(queryKey, queue);
    }
    this.cancelRetry(requestId);

    // Clean controllers
    if (this.hasRunningRequest(queryKey, requestId)) {
      this.deleteRunningRequest(queryKey, requestId);
      this.client.requestManager.useAbortController(abortKey, requestId);
    }

    // Emit Queue Changes
    this.client.triggerPlugins("onDispatcherItemDeleted", { queue, dispatcher: this, queueItem });
    this.events.emitQueueChanged(queue);
    this.client.requestManager.events.emitRemove({
      requestId,
      request: queueItem.request,
      resolved: queueItem.resolved,
    });

    if (queue.requests.length === 0) {
      this.client.triggerPlugins("onDispatcherQueueDrained", { queue, dispatcher: this });
      this.events.emitDrained(queue);
    }

    return queue;
  };

  /**
   * Save the number of used attempts on the queued request
   */
  private setQueueItemRetries = (queryKey: string, requestId: string, retries: number) => {
    const queue = this.readQueue(queryKey);
    const queueItem = queue?.requests.find((item) => item.requestId === requestId);

    if (queue && queueItem) {
      queueItem.retries = retries;
      this.storage.set(queryKey, queue);
    }
  };

  /**
   * The `retryOnError` callback belongs to the user - when it throws, the request is not retried
   */
  /**
   * Whether the request leaves the queue after its response. Mirrors the branches of `performRequest`: a canceled
   * request stays only when it was paused, an unload keeps it for the next start, a failure while offline keeps the
   * `offline` requests, and a failure with a retry scheduled keeps it too.
   */
  private getIsFinalResponse = ({
    queryKey,
    requestId,
    response,
    isCanceled,
    isUnloadFailure,
    isOffline,
    willRetry,
  }: {
    queryKey: string;
    requestId: string;
    response: RequestResponseType<any>;
    isCanceled: boolean;
    isUnloadFailure: boolean;
    isOffline: boolean;
    willRetry: boolean;
  }) => {
    const queue = this.readQueue(queryKey);
    const queueItem = queue?.requests.find((item) => item.requestId === requestId);
    if (isCanceled) {
      return !queue?.stopped && !queueItem?.stopped;
    }
    if (isUnloadFailure) {
      return false;
    }
    if (!response.success && isOffline) {
      return !queueItem?.request.offline;
    }
    return !willRetry;
  };

  /**
   * The function form of `retry` decides for each failure. It belongs to the user - when it throws, the request is
   * not retried. The number form was checked before the request was sent.
   */
  private getShouldRetry = (request: RequestInstance, attempt: number, response: RequestResponseType<any>) => {
    const { retry } = request;
    if (typeof retry !== "function") {
      return true;
    }
    try {
      return !!retry({ attempt, response });
    } catch (error) {
      this.logger.error({ title: "The retry callback failed", type: "system", extra: { error, request } });
      return false;
    }
  };

  private getShouldRetryOnError = (request: RequestInstance, response: RequestResponseType<any>) => {
    if (!request.retryOnError) {
      return true;
    }
    try {
      return !!request.retryOnError(response);
    } catch (error) {
      this.logger.error({ title: "The retryOnError callback failed", type: "system", extra: { error, request } });
      return false;
    }
  };

  /**
   * Delay of the next attempt from the `retryTime` of the request. The function form belongs to the user - when it
   * throws, the request is not retried (`null`). Anything but a positive finite delay retries right away.
   */
  private getRetryDelay = (request: RequestInstance, attempt: number, response: RequestResponseType<any>) => {
    const { retryTime } = request;
    let delay: unknown = retryTime;
    if (typeof retryTime === "function") {
      try {
        delay = retryTime({ attempt, response });
      } catch (error) {
        this.logger.error({ title: "The retryTime callback failed", type: "system", extra: { error, request } });
        return null;
      }
    }
    return typeof delay === "number" && Number.isFinite(delay) && delay > 0 ? delay : 0;
  };

  /**
   * Request can run for some time, once it's done, we have to check if it's successful or if it was aborted
   * It can be different once the previous call was set as cancelled and removed from queue before this request got resolved
   */
  performRequest = async (storageItem: ResolvedQueueItemType) => {
    const { request, requestId } = storageItem;
    this.logger.debug({ title: "Performing request", type: "system", extra: { request, requestId } });

    const { retry, queryKey: rawQueryKey, abortKey: rawAbortKey, offline, scope } = request;
    const queryKey = scopeKey(rawQueryKey, scope);
    const abortKey = scopeKey(rawAbortKey, scope);
    const { adapter, requestManager, cache, appManager } = this.client;

    const canRetry = canRetryRequest(storageItem.retries, retry);
    // When offline not perform any request
    const isOffline = !appManager.isOnline && offline;
    // When request with this id was triggered again
    const isAlreadyRunning = this.hasRunningRequest(queryKey, requestId);
    const isStopped = storageItem.stopped;

    if (isOffline || isAlreadyRunning || isStopped) {
      return this.logger.warning({
        title: "Unable to perform request",
        type: "system",
        extra: { isOffline, isAlreadyRunning, isStopped },
      });
    }

    // Additionally keep the running request to possibly abort it later
    const runningRequest = this.addRunningRequest(queryKey, requestId, request);
    this.sentCount += 1;
    const sentOrder = this.sentCount;

    // Propagate the loading to all connected hooks
    requestManager.events.emitLoading({
      request,
      requestId,
      loading: true,
      isRetry: !!storageItem.retries,
      isOffline,
    });

    // Trigger Request
    this.incrementQueueRequestCount(queryKey);
    // Listen for aborting
    requestManager.addAbortController(abortKey, requestId);

    this.pendingResponses += 1;
    let response: RequestResponseType<any>;
    try {
      response = await adapter.fetch(request, requestId);
    } finally {
      this.pendingResponses -= 1;
    }

    // TODO: improve this
    // eslint-disable-next-line no-param-reassign
    storageItem.resolved = true;
    // Read before the controller is dropped - adapters may map the abort error into any shape (GraphQL uses arrays)
    const isAbortedByUser = requestManager.isCanceled(abortKey, requestId);
    // Stop listening for aborting
    requestManager.removeAbortController(abortKey, requestId);
    // Do not continue the request handling when it got stopped and request was unsuccessful
    // Or when the request was aborted/canceled
    const isOfflineResponseStatus = !appManager.isOnline;
    // If there is no running request with this id, it means it was cancelled and removed during send. An abort is
    // recognized by its controller only - an error that only copies the abort message is a failure like any other.
    const isCanceled = !this.hasRunningRequest(queryKey, requestId) || isAbortedByUser;
    // The browser cancels the requests of an unloading page - the failure says nothing about the request itself
    const isUnloadFailure = !response.success && appManager.isUnloading;

    // Remove running request, must be called after isCancelled
    this.deleteRunningRequest(queryKey, requestId);

    // The request is no longer running, but it stays in the queue until its response is handled below. Listeners
    // of the response can add requests to this queue - flushing it must not send the answered request again.
    this.answeredRequests.add(requestId);
    try {
      // A request removed from the queue while it was running (cleared queue) has nothing left to retry
      const isQueued = !!this.getRequest(queryKey, requestId);
      const canRetryResponse =
        !response.success && canRetry && isQueued && !isCanceled && !isOfflineResponseStatus && !isUnloadFailure;
      const retryDelay =
        canRetryResponse &&
        this.getShouldRetry(request, storageItem.retries, response) &&
        this.getShouldRetryOnError(request, response)
          ? this.getRetryDelay(request, storageItem.retries, response)
          : null;
      const willRetry = retryDelay !== null;
      // Whether the request leaves the queue after this response - the branches below decide it the same way
      const isFinal = this.getIsFinalResponse({
        queryKey,
        requestId,
        response,
        isCanceled,
        isUnloadFailure,
        isOffline: isOfflineResponseStatus,
        willRetry,
      });

      const requestDetails: ResponseEventDetailsType = {
        isCanceled,
        isOffline: isOfflineResponseStatus,
        retries: storageItem.retries,
        willRetry,
        isFinal,
        addedTimestamp: storageItem.timestamp,
        triggerTimestamp: runningRequest.timestamp,
        requestTimestamp: response.requestTimestamp,
        responseTimestamp: response.responseTimestamp,
      };

      // A throwing listener must not leave the request in the queue forever (and block all the queued ones behind it)
      const notify = (callback: VoidFunction) => {
        try {
          callback();
        } catch (error) {
          this.logger.error({
            title: "Response listener failed",
            type: "system",
            extra: { error, request, requestId },
          });
          throwOutsideLifecycle(error);
        }
      };

      // Global response emitter to handle request execution
      notify(() => requestManager.events.emitResponse({ request, requestId, response, details: requestDetails }));
      if (isFinal && !response.success && !isCanceled) {
        notify(() =>
          requestManager.events.emitRequestFailed({ request, requestId, response, details: requestDetails }),
        );
      }

      // Turn off loading
      notify(() =>
        requestManager.events.emitLoading({
          request,
          requestId,
          loading: false,
          isRetry: !!storageItem.retries,
          isOffline,
        }),
      );

      // Requests of one cache key can answer in another order than they were sent. Once the data of a request is in
      // the cache, a response of a request sent before it is outdated - it must not replace that data.
      const storageKey = scopeKey(request.cacheKey, scope);
      const isOutdated = (this.cachedOrder.get(storageKey) ?? 0) > sentOrder;
      // A pending optimistic change on the key makes the response stale - the refresh after it supplies current data.
      // Always checked, so a fetch marked as stale is released even when its response is skipped for another reason.
      let isStaleOptimistic = false;
      notify(() => {
        isStaleOptimistic = isStaleOptimisticResponse(this.client, request, requestId);
      });

      if (isOutdated) {
        this.logger.debug({
          title: "Response of a request sent before the cached one, skipping the cache",
          type: "system",
          extra: { requestId, request, response },
        });
      } else if (isStaleOptimistic) {
        this.logger.debug({
          title: "Response started before a pending optimistic change settled, skipping the cache",
          type: "system",
          extra: { requestId, request, response },
        });
      } else {
        if (response.success) {
          this.cachedOrder.set(storageKey, sentOrder);
        }
        // Cache event to emit the data inside and store it
        notify(() => cache.set(request, { ...response, ...requestDetails }));
      }
      this.logger.debug({
        title: "Dispatcher processing response",
        type: "system",
        extra: { requestId, request, response, details: requestDetails },
      });

      // On cancelled
      if (isCanceled) {
        const queue = this.readQueue(queryKey);
        const queueItem = queue?.requests.find((req) => req.requestId === requestId);

        // do not remove cancelled request as it may be result of manual queue pause
        // if abort was done without stop action we can remove request
        if (!queue?.stopped && !queueItem?.stopped) {
          this.logger.debug({ title: "Request paused", type: "system", extra: { response, requestDetails, request } });
          return this.delete(queryKey, requestId, abortKey);
        }
        return this.logger.debug({
          title: "Request canceled",
          type: "system",
          extra: { response, requestDetails, request },
        });
      }
      // On page unload - the request stays in the queue, a persistent storage sends it again on the next start
      if (isUnloadFailure) {
        return this.logger.debug({
          title: "Page is unloading, keeping the request for the next start",
          type: "system",
          extra: { response, requestDetails, request },
        });
      }
      // On offline
      if (!response.success && isOfflineResponseStatus) {
        // if we don't want to keep offline request - just delete them
        if (!offline) {
          this.logger.warning({
            title: "Removing non-offline request",
            type: "system",
            extra: { response, requestDetails, request },
          });
          return this.delete(queryKey, requestId, abortKey);
        }
        // do not remove request from store as we want to re-send it later
        return this.logger.debug({
          title: "Awaiting for network restoration",
          type: "system",
          extra: { response, requestDetails, request },
        });
      }
      // On success
      if (response.success) {
        this.delete(queryKey, requestId, abortKey);
        return this.logger.debug({
          title: "Successful response, removing request from queue.",
          type: "system",
          extra: {
            response,
            requestDetails,
            request,
          },
        });
      }
      // On retry
      if (willRetry) {
        this.logger.debug({ title: "Waiting for retry", type: "system", extra: { response, requestDetails, request } });
        const retries = storageItem.retries + 1;
        // The attempts are counted on the queued item - whatever sends it next (the timer below, a new request
        // flushing the queue, the network coming back, the queue being started) continues from this number
        this.setQueueItemRetries(queryKey, requestId, retries);
        // Only the latest failure schedules the retry
        this.cancelRetry(requestId);
        // Perform retry once request is failed
        const retryTimer = setTimeout(async () => {
          this.retryTimers.delete(requestId);
          const queueItem = this.getRequest(queryKey, requestId);

          // Dispatcher methods cancel this timer, so the item was taken directly from the storage and nobody announced it
          if (!queueItem) {
            this.logger.debug({
              title: "Request no longer in queue, skipping retry",
              type: "request",
              extra: { response, requestDetails, request, requestId },
            });
            requestManager.events.emitRemove({ requestId, request, resolved: storageItem.resolved });
            return;
          }
          // Stopped while waiting - it will be sent again when the request gets started
          if (queueItem.stopped) {
            return;
          }

          this.logger.warning({
            title: "Error response, performing retry",
            type: "request",
            extra: { response, requestDetails, request, requestId },
          });
          await this.performRequest({
            ...storageItem,
            retries,
          });
          // Let the queue go on when it was held by this request
          this.flushQueue(queryKey);
        }, retryDelay);
        this.retryTimers.set(requestId, retryTimer);
        // Announced once the retry is scheduled - listeners see the request waiting for it
        notify(() =>
          requestManager.events.emitRetry({
            request,
            requestId,
            response,
            details: requestDetails,
            retry: retries,
            delay: retryDelay,
          }),
        );
      } else {
        if (request.retry) {
          this.logger.error({
            title: "All retries have been used. Removing request from queue.",
            type: "request",
            extra: { response, requestDetails, request, requestId },
          });
        }
        this.delete(queryKey, requestId, abortKey);
      }
    } finally {
      this.answeredRequests.delete(requestId);
      // No response is on its way - none can be older than the cached data
      if (this.pendingResponses === 0 && this.cachedOrder.size > 0) {
        this.cachedOrder.clear();
      }
      // A request which stays in the queue was skipped by the flushes made from its listeners - for example
      // the one of the network coming back - so it gets its chance now
      if (this.getRequest(queryKey, requestId)) {
        this.flushQueue(queryKey);
      }
    }
  };
}
