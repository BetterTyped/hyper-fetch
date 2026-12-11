import type { SocketDisconnectedType, SocketInstance } from "@hyper-fetch/sockets";

import type { UseSocketStateType } from "./use-socket-state.types";

export const initialSocketState: UseSocketStateType<SocketInstance> = {
  data: null,
  extra: null,
  connected: false,
  connecting: false,
  timestamp: null,
  reconnectionAttempts: 0,
  lastLoss: null,
  reconnectFailed: false,
};

/**
 * Thrown by the socket hooks with `throwOnReconnectFailed` once the socket stops reconnecting. It carries the number
 * of `attempts` and how the last connection ended (`lastLoss`).
 */
export class SocketReconnectFailedError extends Error {
  attempts: number;
  lastLoss: SocketDisconnectedType | null;

  constructor({ attempts, lastLoss }: { attempts: number; lastLoss: SocketDisconnectedType | null }) {
    super(`The socket stopped reconnecting after ${attempts} attempts`, { cause: lastLoss?.error });
    this.name = "SocketReconnectFailedError";
    this.attempts = attempts;
    this.lastLoss = lastLoss;
  }
}
