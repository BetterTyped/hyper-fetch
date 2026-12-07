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
  const listeners: Record<HookName, ((...args: any[]) => void)[]> = {
    onBeforeSent: [],
    onRequestStart: [],
    onResponseStart: [],
    onUploadProgress: [],
    onDownloadProgress: [],
    onResponse: [],
    onRetry: [],
    onRemove: [],
  };

  if (initial) {
    HOOK_NAMES.forEach((name) => {
      listeners[name] = [...initial[name]];
    });
  }

  const subscribe = (name: HookName) => {
    return (cb: (...args: any[]) => void) => {
      listeners[name].push(cb);
      return () => {
        const idx = listeners[name].indexOf(cb);
        if (idx !== -1) {listeners[name].splice(idx, 1);}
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
      listeners[name].forEach((cb) => {
        cb(data);
      });
    },
    __has(name: HookName) {
      return listeners[name].length > 0;
    },
    __hasAny() {
      return HOOK_NAMES.some((name) => listeners[name].length > 0);
    },
    __snapshot() {
      const snap = {} as Record<HookName, ((...args: any[]) => void)[]>;
      HOOK_NAMES.forEach((name) => {
        snap[name] = [...listeners[name]];
      });
      return snap;
    },
  };
}
