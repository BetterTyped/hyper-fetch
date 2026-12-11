import type { ExtractSocketExtraType, SocketDisconnectedType, SocketInstance } from "@hyper-fetch/sockets";

export type UseSocketStateType<Socket extends SocketInstance, DataType = any> = {
  data: DataType | null;
  extra: ExtractSocketExtraType<Socket> | null;
  connected: boolean;
  connecting: boolean;
  timestamp: number | null;
  /**
   * Reconnection attempts of the current outage - the adapter's counter, read on every connection event. It counts
   * until a connection stays up for `minUptime`, so it can stay above 0 for a while after connecting again. Once the
   * socket stops reconnecting it holds the number of attempts made.
   */
  reconnectionAttempts: number;
  /** How the last connection ended - its `code`, `reason`, `error` and `wasOpen`. `null` until the first one ends. */
  lastLoss: SocketDisconnectedType | null;
  /** `true` once the socket stopped reconnecting (the attempts ran out), until the next connection attempt */
  reconnectFailed: boolean;
};

/** What the socket hooks know when the socket stops reconnecting */
export type SocketReconnectFailedDataType = {
  attempts: number;
  lastLoss: SocketDisconnectedType | null;
};

export type UseSocketStateProps = {
  dependencyTracking?: boolean;
  /**
   * Throw a `SocketReconnectFailedError` to the closest React Error Boundary once the socket stops reconnecting.
   * Pass a function to decide per failure.
   */
  throwOnReconnectFailed?: boolean | ((data: SocketReconnectFailedDataType) => boolean);
};
