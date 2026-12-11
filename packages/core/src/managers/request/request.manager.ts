import type { RequestAbortTargetType } from "managers";
import { getRequestEventGroup, getRequestManagerEvents } from "managers";
import { EventEmitter } from "utils";

/**
 * **Request Manager** is used to emit `request lifecycle events` like - request start, request end, upload and download progress.
 * It is also the place of `request aborting` system, here we store all the keys and controllers that are isolated for each client instance.
 */
export class RequestManager {
  /** Counts the listeners of every kind of event, so an event nothing listens for is not built at all */
  emitter = new EventEmitter({ getGroup: getRequestEventGroup });
  events = getRequestManagerEvents(this.emitter);

  constructor() {
    this.emitter?.setMaxListeners(1000);
  }

  abortControllers = new Map<string, Map<string, AbortController>>();
  /** Controllers aborted through this manager, i.e. by the user and not by an adapter's own timeout */
  private canceledControllers = new WeakSet<AbortController>();
  /** The reasons given to the aborts, kept apart from `signal.reason`, which is a DOMException when none was given */
  private abortReasons = new WeakMap<AbortController, unknown>();
  /** The dispatchers, which cancel the matching requests that are not in flight - waiting for a retry, the network or their turn */
  private waitingAbortHandlers = new Set<(target: RequestAbortTargetType) => void>();

  /**
   * Called on every abort through `abortByKey`, `abortByRequestId` and `abortAll`, after the requests in flight were
   * aborted. The dispatchers cancel the queued requests of the target with it.
   * @internal
   */
  unstable_onAbortWaiting = (handler: (target: RequestAbortTargetType) => void) => {
    this.waitingAbortHandlers.add(handler);
    return () => {
      this.waitingAbortHandlers.delete(handler);
    };
  };

  private abortWaiting = (target: RequestAbortTargetType) => {
    this.waitingAbortHandlers.forEach((handler) => handler(target));
  };

  addAbortController = (abortKey: string, requestId: string) => {
    let abortGroup = this.abortControllers.get(abortKey);
    if (!abortGroup) {
      const newAbortGroup = new Map();
      abortGroup = newAbortGroup;
      this.abortControllers.set(abortKey, newAbortGroup);
    }

    const abortController = abortGroup.get(requestId);
    if (!abortController || abortController.signal.aborted) {
      abortGroup.set(requestId, new AbortController());
    }
  };

  getAbortController = (abortKey: string, requestId: string) => {
    return this.abortControllers.get(abortKey)?.get(requestId);
  };

  removeAbortController = (abortKey: string, requestId: string) => {
    const abortGroup = this.abortControllers.get(abortKey);
    abortGroup?.delete(requestId);

    // Do not keep an empty group for every abortKey (and every scope) that was ever used
    if (abortGroup?.size === 0) {
      this.abortControllers.delete(abortKey);
    }
  };

  // Aborting

  /** Aborts the controller of a request in flight. Queued requests are not touched - see `abortByRequestId`. */
  useAbortController = (abortKey: string, requestId: string, reason?: unknown) => {
    const controller = this.abortControllers.get(abortKey)?.get(requestId);
    if (controller) {
      this.canceledControllers.add(controller);
      if (reason !== undefined) {
        this.abortReasons.set(controller, reason);
      }
      controller.abort(reason);
    }
  };

  /** The reason given to the abort of the request, `undefined` when none was given or it was not aborted */
  getAbortReason = (abortKey: string, requestId: string): unknown => {
    const controller = this.abortControllers.get(abortKey)?.get(requestId);
    return controller ? this.abortReasons.get(controller) : undefined;
  };

  /**
   * Whether the request was aborted on purpose (`request.abort()`, `abortByKey`...). Tells canceled requests apart
   * from failed ones whatever shape the adapter gives its errors.
   */
  isCanceled = (abortKey: string, requestId: string) => {
    const controller = this.abortControllers.get(abortKey)?.get(requestId);
    return !!controller && this.canceledControllers.has(controller);
  };

  /**
   * Aborts the requests of the abort key: those in flight, and the queued ones waiting for a retry, the network or
   * their turn - they are not sent anymore. Each resolves with an `AbortError` whose `cause` is the `reason`.
   */
  abortByKey = (abortKey: string, reason?: unknown) => {
    const controllers = this.abortControllers.get(abortKey);

    if (controllers) {
      const entries = [...controllers.entries()];
      entries.forEach(([key]) => {
        this.useAbortController(abortKey, key, reason);
      });
    }
    this.abortWaiting({ abortKey, reason });
  };

  /** Aborts one request, in flight or queued, the way `abortByKey` does */
  abortByRequestId = (abortKey: string, requestId: string, reason?: unknown) => {
    this.useAbortController(abortKey, requestId, reason);
    this.abortWaiting({ abortKey, requestId, reason });
  };

  /** Aborts every request, in flight or queued, the way `abortByKey` does */
  abortAll = (reason?: unknown) => {
    const entries = [...this.abortControllers.entries()];
    entries.forEach(([abortKey, value]) => {
      const controllers = [...value.entries()];
      controllers.forEach(([requestId]) => {
        this.useAbortController(abortKey, requestId, reason);
      });
    });
    this.abortWaiting({ reason });
  };
}
