import type { QueueDataType } from "@hyper-fetch/core";

import type { StatusLook } from "@/components/module/status";

export enum QueueStatus {
  /** Nothing waits in it and it is not stopped */
  IDLE = "Idle",
  RUNNING = "Running",
  STOPPED = "Stopped",
}

export const getQueueStatus = (queue: QueueDataType): QueueStatus => {
  if (queue.stopped) {
    return QueueStatus.STOPPED;
  }
  if (queue.requests.length > 0) {
    return QueueStatus.RUNNING;
  }
  return QueueStatus.IDLE;
};

/** How each queue status is drawn in lists and inspectors */
export const queueStatusLook: Record<QueueStatus, StatusLook> = {
  [QueueStatus.RUNNING]: { tone: "info", kind: "spin", label: QueueStatus.RUNNING },
  [QueueStatus.IDLE]: { tone: "muted", label: QueueStatus.IDLE },
  [QueueStatus.STOPPED]: { tone: "orange", kind: "pause", label: QueueStatus.STOPPED },
};
