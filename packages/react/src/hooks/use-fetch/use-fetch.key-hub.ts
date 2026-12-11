import type {
  CacheValueType,
  RequestInstance,
  RequestLoadingEventType,
  RequestResponseEventType,
} from "@hyper-fetch/core";
import { scopeKey, throwOutsideLifecycle } from "@hyper-fetch/core";
import { isSameScope } from "utils/scope.utils";

/**
 * A hook listening for the events of one key - called by the hub of the key, in the order the hooks joined it.
 * Methods, so a hook can take the events with the types of its own request.
 */
export type FetchKeyHubMember = {
  onLoading(event: RequestLoadingEventType<RequestInstance>): void;
  onCacheData(cacheData: CacheValueType<any, any, any>): void;
  onResponse(event: RequestResponseEventType<any>): void;
  /** The cache entry of the key was invalidated or deleted */
  onCacheChange(): void;
};

type Client = RequestInstance["client"];

/**
 * The listeners of one key, shared by every `useFetch` showing it. A thousand hooks of one key add one listener for
 * the response, the invalidation and the deletion instead of a thousand, and one observation of the cache. The hub
 * listens while it has members - the first hook starts the listeners and the last one stops them.
 *
 * Each hook still listens for the data and the loading of the key on its own: the listeners of these two events are
 * how the devtools count the observers of a cache key and of a queue, one per component.
 */
export class FetchKeyHub {
  private members = new Map<FetchKeyHubMember, VoidFunction>();
  private stopListening: VoidFunction | null = null;

  private readonly client: Client;
  private readonly request: Pick<RequestInstance, "cacheKey" | "queryKey" | "scope">;

  constructor(
    private readonly hubs: Map<string, FetchKeyHub>,
    private readonly id: string,
    { client, cacheKey, queryKey, scope }: Pick<RequestInstance, "client" | "cacheKey" | "queryKey" | "scope">,
  ) {
    this.client = client;
    this.request = { cacheKey, queryKey, scope };
  }

  join(member: FetchKeyHubMember) {
    if (!this.stopListening) {
      this.stopListening = this.listen();
    }
    this.members.set(member, this.listenAsObserver(member));
  }

  /**
   * @param abort - the leaving hook asks to abort the requests of the key when no hook of the key is left
   */
  leave(member: FetchKeyHubMember, abort = false) {
    this.members.get(member)?.();
    this.members.delete(member);
    if (this.members.size === 0) {
      this.stopListening?.();
      this.stopListening = null;
      this.hubs.delete(this.id);
      if (abort) {
        // StrictMode and a remount in the same commit join the key again right away - those are not the last hook
        queueMicrotask(() => {
          if (!this.hubs.has(this.id)) {
            this.abortQueue();
          }
        });
      }
    }
  }

  /** Aborts the requests of the queue of the key - in flight, waiting for a retry, the network or their turn */
  private abortQueue() {
    const { fetchDispatcher, requestManager } = this.client;
    const { queryKey, scope } = this.request;
    fetchDispatcher.getQueue(scopeKey(queryKey, scope)).requests.forEach(({ request, requestId }) => {
      requestManager.abortByRequestId(scopeKey(request.abortKey, request.scope), requestId);
    });
  }

  /**
   * The members are called from a copy taken when the event came: a hook which joins while the event is handled
   * gets the next one, as it would with a listener of its own. A hook which left is skipped. Like the listeners of
   * the emitter, a member which throws (a callback of the user) does not stop the others - the error is thrown
   * outside of the lifecycle.
   */
  private forEach(call: (member: FetchKeyHubMember) => void) {
    const { members } = this;
    // The members are taken before the first call - a callback may mount another hook of the key
    if (members.size === 1) {
      const [member] = members.keys();
      this.callMember(member, call);
      return;
    }
    const snapshot = [...members.keys()];
    for (const member of snapshot) {
      if (members.has(member)) {
        this.callMember(member, call);
      }
    }
  }

  private callMember(member: FetchKeyHubMember, call: (member: FetchKeyHubMember) => void) {
    try {
      call(member);
    } catch (error) {
      throwOutsideLifecycle(error);
    }
  }

  /**
   * The listeners of a hook for the loading and the data of the key - its own, as they count it as an observer of
   * the key. Core emits these events by the logical keys, so the events of other scopes are skipped.
   */
  private listenAsObserver(member: FetchKeyHubMember) {
    const { cache, requestManager } = this.client;
    const { cacheKey, queryKey, scope } = this.request;
    const offLoading = requestManager.events.onLoadingByQueue(queryKey, (event) => {
      if (isSameScope(event.request.scope, scope)) {
        member.onLoading(event);
      }
    });
    const offData = cache.events.onDataByKey(cacheKey, (cacheData) => {
      if (isSameScope(cacheData.scope, scope)) {
        member.onCacheData(cacheData);
      }
    });
    return () => {
      offLoading();
      offData();
    };
  }

  /** The listeners every hook of the key shares */
  private listen() {
    const { cache, requestManager } = this.client;
    const { cacheKey, scope } = this.request;
    const scopedCacheKey = scopeKey(cacheKey, scope);

    // The hooks show this data - the cache must not collect it while they are mounted
    const stopObserving = cache.observe(scopedCacheKey);
    const offResponse = requestManager.events.onResponseByCache(cacheKey, (event) => {
      if (isSameScope(event.request?.scope, scope)) {
        this.forEach((member) => member.onResponse(event));
      }
    });
    // Invalidation and deletion are emitted by the cache key, which is shared between the scopes. The event carries
    // the key of the changed element - only our own one has to be fetched again.
    const onCacheChange = (changedKey: string) => {
      if (changedKey === scopedCacheKey) {
        this.forEach((member) => member.onCacheChange());
      }
    };
    const offInvalidate = cache.events.onInvalidateByKey(cacheKey, onCacheChange);
    const offDelete = cache.events.onDeleteByKey(cacheKey, onCacheChange);

    return () => {
      stopObserving();
      offResponse();
      offInvalidate();
      offDelete();
    };
  }
}

/** Hubs of every client, by the scope and the keys they listen for */
const clientHubs = new WeakMap<Client, Map<string, FetchKeyHub>>();

/** The hub of the keys of the request - created by its first member */
export const getFetchKeyHub = (request: RequestInstance): FetchKeyHub => {
  const { client, cacheKey, queryKey, scope } = request;
  let hubs = clientHubs.get(client);
  if (!hubs) {
    hubs = new Map();
    clientHubs.set(client, hubs);
  }
  // Every part starts with its length, so no scope or key can be read as the end of another one
  const scopeId = scope === null ? "-" : `${scope.length}:${scope}`;
  const id = `${scopeId}|${cacheKey.length}:${cacheKey}|${queryKey}`;
  let hub = hubs.get(id);
  if (!hub) {
    hub = new FetchKeyHub(hubs, id, request);
    hubs.set(id, hub);
  }
  return hub;
};
