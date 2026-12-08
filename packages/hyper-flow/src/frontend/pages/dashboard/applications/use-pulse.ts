import { useEffect, useMemo, useState } from "react";

import type { ModuleId, ModuleSummary } from "./pulse.utils";
import { BUCKET_MS, WINDOW_MS, formatPercent, getBuckets } from "./pulse.utils";
import type { Tone } from "@/components/module/status";
import { useCacheStore } from "@/store/applications/cache.store";
import { useDbStore } from "@/store/applications/db.store";
import { getPercentile, useNetworkStatsStore } from "@/store/applications/network-stats.store";
import { useNetworkStore } from "@/store/applications/network.store";
import { useQueueStore } from "@/store/applications/queue.store";
import { useSocketsStore } from "@/store/applications/sockets.store";
import { getStatus, Status } from "@/utils/request.status.utils";

/** Requests stream in many events per second, the numbers redraw at most this often. */
const REFRESH_MS = 250;

/** What the dashboard shows for one app. Everything counts from the moment HyperFlow started. */
export type AppPulse = {
  /** Finished requests, failed ones included */
  requests: number;
  failed: number;
  /** Requests that started or ended in the last minute */
  perMinute: number;
  /** The same count for the minute before */
  previousMinute: number;
  /** Median of the latest response times, `null` before the first response */
  median: number | null;
  /** The latest response times the median comes from */
  samples: readonly number[];
  /** Requests per 5 seconds over the last 5 minutes, oldest first */
  buckets: number[];
  openSockets: number;
  reconnectingSockets: number;
  /** `null` for a module the app does not use */
  modules: Record<ModuleId, ModuleSummary | null>;
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const getNetwork = (name: string, now: number) => {
  const requests = useNetworkStore.getState().applications[name]?.requests ?? [];
  const stats = useNetworkStatsStore.getState().applications[name];
  const total = stats?.networkStats.totalRequests ?? 0;
  const failed = stats?.networkStats.totalRequestsFailed ?? 0;

  let perMinute = 0;
  let previousMinute = 0;
  let recentFailures = 0;
  let inFlight = 0;
  requests.forEach((request) => {
    const age = now - request.timestamp;
    if (age < 60_000) {
      perMinute += 1;
    } else if (age < 120_000) {
      previousMinute += 1;
    }
    const status = getStatus(request);
    if (status === Status.FAILED && age < WINDOW_MS) {
      recentFailures += 1;
    }
    if (status === Status.IN_PROGRESS) {
      inFlight += 1;
    }
  });

  const samples = stats?.responseTimeSamples ?? [];
  const hint = [
    `${plural(total, "finished request")}, ${formatPercent(failed, total)} failed`,
    recentFailures ? `${recentFailures} failed in the last 5 min` : "",
    inFlight ? `${inFlight} in progress` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    requests: total,
    failed,
    perMinute,
    previousMinute,
    median: samples.length > 0 ? getPercentile(samples, 50) : null,
    samples,
    buckets: getBuckets(
      requests.map((request) => request.timestamp),
      now,
    ),
    summary: {
      count: total + inFlight,
      hint,
      attention: recentFailures ? "err" : undefined,
    } satisfies ModuleSummary,
  };
};

const getSocketsAttention = (failed: number, reconnecting: number): Tone | undefined => {
  if (failed) {
    return "err";
  }
  return reconnecting ? "orange" : undefined;
};

const getSockets = (name: string) => {
  const sockets = Object.values(useSocketsStore.getState().applications[name]?.sockets ?? {});
  const open = sockets.filter((socket) => socket.status === "connected").length;
  const reconnecting = sockets.filter((socket) => socket.status === "reconnecting").length;
  const failed = sockets.filter((socket) => socket.status === "failed").length;
  const summary: ModuleSummary | null =
    sockets.length > 0
      ? {
          count: sockets.length,
          hint: [
            `${open} of ${plural(sockets.length, "socket")} connected`,
            reconnecting ? `${reconnecting} reconnecting` : "",
            failed ? `${failed} failed to reconnect` : "",
          ]
            .filter(Boolean)
            .join(" · "),
          attention: getSocketsAttention(failed, reconnecting),
        }
      : null;
  return { open, reconnecting, summary };
};

const getCache = (name: string, now: number): ModuleSummary | null => {
  const caches = useCacheStore.getState().applications[name]?.caches;
  if (!caches?.size) {
    return null;
  }
  let stale = 0;
  caches.forEach((item) => {
    if (item.cacheData.responseTimestamp + item.cacheData.staleTime < now) {
      stale += 1;
    }
  });
  const entries = caches.size === 1 ? "1 entry" : `${caches.size} entries`;
  return { count: caches.size, hint: `${entries} · ${stale} stale` };
};

const getQueues = (name: string): ModuleSummary | null => {
  const queues = useQueueStore.getState().applications[name]?.queues;
  if (!queues?.size) {
    return null;
  }
  let pending = 0;
  let stopped = 0;
  queues.forEach((queue) => {
    pending += queue.requests.length;
    if (queue.stopped) {
      stopped += 1;
    }
  });
  return {
    count: queues.size,
    hint: [plural(queues.size, "queue"), `${pending} pending`, stopped ? `${stopped} stopped` : ""]
      .filter(Boolean)
      .join(" · "),
    attention: stopped ? "orange" : undefined,
  };
};

const getDb = (name: string): ModuleSummary | null => {
  const dbs = Object.values(useDbStore.getState().applications[name]?.dbs ?? {});
  if (dbs.length === 0) {
    return null;
  }
  const collections = dbs.reduce((sum, db) => sum + db.inspection.collections.length, 0);
  const waiting = dbs.reduce((sum, db) => sum + db.inspection.outbox.filter((write) => !write.sent).length, 0);
  return {
    count: collections,
    hint: [
      `${plural(collections, "collection")} in ${plural(dbs.length, "db")}`,
      waiting ? `${plural(waiting, "write")} waiting` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    attention: waiting ? "warn" : undefined,
  };
};

export const getAppPulse = (name: string, now: number): AppPulse => {
  const network = getNetwork(name, now);
  const sockets = getSockets(name);
  return {
    requests: network.requests,
    failed: network.failed,
    perMinute: network.perMinute,
    previousMinute: network.previousMinute,
    median: network.median,
    samples: network.samples,
    buckets: network.buckets,
    openSockets: sockets.open,
    reconnectingSockets: sockets.reconnecting,
    modules: {
      // Network is always in use, the plugin reports every request
      network: network.summary,
      sockets: sockets.summary,
      cache: getCache(name, now),
      queues: getQueues(name),
      db: getDb(name),
    },
  };
};

/**
 * The time the numbers were computed at. It moves when a store the dashboard reads changes (at most every
 * `REFRESH_MS`), and on every bucket boundary so the charts slide while nothing happens.
 */
export const usePulseClock = () => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let refresh: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (refresh) {
        return;
      }
      refresh = setTimeout(() => {
        refresh = null;
        setNow(Date.now());
      }, REFRESH_MS);
    };

    const unsubscribers = [
      useNetworkStore.subscribe(scheduleRefresh),
      useNetworkStatsStore.subscribe(scheduleRefresh),
      useSocketsStore.subscribe(scheduleRefresh),
      useCacheStore.subscribe(scheduleRefresh),
      useQueueStore.subscribe(scheduleRefresh),
      useDbStore.subscribe(scheduleRefresh),
    ];

    let tick: ReturnType<typeof setTimeout> | null = null;
    const scheduleTick = () => {
      tick = setTimeout(
        () => {
          setNow(Date.now());
          scheduleTick();
        },
        BUCKET_MS - (Date.now() % BUCKET_MS),
      );
    };
    scheduleTick();

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      if (refresh) {
        clearTimeout(refresh);
      }
      if (tick) {
        clearTimeout(tick);
      }
    };
  }, []);

  return now;
};

/** The numbers of the given apps, kept up to date. */
export const usePulse = (names: string[]) => {
  const now = usePulseClock();
  // The names come in a new array on every render, the key changes only with its content
  const key = JSON.stringify(names);

  return useMemo(() => {
    const list: string[] = JSON.parse(key);
    return Object.fromEntries(list.map((name) => [name, getAppPulse(name, now)] as const));
  }, [key, now]);
};
