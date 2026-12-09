import { formatDuration } from "@/pages/dashboard/applications/pulse.utils";

export type StatsView = "overview" | "performance" | "cache" | "sockets" | "queues" | "db";

/** The endpoint as the stores key it, `GET-/users/:id`, without the method: what the adapter calls the endpoint. */
export const getEntryEndpoint = (key: string, method: string) =>
  key.startsWith(`${method}-`) ? key.slice(method.length + 1) : key;

/** A time for a table cell, e.g. `84 ms` or `1.2 s`. */
export const formatMsShort = (ms: number) => {
  const { value, unit } = formatDuration(ms);
  return `${value} ${unit}`;
};

/** Share of `part` in `total` as a 0 to 100 width, `0` before anything was counted. */
export const toWidth = (part: number, total: number) => {
  if (!total || !Number.isFinite(part / total)) {
    return 0;
  }
  return Math.min(100, Math.max(0, (part / total) * 100));
};

/* -------------------------------------------------------------------------------------------------
 * Latency distribution
 * -----------------------------------------------------------------------------------------------*/

/**
 * Where the bins of the latency histogram start, in ms. They grow about 2.5× each, so fast and slow responses both
 * get room: a bin for every few ms at the fast end and one for seconds at the slow end.
 */
export const LATENCY_EDGES = [0, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000] as const;

/** The label under each bin: where it starts, `5 s+` for the last one. */
export const latencyLabels = LATENCY_EDGES.map((edge, index) => {
  const label = edge >= 1000 ? `${edge / 1000} s` : `${edge}`;
  return index === LATENCY_EDGES.length - 1 ? `${label}+` : label;
});

const getBin = (ms: number) => {
  let bin = 0;
  LATENCY_EDGES.forEach((edge, index) => {
    if (ms >= edge) {
      bin = index;
    }
  });
  return bin;
};

/** How many samples fall into each bin. */
export const getLatencyHistogram = (samples: readonly number[]) => {
  const counts = LATENCY_EDGES.map(() => 0);
  samples.forEach((ms) => {
    counts[getBin(ms)] += 1;
  });
  return counts;
};

/**
 * Where a time sits on the histogram's axis, from 0 (left edge) to 1 (right edge): the start of its bin plus how far
 * into the bin it is. Times in the open last bin sit in its middle.
 */
export const getLatencyPosition = (ms: number) => {
  const bin = getBin(ms);
  const start = LATENCY_EDGES[bin];
  const end = LATENCY_EDGES[bin + 1];
  const within = end === undefined ? 0.5 : Math.min(1, (ms - start) / (end - start));
  return (bin + within) / LATENCY_EDGES.length;
};
