import type { ClientInstance } from "@hyper-fetch/core";
import { format } from "date-fns";

import type { DataListSort } from "@/components/module/data-list";
import type { FilterOption } from "@/components/module/module";
import type { DevtoolsRequestEvent } from "@/context/applications/types";
import { getDisplayEndpoint } from "@/utils/endpoint.utils";
import { getStatus, Status } from "@/utils/request.status.utils";

/** What the navigator narrows the list to */
export type NetworkScope = { kind: "all" } | { kind: "method"; value: string } | { kind: "endpoint"; value: string };

export const statusFilters: FilterOption<Status | null>[] = [
  { value: null, label: "All" },
  { value: Status.SUCCESS, label: "Success", tone: "ok" },
  { value: Status.FAILED, label: "Failed", tone: "err" },
  { value: Status.IN_PROGRESS, label: "In progress", tone: "info" },
  { value: Status.PAUSED, label: "Paused", tone: "warn" },
  { value: Status.CANCELED, label: "Canceled", tone: "orange" },
  { value: Status.REMOVED, label: "Removed", tone: "muted" },
];

export const matchesStatus = (item: DevtoolsRequestEvent, filter: Status | null) => {
  return !filter || getStatus(item) === filter;
};

/** The endpoint before params are filled in, e.g. `/users/:id`, so the navigator groups calls of one endpoint */
export const getEndpointTemplate = (item: DevtoolsRequestEvent, client: ClientInstance) => {
  const { requestOptions } = item.request;
  return getDisplayEndpoint({ endpoint: requestOptions.endpoint, requestOptions }, client);
};

export const matchesScope = (item: DevtoolsRequestEvent, scope: NetworkScope, client: ClientInstance) => {
  if (scope.kind === "method") {
    return item.request.method === scope.value;
  }
  if (scope.kind === "endpoint") {
    return getEndpointTemplate(item, client) === scope.value;
  }
  return true;
};

/** Time from sending the request to its response, once it has one */
export const getDuration = (item: DevtoolsRequestEvent): number | null => {
  if (!item.details?.responseTimestamp || !item.details.requestTimestamp) {
    return null;
  }
  return Math.max(0, item.details.responseTimestamp - item.details.requestTimestamp);
};

/**
 * When the app added the request to its queue, by the app's own clock, so it lines up with the response time. Until the
 * response arrives only the time HyperFlow got the request is known.
 */
export const getStartedAt = (item: DevtoolsRequestEvent) => item.details?.addedTimestamp ?? item.timestamp;

export const formatMs = (ms: number) => {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
};

/** A duration as a number and its unit, for big numbers with a small unit next to them */
export const splitMs = (ms: number) => {
  const [value, unit] = formatMs(ms).split(" ");
  return { value, unit };
};

export const formatClock = (timestamp: number) => format(new Date(timestamp), "HH:mm:ss.SSS");

export const getStatusCode = (item: DevtoolsRequestEvent): string | null => {
  const status = item.response?.status;
  return typeof status === "number" || typeof status === "string" ? String(status) : null;
};

/** Counts of each value, most common first */
export const countBy = <T>(items: T[], getValue: (item: T) => string) => {
  const counts = new Map<string, number>();
  items.forEach((item) => {
    const value = getValue(item);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  });
  return [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

const sortValues: Record<string, (item: DevtoolsRequestEvent, client: ClientInstance) => string | number> = {
  endpoint: (item, client) => getDisplayEndpoint(item.request, client),
  status: (item) => getStatusCode(item) ?? "",
  cache: (item) => (item.request.cache ? 1 : 0),
  time: (item) => getDuration(item) ?? -1,
  started: (item) => getStartedAt(item),
};

export const sortRequests = (items: DevtoolsRequestEvent[], sort: DataListSort, client: ClientInstance) => {
  const getValue = sort && sortValues[sort.column];
  if (!sort || !getValue) {
    return items;
  }
  const direction = sort.order === "asc" ? 1 : -1;
  return items.toSorted((a, b) => {
    const valueA = getValue(a, client);
    const valueB = getValue(b, client);
    if (valueA === valueB) {
      return 0;
    }
    return valueA > valueB ? direction : -direction;
  });
};
