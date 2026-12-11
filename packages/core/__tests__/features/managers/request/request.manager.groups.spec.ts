import { Client } from "client";
import NodeEventEmitter from "events";
import { httpExtra } from "http-adapter";
import {
  getRequestManagerEvents,
  getRequestEventGroup,
  requestEventGroups,
  requestEventEndings,
  getLoadingKey,
  getLoadingByQueryKey,
  getLoadingByCacheKey,
  getLoadingByIdKey,
  getRequestStartKey,
  getRequestStarByQueryKey,
  getRequestStartByIdKey,
  getResponseStartKey,
  getResponseStartByQueryKey,
  getResponseStartByIdKey,
  getUploadProgressKey,
  getUploadProgressByQueryKey,
  getUploadProgressByIdKey,
  getDownloadProgressKey,
  getDownloadProgressByQueryKey,
  getDownloadProgressByIdKey,
  getResponseKey,
  getResponseByCacheKey,
  getResponseByIdKey,
  getAbortKey,
  getAbortByAbortKey,
  getAbortByIdKey,
  getRemoveKey,
  getRemoveByQueryKey,
  getRemoveByIdKey,
  getRetryKey,
  getRetryByQueryKey,
  getRetryByIdKey,
  getRequestDeduplicatedKey,
  getRequestDeduplicatedByQueryKey,
  getRequestDeduplicatedByCacheKey,
  getRequestDeduplicatedByIdKey,
  getRequestFailedKey,
  getRequestFailedByQueryKey,
  getRequestFailedByIdKey,
} from "managers";
import { EventEmitter } from "utils";

import { createControlledClient } from "../../../utils/controlled-adapter.utils";
import { createResponseDetails } from "../../../utils/fixtures.utils";

type Events = ReturnType<typeof getRequestManagerEvents>;
type Group = keyof typeof requestEventGroups;
type Family =
  | "loading"
  | "requestStart"
  | "responseStart"
  | "uploadProgress"
  | "downloadProgress"
  | "response"
  | "abort"
  | "remove"
  | "retry"
  | "failed"
  | "deduplicated";
type Scope = "any" | "id" | "query" | "cache" | "abort";
type EventCase = {
  group: Group;
  family: Family;
  scope: Scope;
  /** Name of the event for the given key: a request id, a query key, a cache key or an abort key */
  getKey: (key: string) => string;
  listen: (events: Events, key: string, callback: () => void) => VoidFunction;
};

const requestId = "request-id";

/** Every event of the request manager: its group, the name its key builder gives and the helper which listens for it */
const cases: EventCase[] = [
  { group: "loading", family: "loading", scope: "any", getKey: getLoadingKey, listen: (e, _, cb) => e.onLoading(cb) },
  {
    group: "loadingByQuery",
    family: "loading",
    scope: "query",
    getKey: getLoadingByQueryKey,
    listen: (e, key, cb) => e.onLoadingByQueue(key, cb),
  },
  {
    group: "loadingByCache",
    family: "loading",
    scope: "cache",
    getKey: getLoadingByCacheKey,
    listen: (e, key, cb) => e.onLoadingByCache(key, cb),
  },
  {
    group: "loadingById",
    family: "loading",
    scope: "id",
    getKey: getLoadingByIdKey,
    listen: (e, key, cb) => e.onLoadingById(key, cb),
  },
  {
    group: "requestStart",
    family: "requestStart",
    scope: "any",
    getKey: getRequestStartKey,
    listen: (e, _, cb) => e.onRequestStart(cb),
  },
  {
    group: "requestStartByQuery",
    family: "requestStart",
    scope: "query",
    getKey: getRequestStarByQueryKey,
    listen: (e, key, cb) => e.onRequestStartByQueue(key, cb),
  },
  {
    group: "requestStartById",
    family: "requestStart",
    scope: "id",
    getKey: getRequestStartByIdKey,
    listen: (e, key, cb) => e.onRequestStartById(key, cb),
  },
  {
    group: "responseStart",
    family: "responseStart",
    scope: "any",
    getKey: getResponseStartKey,
    listen: (e, _, cb) => e.onResponseStart(cb),
  },
  {
    group: "responseStartByQuery",
    family: "responseStart",
    scope: "query",
    getKey: getResponseStartByQueryKey,
    listen: (e, key, cb) => e.onResponseStartByQueue(key, cb),
  },
  {
    group: "responseStartById",
    family: "responseStart",
    scope: "id",
    getKey: getResponseStartByIdKey,
    listen: (e, key, cb) => e.onResponseStartById(key, cb),
  },
  {
    group: "uploadProgress",
    family: "uploadProgress",
    scope: "any",
    getKey: getUploadProgressKey,
    listen: (e, _, cb) => e.onUploadProgress(cb),
  },
  {
    group: "uploadProgressByQuery",
    family: "uploadProgress",
    scope: "query",
    getKey: getUploadProgressByQueryKey,
    listen: (e, key, cb) => e.onUploadProgressByQueue(key, cb),
  },
  {
    group: "uploadProgressById",
    family: "uploadProgress",
    scope: "id",
    getKey: getUploadProgressByIdKey,
    listen: (e, key, cb) => e.onUploadProgressById(key, cb),
  },
  {
    group: "downloadProgress",
    family: "downloadProgress",
    scope: "any",
    getKey: getDownloadProgressKey,
    listen: (e, _, cb) => e.onDownloadProgress(cb),
  },
  {
    group: "downloadProgressByQuery",
    family: "downloadProgress",
    scope: "query",
    getKey: getDownloadProgressByQueryKey,
    listen: (e, key, cb) => e.onDownloadProgressByQueue(key, cb),
  },
  {
    group: "downloadProgressById",
    family: "downloadProgress",
    scope: "id",
    getKey: getDownloadProgressByIdKey,
    listen: (e, key, cb) => e.onDownloadProgressById(key, cb),
  },
  {
    group: "response",
    family: "response",
    scope: "any",
    getKey: getResponseKey,
    listen: (e, _, cb) => e.onResponse(cb),
  },
  {
    group: "responseByCache",
    family: "response",
    scope: "cache",
    getKey: getResponseByCacheKey,
    listen: (e, key, cb) => e.onResponseByCache(key, cb),
  },
  {
    group: "responseById",
    family: "response",
    scope: "id",
    getKey: getResponseByIdKey,
    listen: (e, key, cb) => e.onResponseById(key, cb),
  },
  { group: "abort", family: "abort", scope: "any", getKey: getAbortKey, listen: (e, _, cb) => e.onAbort(cb) },
  {
    group: "abortByKey",
    family: "abort",
    scope: "abort",
    getKey: getAbortByAbortKey,
    listen: (e, key, cb) => e.onAbortByKey(key, cb),
  },
  {
    group: "abortById",
    family: "abort",
    scope: "id",
    getKey: getAbortByIdKey,
    listen: (e, key, cb) => e.onAbortById(key, cb),
  },
  { group: "remove", family: "remove", scope: "any", getKey: getRemoveKey, listen: (e, _, cb) => e.onRemove(cb) },
  {
    group: "removeByQuery",
    family: "remove",
    scope: "query",
    getKey: getRemoveByQueryKey,
    listen: (e, key, cb) => e.onRemoveByQueue(key, cb),
  },
  {
    group: "removeById",
    family: "remove",
    scope: "id",
    getKey: getRemoveByIdKey,
    listen: (e, key, cb) => e.onRemoveById(key, cb),
  },
  { group: "retry", family: "retry", scope: "any", getKey: getRetryKey, listen: (e, _, cb) => e.onRetry(cb) },
  {
    group: "retryByQuery",
    family: "retry",
    scope: "query",
    getKey: getRetryByQueryKey,
    listen: (e, key, cb) => e.onRetryByQueue(key, cb),
  },
  {
    group: "retryById",
    family: "retry",
    scope: "id",
    getKey: getRetryByIdKey,
    listen: (e, key, cb) => e.onRetryById(key, cb),
  },
  {
    group: "failed",
    family: "failed",
    scope: "any",
    getKey: getRequestFailedKey,
    listen: (e, _, cb) => e.onRequestFailed(cb),
  },
  {
    group: "failedByQuery",
    family: "failed",
    scope: "query",
    getKey: getRequestFailedByQueryKey,
    listen: (e, key, cb) => e.onRequestFailedByQueue(key, cb),
  },
  {
    group: "failedById",
    family: "failed",
    scope: "id",
    getKey: getRequestFailedByIdKey,
    listen: (e, key, cb) => e.onRequestFailedById(key, cb),
  },
  {
    group: "deduplicated",
    family: "deduplicated",
    scope: "any",
    getKey: getRequestDeduplicatedKey,
    listen: (e, _, cb) => e.onDeduplicated(cb),
  },
  {
    group: "deduplicatedByQuery",
    family: "deduplicated",
    scope: "query",
    getKey: getRequestDeduplicatedByQueryKey,
    listen: (e, key, cb) => e.onDeduplicatedByQueue(key, cb),
  },
  {
    group: "deduplicatedByCache",
    family: "deduplicated",
    scope: "cache",
    getKey: getRequestDeduplicatedByCacheKey,
    listen: (e, key, cb) => e.onDeduplicatedByCache(key, cb),
  },
  {
    group: "deduplicatedById",
    family: "deduplicated",
    scope: "id",
    getKey: getRequestDeduplicatedByIdKey,
    listen: (e, key, cb) => e.onDeduplicatedById(key, cb),
  },
];

describe("RequestManager [ Groups of events ]", () => {
  let client = new Client({ url: "shared-base-url" });
  let request = client.createRequest()({ endpoint: "/users" });
  let events = client.requestManager.events;
  let emitter = client.requestManager.emitter;

  const getScopeKey = (scope: Scope) => {
    if (scope === "id") {
      return requestId;
    }
    if (scope === "query") {
      return request.queryKey;
    }
    if (scope === "cache") {
      return request.cacheKey;
    }
    if (scope === "abort") {
      return request.abortKey;
    }
    return "";
  };

  const emitFamily = (family: Family, target: Events = events) => {
    const response = {
      data: null,
      error: null,
      status: 200,
      success: true,
      extra: httpExtra,
      requestTimestamp: 0,
      responseTimestamp: 0,
    };
    const details = createResponseDetails();
    const progress = { progress: 50, timeLeft: null, sizeLeft: 5, total: 10, loaded: 5, startTimestamp: 0 };

    const emits: Record<Family, () => void> = {
      loading: () => target.emitLoading({ request, requestId, loading: true, isRetry: false, isOffline: false }),
      requestStart: () => target.emitRequestStart({ request, requestId }),
      responseStart: () => target.emitResponseStart({ request, requestId }),
      uploadProgress: () => target.emitUploadProgress({ request, requestId, ...progress }),
      downloadProgress: () => target.emitDownloadProgress({ request, requestId, ...progress }),
      response: () => target.emitResponse({ request, requestId, response, details }),
      abort: () => target.emitAbort({ request, requestId }),
      remove: () => target.emitRemove({ request, requestId, resolved: true }),
      retry: () => target.emitRetry({ request, requestId, response, details, retry: 1, delay: 0 }),
      failed: () => target.emitRequestFailed({ request, requestId, response, details }),
      deduplicated: () => target.emitDeduplicated({ request, requestId, deduplicatedRequest: request }),
    };
    emits[family]();
  };

  const families = [...new Set(cases.map((item) => item.family))];
  /** Names of the events one emit of the family gives, in the order they are emitted */
  const getFamilyNames = (family: Family) => {
    const order: Scope[] = ["any", "id", "cache", "abort", "query"];
    return cases
      .filter((item) => item.family === family)
      .toSorted((a, b) => order.indexOf(a.scope) - order.indexOf(b.scope))
      .map((item) => item.getKey(getScopeKey(item.scope)));
  };

  beforeEach(() => {
    client = new Client({ url: "shared-base-url" });
    request = client.createRequest()({ endpoint: "/users" });
    events = client.requestManager.events;
    emitter = client.requestManager.emitter;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("When the names of the events are sorted into groups", () => {
    it("should have a group for every event of the request manager", () => {
      expect(cases.map((item) => item.group).toSorted()).toStrictEqual(Object.keys(requestEventGroups).toSorted());
      expect(Object.keys(requestEventEndings).toSorted()).toStrictEqual(Object.keys(requestEventGroups).toSorted());
      expect(new Set(Object.values(requestEventGroups)).size).toBe(cases.length);
    });

    it("should have a listening helper for every group", () => {
      const helpers = Object.keys(events).filter((name) => name.startsWith("on"));

      expect(helpers).toHaveLength(cases.length);
    });

    it.each(cases)("should sort the name of $group into its group", ({ group, getKey }) => {
      expect(getRequestEventGroup(getKey("some-key"))).toBe(requestEventGroups[group]);
    });

    it.each(cases)("should sort $group into its group whatever the key ends with", ({ group, getKey }) => {
      // Keys are written by the users: one that ends like the name of another event can't change the group
      const keys = ["", "-", "any", ...cases.map((item) => item.getKey("key")), ...Object.values(requestEventEndings)];

      keys.forEach((key) => {
        expect(getRequestEventGroup(getKey(key))).toBe(requestEventGroups[group]);
      });
    });

    it("should have no ending that another ending finishes with", () => {
      const endings = Object.values(requestEventEndings);

      endings.forEach((ending) => {
        const others = endings.filter((other) => other !== ending && other.endsWith(ending));
        expect(others).toStrictEqual([]);
      });
    });

    it("should sort the other names into no group", () => {
      expect(getRequestEventGroup("something-else")).toBeLessThan(0);
      expect(getRequestEventGroup("")).toBeLessThan(0);
      expect(getRequestEventGroup(Symbol("response-any"))).toBeLessThan(0);
    });
  });

  describe("When the listeners of the events are counted", () => {
    it.each(cases)("should count the listeners of $group added with its helper", ({ group, scope, getKey, listen }) => {
      const key = getScopeKey(scope);
      const index = requestEventGroups[group];

      const unsubscribeFirst = listen(events, key, () => {});
      const unsubscribeSecond = listen(events, "other-key", () => {});

      expect(emitter.groupListenerCount(index)).toBe(2);
      expect(emitter.listenerCount(getKey(key))).toBeGreaterThanOrEqual(1);

      unsubscribeFirst();
      unsubscribeSecond();
      unsubscribeSecond();

      expect(emitter.groupListenerCount(index)).toBe(0);
      expect(emitter.listenerCount(getKey(key))).toBe(0);
    });

    it.each(cases)("should not sort the name of $group for a listener added with its helper", (item) => {
      const index = requestEventGroups[item.group];
      const sort = vi.spyOn(emitter as { getGroup: (event: string | symbol) => number }, "getGroup");

      const unsubscribe = item.listen(events, getScopeKey(item.scope), () => {});
      expect(emitter.groupListenerCount(index)).toBe(1);

      unsubscribe();
      expect(emitter.groupListenerCount(index)).toBe(0);
      expect(sort).not.toHaveBeenCalled();
    });

    it("should count nothing in the other groups", () => {
      cases.forEach(({ group, scope, listen }) => {
        const unsubscribe = listen(events, getScopeKey(scope), () => {});

        const counts = cases.map((item) => emitter.groupListenerCount(requestEventGroups[item.group]));
        expect(counts.filter((count) => count > 0)).toStrictEqual([1]);
        expect(emitter.groupListenerCount(requestEventGroups[group])).toBe(1);

        unsubscribe();
      });
    });
  });

  describe("When an event is emitted", () => {
    it.each(cases)("should reach the listener of $group", ({ family, scope, listen }) => {
      const spy = vi.fn();
      listen(events, getScopeKey(scope), spy);

      emitFamily(family);

      expect(spy).toHaveBeenCalledTimes(1);
    });

    it.each(cases)("should reach the listener of $group added straight to the emitter", ({ family, scope, getKey }) => {
      const spy = vi.fn();
      emitter.on(getKey(getScopeKey(scope)), spy);

      emitFamily(family);

      expect(spy).toHaveBeenCalledTimes(1);
    });

    it.each(cases)("should not reach the listener of $group after it was removed", ({ family, scope, listen }) => {
      const spy = vi.fn();
      const unsubscribe = listen(events, getScopeKey(scope), spy);

      unsubscribe();
      emitFamily(family);

      expect(spy).not.toHaveBeenCalled();
    });

    it.each(cases)("should not reach the listener of $group of another key", ({ family, scope, listen }) => {
      const spy = vi.fn();
      listen(events, `${getScopeKey(scope)}-other`, spy);

      emitFamily(family);

      expect(spy).toHaveBeenCalledTimes(scope === "any" ? 1 : 0);
    });

    it.each(families)("should emit nothing for %s when nothing listens", (family) => {
      const emitSpy = vi.spyOn(emitter, "emit");

      emitFamily(family);

      expect(emitSpy).not.toHaveBeenCalled();
    });

    it.each(cases)("should emit only the event of $group when only it is listened for", (item) => {
      const emitSpy = vi.spyOn(emitter, "emit");
      const key = getScopeKey(item.scope);
      item.listen(events, key, () => {});

      emitFamily(item.family);

      expect(emitSpy.mock.calls.map(([name]) => name)).toStrictEqual([item.getKey(key)]);
    });

    it.each(families)("should emit every event of %s for an observer of all the events", (family) => {
      const names: string[] = [];
      const unsubscribe = emitter.onEmit((name) => names.push(name));

      emitFamily(family);

      expect(names).toStrictEqual(getFamilyNames(family));

      unsubscribe();
      names.length = 0;
      emitFamily(family);

      expect(names).toStrictEqual([]);
    });

    it("should reach a listener of the queue added by a listener of the request during the same emit", () => {
      // One emit gives the event of the request before the event of its queue, so the queue is not decided up front
      const late = vi.fn();
      const unsubscribe = events.onLoadingById(requestId, () => events.onLoadingByQueue(request.queryKey, late));

      emitFamily("loading");
      expect(late).toHaveBeenCalledTimes(1);

      unsubscribe();
      emitFamily("loading");
      expect(late).toHaveBeenCalledTimes(2);
    });

    it("should not reach a listener of the request added by a listener of its queue until the next emit", () => {
      const late = vi.fn();
      const unsubscribe = events.onLoadingByQueue(request.queryKey, () => events.onLoadingById(requestId, late));

      emitFamily("loading");
      expect(late).not.toHaveBeenCalled();

      unsubscribe();
      emitFamily("loading");
      expect(late).toHaveBeenCalledTimes(1);
    });

    it("should reach the listeners left after another one was removed straight from the emitter", () => {
      const removed = vi.fn();
      const kept = vi.fn();
      const unsubscribe = events.onResponseById(requestId, removed);
      events.onResponseByCache(request.cacheKey, kept);

      emitter.off(getResponseByIdKey(requestId), removed);
      unsubscribe();
      emitFamily("response");

      expect(removed).not.toHaveBeenCalled();
      expect(kept).toHaveBeenCalledTimes(1);
    });

    it("should reach the listeners added after all of them were removed from the emitter", () => {
      const stale = vi.fn();
      const fresh = vi.fn();
      const unsubscribe = events.onRemoveById(requestId, stale);

      emitter.removeAllListeners();
      unsubscribe();
      events.onRemoveByQueue(request.queryKey, fresh);
      emitFamily("remove");

      expect(stale).not.toHaveBeenCalled();
      expect(fresh).toHaveBeenCalledTimes(1);
    });
  });

  describe("When the events are created for an emitter which does not count the groups", () => {
    it.each(families)("should emit every event of %s with the emitter of Node.js", (family) => {
      const nodeEmitter = new NodeEventEmitter();
      const emitSpy = vi.spyOn(nodeEmitter, "emit");
      const spy = vi.fn();
      const nodeEvents = getRequestManagerEvents(nodeEmitter);
      nodeEmitter.on(getFamilyNames(family)[0], spy);

      emitFamily(family, nodeEvents);

      expect(emitSpy.mock.calls.map(([name]) => name)).toStrictEqual(getFamilyNames(family));
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it.each(cases)(
      "should reach the listener of $group with an emitter without groups",
      ({ family, scope, listen }) => {
        const plainEvents = getRequestManagerEvents(new EventEmitter());
        const spy = vi.fn();
        listen(plainEvents, getScopeKey(scope), spy);

        emitFamily(family, plainEvents);

        expect(spy).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe("When a request is sent", () => {
    it("should emit only the events something listens for", async () => {
      const { client: controlled, calls } = createControlledClient();
      const controlledEmitter = controlled.requestManager.emitter;
      const unheard: string[] = [];
      const emit = controlledEmitter.emit.bind(controlledEmitter);
      vi.spyOn(controlledEmitter, "emit").mockImplementation((name, data, isTriggeredExternally) => {
        if (controlledEmitter.listenerCount(name) === 0) {
          unheard.push(String(name));
        }
        return emit(name, data, isTriggeredExternally);
      });

      const sending = controlled.createRequest<{ response: unknown }>()({ endpoint: "/users" }).send();
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      await calls[0].succeed({ id: 1 });
      const response = await sending;

      expect(response.data).toStrictEqual({ id: 1 });
      expect(unheard).toStrictEqual([]);
    });

    it("should give the whole lifecycle to the listeners added before it", async () => {
      const { client: controlled, calls } = createControlledClient();
      const controlledRequest = controlled.createRequest<{ response: unknown }>()({ endpoint: "/users" });
      const received: string[] = [];
      const { events: controlledEvents } = controlled.requestManager;
      controlledEvents.onLoadingByQueue(controlledRequest.queryKey, ({ loading }) =>
        received.push(`loading:${loading}`),
      );
      controlledEvents.onRequestStart(() => received.push("requestStart"));
      controlledEvents.onResponseByCache(controlledRequest.cacheKey, () => received.push("response"));
      controlledEvents.onRemove(() => received.push("remove"));

      const sending = controlledRequest.send();
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      await calls[0].succeed({ id: 1 });
      await sending;

      await vi.waitFor(() => expect(received).toContain("remove"));
      expect(received).toStrictEqual(["loading:true", "requestStart", "response", "loading:false", "remove"]);
    });
  });
});
