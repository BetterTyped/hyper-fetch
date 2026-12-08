import type { QueueDataType, RequestInstance } from "@hyper-fetch/core";
import { SAFE_HTTP_METHODS } from "@hyper-fetch/core";
import { format } from "date-fns";

import type { DataListSort } from "@/components/module/data-list";
import type { FilterOption } from "@/components/module/module";
import type { StatusLook } from "@/components/module/status";
import type { NetworkStats } from "@/store/applications/network-stats.store";
import { getQueueStatus, QueueStatus } from "@/utils/queue.status.utils";

/** The dispatcher that owns a queue: fetch for safe reads (GET, QUERY), submit for everything else */
export type Dispatcher = "fetch" | "submit";

export type QueueRow = {
  queryKey: string;
  queue: QueueDataType<RequestInstance>;
  status: QueueStatus;
  method: string;
  dispatcher: Dispatcher;
  /** Finished requests of the queue, missing until the first one finishes or is canceled */
  stats: NetworkStats | null;
  observers: number;
};

/** What the navigator narrows the list to */
export type QueueScope = { kind: "all" } | { kind: "dispatcher"; value: Dispatcher };

/** The quick filters: a status, or queues with failed requests */
export type QueueFilter = QueueStatus | "failed" | null;

export const queueFilters: FilterOption<QueueFilter>[] = [
  { value: null, label: "All" },
  { value: QueueStatus.RUNNING, label: "Running", tone: "info" },
  { value: QueueStatus.IDLE, label: "Idle", tone: "muted" },
  { value: QueueStatus.STOPPED, label: "Stopped", tone: "orange" },
  { value: "failed", label: "With failures", tone: "err" },
];

export const matchesFilter = (row: QueueRow, filter: QueueFilter) => {
  if (filter === "failed") {
    return !!row.stats?.totalRequestsFailed;
  }
  return !filter || row.status === filter;
};

export const matchesScope = (row: QueueRow, scope: QueueScope) => {
  return scope.kind === "all" || row.dispatcher === scope.value;
};

/**
 * The method decides which dispatcher owns the queue. A custom query key says nothing about it, so it comes from the
 * latest request sent with the key, then from a request waiting in the queue, and the default
 * "<method>_<endpoint>_<query>" key is only the last resort.
 */
export const getQueueMethod = (queue: QueueDataType<RequestInstance>, sentMethod: string | undefined) => {
  return sentMethod ?? queue.requests[0]?.request.method ?? queue.queryKey.split("_")[0];
};

export const getDispatcher = (method: string): Dispatcher => (SAFE_HTTP_METHODS.includes(method) ? "fetch" : "submit");

export const toQueueRow = ({
  queue,
  sentMethod,
  stats,
  observers,
}: {
  queue: QueueDataType<RequestInstance>;
  sentMethod: string | undefined;
  stats: NetworkStats | undefined;
  observers: number;
}): QueueRow => {
  const method = getQueueMethod(queue, sentMethod);
  return {
    queryKey: queue.queryKey,
    queue,
    status: getQueueStatus(queue),
    method,
    dispatcher: getDispatcher(method),
    stats: stats ?? null,
    observers,
  };
};

/* -------------------------------------------------------------------------------------------------
 * Requests in a queue
 * -----------------------------------------------------------------------------------------------*/

export type QueueRequestState = "running" | "waiting" | "paused";

export const queueRequestLook: Record<QueueRequestState, StatusLook> = {
  running: { tone: "info", kind: "spin", label: "Running" },
  waiting: { tone: "muted", kind: "hollow", label: "Waiting" },
  paused: { tone: "orange", kind: "pause", label: "Paused" },
};

/** What each request in the queue is doing. Queued requests go one at a time, so only the first of them is sent. */
export const getRequestStates = (queue: QueueDataType<RequestInstance>) => {
  return queue.requests.map((item, index) => {
    let state: QueueRequestState = "running";
    if (queue.stopped || item.stopped) {
      state = "paused";
    } else if (index > 0 && item.request.queued) {
      state = "waiting";
    }
    return { item, state };
  });
};

export const countRequestStates = (queue: QueueDataType<RequestInstance>) => {
  const counts: Record<QueueRequestState, number> = { running: 0, waiting: 0, paused: 0 };
  getRequestStates(queue).forEach(({ state }) => {
    counts[state] += 1;
  });
  return counts;
};

/* -------------------------------------------------------------------------------------------------
 * Formatting and sorting
 * -----------------------------------------------------------------------------------------------*/

export const formatMs = (ms: number) => {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
};

export const formatClock = (timestamp: number) => format(new Date(timestamp), "HH:mm:ss.SSS");

/** Share of the processed requests that succeeded, `0%` while there are none */
export const getSuccessRate = (stats: NetworkStats) =>
  `${stats.totalRequests ? Math.round((stats.totalRequestsSuccess / stats.totalRequests) * 100) : 0}%`;

const sortValues: Record<string, (row: QueueRow) => string | number> = {
  queue: (row) => row.queryKey,
  requests: (row) => row.queue.requests.length,
  processed: (row) => row.stats?.totalRequests ?? 0,
  failed: (row) => row.stats?.totalRequestsFailed ?? 0,
  time: (row) => (row.stats?.totalRequests ? row.stats.avgResponseTime : -1),
};

export const sortRows = (rows: QueueRow[], sort: DataListSort) => {
  const getValue = sort && sortValues[sort.column];
  if (!sort || !getValue) {
    return rows;
  }
  const direction = sort.order === "asc" ? 1 : -1;
  return rows.toSorted((a, b) => {
    const valueA = getValue(a);
    const valueB = getValue(b);
    if (valueA === valueB) {
      return 0;
    }
    return valueA > valueB ? direction : -direction;
  });
};
