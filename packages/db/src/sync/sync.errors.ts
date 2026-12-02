/* oxlint-disable max-classes-per-file -- the two ways a wait for a snapshot fails */
import type { SyncListen } from "../collection/collection.types";

/** Why a query that loads from a snapshot sync failed: its listener was live, and no snapshot arrived in time */
export class SnapshotTimeoutError extends Error {
  constructor(
    readonly topic: string,
    readonly timeout: number,
    listen: SyncListen,
  ) {
    const hint =
      listen === "always"
        ? ""
        : ' If the server sends the snapshot once when the socket connects, declare the sync with `listen: "always"`.';
    super(`No snapshot arrived on "${topic}" within ${timeout}ms.${hint}`);
    this.name = "SnapshotTimeoutError";
  }
}

/** Why a query that loads from a snapshot sync failed: the server ended the listener before it sent a snapshot */
export class SnapshotEndedError extends Error {
  constructor(readonly topic: string) {
    super(`The listener on "${topic}" ended before it sent a snapshot.`);
    this.name = "SnapshotEndedError";
  }
}
