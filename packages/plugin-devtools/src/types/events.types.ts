export enum CoreEvents {
  ON_CACHE_CHANGE = "ON_CACHE_CHANGE",
  ON_CACHE_INVALIDATION = "ON_CACHE_INVALIDATION",
  ON_CACHE_DELETE = "ON_CACHE_DELETE",
  ON_REQUEST_LOADING = "ON_REQUEST_LOADING",
  ON_FETCH_QUEUE_STATUS_CHANGE = "ON_FETCH_QUEUE_STATUS_CHANGE",
  ON_FETCH_QUEUE_CLEAR = "ON_FETCH_QUEUE_CLEAR",
  ON_SUBMIT_QUEUE_STATUS_CHANGE = "ON_SUBMIT_QUEUE_STATUS_CHANGE",
  ON_SUBMIT_QUEUE_CLEAR = "ON_SUBMIT_QUEUE_CLEAR",
}

export enum CustomEvents {
  REQUEST_CREATED = "REQUEST_CREATED",
}

export enum EventSourceType {
  REQUEST_MANAGER = "requestManager",
  APP_MANAGER = "appManager",
  CACHE = "cache",
  SUBMIT_DISPATCHER = "submitDispatcher",
  FETCH_DISPATCHER = "fetchDispatcher",
  CUSTOM_EVENT = "customEvent",
  /** Events of the sockets passed in the `sockets` option */
  SOCKET = "socket",
  /** How many observers the application has, see `ObserverEvents` */
  OBSERVERS = "observers",
  /** Snapshots of the `@hyper-fetch/db` dbs passed in the `dbs` option */
  DB = "db",
}

/** What HyperFlow learns about the `@hyper-fetch/db` dbs it inspects */
export enum DbEvents {
  /** Everything the db holds: collections with their rows, subsets, live queries, optimistic layers and the outbox */
  SNAPSHOT = "DB_SNAPSHOT",
}

/** A `@hyper-fetch/db` db, as the plugin reads it. It is a structural type, so the plugin does not depend on the db. */
export type DevtoolsDb = {
  /** The plugin passes `{ rows: true }`, to show the values of rows. A db that ignores the option still works. */
  inspect: (options?: { rows?: boolean }) => unknown;
  onChange: (listener: () => void) => () => void;
};

export type DevtoolsDbEventData = {
  /** Identifies the db within the application */
  dbId: string;
  timestamp: number;
  /** What `db.inspect()` returned */
  inspection: unknown;
};

/** What happens to the sockets HyperFlow inspects */
export enum SocketEvents {
  /** The socket's identity and current state. Sent when the plugin starts and every time HyperFlow connects. */
  REGISTERED = "SOCKET_REGISTERED",
  CONNECTING = "SOCKET_CONNECTING",
  CONNECTED = "SOCKET_CONNECTED",
  DISCONNECTED = "SOCKET_DISCONNECTED",
  RECONNECTING = "SOCKET_RECONNECTING",
  RECONNECT_FAILED = "SOCKET_RECONNECT_FAILED",
  ERROR = "SOCKET_ERROR",
  /** A message arrived on a topic */
  MESSAGE_RECEIVED = "SOCKET_MESSAGE_RECEIVED",
  /** An emitter sent a message */
  MESSAGE_SENT = "SOCKET_MESSAGE_SENT",
  /** An emitter failed to send a message */
  MESSAGE_FAILED = "SOCKET_MESSAGE_FAILED",
}

export type DevtoolsSocketStatus = "connecting" | "connected" | "disconnected" | "reconnecting" | "failed";

/** The data of every socket event */
export type DevtoolsSocketEventData = {
  /** Identifies the socket within the application */
  socketId: string;
  url: string;
  adapterName: string;
  /** When it happened in the application */
  timestamp: number;
  /** State of the socket after the event, set on `REGISTERED` */
  status?: DevtoolsSocketStatus;
  topic?: string;
  /** Received data or sent payload */
  data?: unknown;
  /** Adapter details of a received message */
  extra?: unknown;
  error?: { name: string; message: string } | unknown;
  /** Reconnection attempt */
  attempts?: number;
};

/** What happens to the observers of the application's cache keys and query keys */
export enum ObserverEvents {
  /**
   * Observer counts changed. Sent with the counts of one key whenever an observer subscribes or unsubscribes, and with
   * the counts of every key the plugin knows each time HyperFlow connects.
   */
  CHANGED = "OBSERVERS_CHANGED",
}

/**
 * The data of `ObserverEvents.CHANGED`. Only the user's application knows its observers, so the plugin reports them.
 * Keys not listed keep their previous counts.
 */
export type DevtoolsObserversEventData = {
  /**
   * Observers by cache key: subscriptions to the data of the key, one for every mounted `useFetch`, `useSubmit` and
   * `useCache` reading it, plus every `cache.events.onDataByKey` of the application.
   */
  cache: Record<string, number>;
  /**
   * Observers by query key: subscriptions to the loading state or the queue of the key, one for every mounted
   * `useFetch`, `useSubmit` and `useQueue` using it, plus every `onLoadingByQueue` and `onQueueChangeByKey` of the
   * application.
   */
  queues: Record<string, number>;
};

/*
 * Internal communication events used to communicate state between plugin and devtools app
 * */
export enum InternalEvents {
  PLUGIN_INITIALIZED = "PLUGIN_INITIALIZED",
  PLUGIN_HANGUP = "PLUGIN_HANGUP",
  APP_INITIALIZED = "APP_INITIALIZED",
}
