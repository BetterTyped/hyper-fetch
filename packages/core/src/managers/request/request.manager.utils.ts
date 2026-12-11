import type { EventEmitter } from "utils";

// Events

export const getLoadingKey = (): string => `loading-event-any`;
export const getLoadingByQueryKey = (queryKey: string): string => `${queryKey}-loading-event`;
export const getLoadingByCacheKey = (cacheKey: string): string => `${cacheKey}-loading-cache-event`;
export const getLoadingByIdKey = (id: string): string => `${id}-loading-event-by-id`;
export const getRemoveKey = (): string => `remove-event-any`;
export const getRemoveByQueryKey = (queryKey: string): string => `${queryKey}-remove-event`;
export const getRemoveByIdKey = (id: string): string => `${id}-remove-event-by-id`;
export const getAbortKey = () => `request-abort-any`;
export const getAbortByAbortKey = (abortKey: string) => `${abortKey}-request-abort`;
export const getAbortByIdKey = (id: string) => `${id}-request-abort-by-id`;
export const getResponseKey = () => `response-any`;
export const getResponseByCacheKey = (cacheKey: string) => `${cacheKey}-response`;
export const getResponseByIdKey = (id: string) => `${id}-response-by-id`;
export const getRequestStartKey = () => `request-start-any`;
export const getRequestStarByQueryKey = (queryKey: string) => `${queryKey}-request-start`;
export const getRequestStartByIdKey = (id: string) => `${id}-request-start-by-id`;
export const getResponseStartKey = () => `response-start-any`;
export const getResponseStartByQueryKey = (queryKey: string) => `${queryKey}-response-start`;
export const getResponseStartByIdKey = (id: string) => `${id}-response-start-by-id`;
export const getUploadProgressKey = () => `request-progress-any`;
export const getUploadProgressByQueryKey = (queryKey: string) => `${queryKey}-request-progress`;
export const getUploadProgressByIdKey = (id: string) => `${id}-request-progress-by-id`;
export const getDownloadProgressKey = () => `response-progress-any`;
export const getDownloadProgressByQueryKey = (queryKey: string) => `${queryKey}-response-progress`;
export const getDownloadProgressByIdKey = (id: string) => `${id}-response-progress-by-id`;
export const getRetryKey = () => `request-retry-any`;
export const getRetryByQueryKey = (queryKey: string) => `${queryKey}-request-retry`;
export const getRetryByIdKey = (id: string) => `${id}-request-retry-by-id`;
export const getRequestFailedKey = () => `request-failed-any`;
export const getRequestFailedByQueryKey = (queryKey: string) => `${queryKey}-request-failed`;
export const getRequestFailedByIdKey = (id: string) => `${id}-request-failed-by-id`;
export const getRequestDeduplicatedKey = () => `request-deduplicated-any`;
export const getRequestDeduplicatedByQueryKey = (queryKey: string) => `${queryKey}-query-request-deduplicated`;
export const getRequestDeduplicatedByCacheKey = (cacheKey: string) => `${cacheKey}-cache-request-deduplicated`;
export const getRequestDeduplicatedByIdKey = (id: string) => `${id}-request-deduplicated-by-id`;

// Groups of events

/**
 * @internal How the name of every event of the request manager ends, one entry per key builder above. The emitter
 * of the request manager counts the listeners of each as a group, so an event nothing listens for costs reading a
 * number instead of building its name. No ending finishes with another one, so the key written by a user can't
 * move a name to another group. The events of a single request come first: their listeners come and go with every
 * `send()`.
 */
export const requestEventEndings = {
  responseById: "-response-by-id",
  removeById: "-remove-event-by-id",
  loadingByQuery: "-loading-event",
  responseByCache: "-response",
  loadingById: "-loading-event-by-id",
  requestStartById: "-request-start-by-id",
  responseStartById: "-response-start-by-id",
  uploadProgressById: "-request-progress-by-id",
  downloadProgressById: "-response-progress-by-id",
  abortById: "-request-abort-by-id",
  retryById: "-request-retry-by-id",
  deduplicatedById: "-request-deduplicated-by-id",
  failedById: "-request-failed-by-id",
  loadingByCache: "-loading-cache-event",
  removeByQuery: "-remove-event",
  requestStartByQuery: "-request-start",
  responseStartByQuery: "-response-start",
  uploadProgressByQuery: "-request-progress",
  downloadProgressByQuery: "-response-progress",
  abortByKey: "-request-abort",
  retryByQuery: "-request-retry",
  deduplicatedByQuery: "-query-request-deduplicated",
  deduplicatedByCache: "-cache-request-deduplicated",
  failedByQuery: "-request-failed",
  loading: "loading-event-any",
  remove: "remove-event-any",
  abort: "request-abort-any",
  response: "response-any",
  requestStart: "request-start-any",
  responseStart: "response-start-any",
  uploadProgress: "request-progress-any",
  downloadProgress: "response-progress-any",
  retry: "request-retry-any",
  deduplicated: "request-deduplicated-any",
  failed: "request-failed-any",
} as const;

type RequestEventGroupName = keyof typeof requestEventEndings;

const requestEventGroupNames = Object.keys(requestEventEndings) as RequestEventGroupName[];
const requestEventEndingsList: string[] = Object.values(requestEventEndings);

/** @internal Index of the group of every event of the request manager, for `emitter.groupListenerCount()` */
export const requestEventGroups = requestEventGroupNames.reduce(
  (groups, name, index) => {
    groups[name] = index;
    return groups;
  },
  {} as Record<RequestEventGroupName, number>,
);

/**
 * @internal Sorts the name of an event of the request manager into its group. Returns the index from
 * `requestEventGroups`, or -1 for a name that no key builder gives.
 */
export const getRequestEventGroup = (event: string | symbol): number => {
  if (typeof event !== "string") {
    return -1;
  }
  for (let index = 0; index < requestEventEndingsList.length; index += 1) {
    if (event.endsWith(requestEventEndingsList[index])) {
      return index;
    }
  }
  return -1;
};

/**
 * @internal Whether any event of the group can have a listener. The emitter of the request manager counts the
 * listeners of every group, so the name of an event is built and looked up only when this is true. An emitter which
 * does not count these groups can always have one.
 */
export const canHaveRequestListeners = (emitter: EventEmitter, group: number): boolean => {
  return emitter.getGroup !== getRequestEventGroup || emitter.groupListenerCount(group) > 0;
};
