import type { UseSocketStateProps } from "helpers";

export type UseEmitterOptionsType = {
  /** When true (default), only re-renders when accessed state properties change */
  dependencyTracking?: boolean;
  /**
   * Throw a `SocketReconnectFailedError` to the closest React Error Boundary once the socket stops reconnecting.
   * Pass a function to decide per failure.
   */
  throwOnReconnectFailed?: UseSocketStateProps["throwOnReconnectFailed"];
};
