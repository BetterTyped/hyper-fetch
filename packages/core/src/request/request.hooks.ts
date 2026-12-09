import type {
  RequestEventType,
  RequestProgressEventType,
  RequestResponseEventType,
  RequestRetryEventType,
} from "managers";

import type { RequestInstance } from "./request.types";

type HookName =
  | "onBeforeSent"
  | "onRequestStart"
  | "onResponseStart"
  | "onUploadProgress"
  | "onDownloadProgress"
  | "onResponse"
  | "onRetry"
  | "onRemove";

export interface RequestHooks<R extends RequestInstance> {
  onBeforeSent: (cb: (eventData: RequestEventType<R>) => void) => () => void;
  onRequestStart: (cb: (eventData: RequestEventType<R>) => void) => () => void;
  onResponseStart: (cb: (eventData: RequestEventType<R>) => void) => () => void;
  onUploadProgress: (cb: (eventData: RequestProgressEventType<R>) => void) => () => void;
  onDownloadProgress: (cb: (eventData: RequestProgressEventType<R>) => void) => () => void;
  onResponse: (cb: (eventData: RequestResponseEventType<R>) => void) => () => void;
  /** Called when a failed attempt of a `send()` schedules a retry, with the `retry` number and its `delay` */
  onRetry: (cb: (eventData: RequestRetryEventType<R>) => void) => () => void;
  onRemove: (cb: (eventData: RequestEventType<R>) => void) => () => void;
  /** @internal Invoke all registered listeners for a given hook */
  __emit: (name: HookName, data: any) => void;
  /** @internal Tell if a hook has any listener - a call subscribes only to the events somebody listens for */
  __has: (name: HookName) => boolean;
  /** @internal Tell if any hook has a listener - a clone copies the hooks only when there is something to copy */
  __hasAny: () => boolean;
  /** @internal Get a snapshot of all registered listeners (used by clone) */
  __snapshot: () => Record<HookName, ((...args: any[]) => void)[]>;
}

const HOOK_NAMES: HookName[] = [
  "onBeforeSent",
  "onRequestStart",
  "onResponseStart",
  "onUploadProgress",
  "onDownloadProgress",
  "onResponse",
  "onRetry",
  "onRemove",
];

export function createRequestHooks<R extends RequestInstance>(
  initial?: Record<HookName, ((...args: any[]) => void)[]>,
): RequestHooks<R> {
  type Listener = (...args: any[]) => void;
  // A request is created by every setter and every send(), mostly to never get a listener - the list of a hook is
  // made by its first listener
  let listeners: Partial<Record<HookName, Listener[]>> | undefined;

  if (initial) {
    listeners = {};
    for (const name of HOOK_NAMES) {
      if (initial[name].length) {
        listeners[name] = [...initial[name]];
      }
    }
  }

  const subscribe = (name: HookName) => {
    return (cb: Listener) => {
      listeners ??= {};
      const list = (listeners[name] ??= []);
      list.push(cb);
      return () => {
        const idx = list.indexOf(cb);
        if (idx !== -1) {
          list.splice(idx, 1);
        }
      };
    };
  };

  return {
    onBeforeSent: subscribe("onBeforeSent"),
    onRequestStart: subscribe("onRequestStart"),
    onResponseStart: subscribe("onResponseStart"),
    onUploadProgress: subscribe("onUploadProgress"),
    onDownloadProgress: subscribe("onDownloadProgress"),
    onResponse: subscribe("onResponse"),
    onRetry: subscribe("onRetry"),
    onRemove: subscribe("onRemove"),
    __emit(name: HookName, data: any) {
      listeners?.[name]?.forEach((cb) => {
        cb(data);
      });
    },
    __has(name: HookName) {
      return !!listeners?.[name]?.length;
    },
    __hasAny() {
      const lists = listeners;
      return !!lists && HOOK_NAMES.some((name) => !!lists[name]?.length);
    },
    __snapshot() {
      const snap = {} as Record<HookName, Listener[]>;
      HOOK_NAMES.forEach((name) => {
        snap[name] = [...(listeners?.[name] || [])];
      });
      return snap;
    },
  };
}
