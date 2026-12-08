import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Boxes, PackageOpen } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { CacheState, getCacheState } from "../cache/cache.utils";
import { EndpointCell, Panel, PanelEmpty, ShareBar, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import { getEntryEndpoint, toWidth } from "./stats.utils";
import { ChartCache } from "@/components/charts/chart-cache";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { formatPercent } from "@/pages/dashboard/applications/pulse.utils";
import { useCacheStatsStore } from "@/store/applications/cache-stats.store";
import { useCacheStore } from "@/store/applications/cache.store";
import { useNetworkStatsStore } from "@/store/applications/network-stats.store";
import { formatSize } from "@/utils/size.utils";

const TOP_ENDPOINTS = 8;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A bar against the biggest row, so the rows compare, and the percent of the whole. */
const Share = ({ value, biggest, total, color }: { value: number; biggest: number; total: number; color?: string }) => {
  return (
    <span className="flex items-center gap-2.5">
      <ShareBar value={toWidth(value, biggest)} color={color} className="flex-1" />
      <span className="w-10 text-right text-[11px] text-zinc-500">{formatPercent(value, total)}</span>
    </span>
  );
};

/** What the cache holds, how much of the traffic it covers and which endpoints skip it. */
export const StatsCache = ({ name, now }: { name: string; now: number }) => {
  const caches = useCacheStore((state) => state.applications[name].caches);
  const { generalStats, cachesStats } = useCacheStatsStore(useShallow((state) => state.applications[name]));
  const networkStats = useNetworkStatsStore((state) => state.applications[name].networkStats);

  const states = useMemo(() => {
    const counts = { [CacheState.FRESH]: 0, [CacheState.STALE]: 0, [CacheState.ERROR]: 0, [CacheState.MOCKED]: 0 };
    caches.forEach((cache) => {
      if (cache.cacheData) {
        counts[getCacheState({ data: cache.cacheData, mocked: false }, now)] += 1;
      }
    });
    return counts;
  }, [caches, now]);

  const endpoints = useMemo(
    () =>
      [...cachesStats.entries()].map(([key, stats]) => ({
        key,
        method: stats.method,
        endpoint: getEntryEndpoint(key, stats.method),
        stats,
      })),
    [cachesStats],
  );
  const cached = endpoints
    .filter((item) => item.stats.cacheEntries.size > 0)
    .toSorted((a, b) => b.stats.generalStats.cacheSize - a.stats.generalStats.cacheSize);
  const notCached = endpoints
    .filter((item) => item.stats.notCachedEntries.size > 0)
    .toSorted((a, b) => b.stats.generalStats.notCachedSize - a.stats.generalStats.notCachedSize);
  const notCachedSize = notCached.reduce((sum, item) => sum + item.stats.generalStats.notCachedSize, 0);

  const total = networkStats.totalRequests;
  const kpis: StripKpi[] = [
    {
      label: "Entries",
      value: caches.size,
      note: caches.size > 0 ? plural(cached.length, "endpoint") : "Nothing cached yet",
    },
    {
      label: "Fresh",
      value: states[CacheState.FRESH],
      tone: states[CacheState.FRESH] ? "ok" : undefined,
      note: "Served without a request",
    },
    {
      label: "Stale",
      value: states[CacheState.STALE],
      tone: states[CacheState.STALE] ? "warn" : undefined,
      note: states[CacheState.ERROR] ? `${states[CacheState.ERROR]} holding an error` : "Refetched on next use",
      noteTone: states[CacheState.ERROR] ? "err" : undefined,
    },
    { label: "Cache size", value: formatSize(generalStats.cacheSize), note: "Data held in the cache" },
    {
      label: "Cached requests",
      value: total ? formatPercent(networkStats.totalCachedRequests, total) : "–",
      note: total ? `${networkStats.totalCachedRequests} of ${total} requests` : "No requests yet",
    },
    {
      label: "Not cached",
      value: formatSize(notCachedSize),
      note: notCached.length > 0 ? `From ${plural(notCached.length, "endpoint")}` : "Every response was cached",
    },
  ];

  const chartData = cached.map((item) => ({
    name: `${item.method} ${item.endpoint}`,
    endpoint: item.endpoint,
    method: item.method,
    totalSize: item.stats.generalStats.cacheSize,
    totalEntries: item.stats.cacheEntries.size,
  }));

  return (
    <div className="flex flex-col gap-3">
      <KpiStrip label="Cache totals" items={kpis} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Panel title="Distribution" hint={cached.length > 0 ? "size by endpoint" : undefined}>
          {generalStats.cacheSize > 0 ? (
            <div className="min-h-[260px] flex-1 overflow-hidden rounded-lg">
              <ChartCache data={chartData} totalSize={generalStats.cacheSize} />
            </div>
          ) : (
            <PanelEmpty icon={Boxes} title="The cache is empty">
              Cached responses are drawn here as tiles, sized by the data they hold.
            </PanelEmpty>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-3">
          <Panel
            title="Cached endpoints"
            hint={cached.length > 0 ? "by size" : undefined}
            aside={
              <Link
                to="/applications/$applicationName/cache"
                params={{ applicationName: name }}
                className="flex items-center gap-1 rounded-md text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-200"
              >
                Open Cache
                <ArrowUpRight className="size-3" />
              </Link>
            }
          >
            {cached.length === 0 ? (
              <PanelEmpty icon={Boxes} title="No cached endpoints">
                Responses of requests with caching on are listed here.
              </PanelEmpty>
            ) : (
              <StatsTable
                label="Cached endpoints"
                columns={[
                  { label: "Endpoint" },
                  { label: "Entries", align: "right", width: "64px" },
                  { label: "Share", width: "30%" },
                  { label: "Size", align: "right", width: "84px" },
                ]}
              >
                {cached.slice(0, TOP_ENDPOINTS).map((item) => (
                  <StatsRow key={item.key}>
                    <StatsCell>
                      <EndpointCell method={item.method} endpoint={item.endpoint} />
                    </StatsCell>
                    <StatsCell align="right" className="text-zinc-100">
                      {item.stats.cacheEntries.size}
                    </StatsCell>
                    <StatsCell>
                      <Share
                        value={item.stats.generalStats.cacheSize}
                        biggest={cached[0].stats.generalStats.cacheSize}
                        total={generalStats.cacheSize}
                      />
                    </StatsCell>
                    <StatsCell align="right">{formatSize(item.stats.generalStats.cacheSize)}</StatsCell>
                  </StatsRow>
                ))}
              </StatsTable>
            )}
            {cached.length > TOP_ENDPOINTS && (
              <p className="mt-2.5 text-[11px] text-zinc-600">
                {plural(cached.length - TOP_ENDPOINTS, "more endpoint")} holding less
              </p>
            )}
          </Panel>

          <Panel
            title="Not cached"
            hint={notCached.length > 0 ? "requests with caching off" : undefined}
            className="flex-1"
          >
            {notCached.length === 0 ? (
              <PanelEmpty icon={PackageOpen} title="Nothing skipped the cache">
                Endpoints whose responses were not stored show up here.
              </PanelEmpty>
            ) : (
              <StatsTable
                label="Not cached endpoints"
                columns={[
                  { label: "Endpoint" },
                  { label: "Entries", align: "right", width: "64px" },
                  { label: "Share", width: "30%" },
                  { label: "Size", align: "right", width: "84px" },
                ]}
              >
                {notCached.slice(0, TOP_ENDPOINTS).map((item) => (
                  <StatsRow key={item.key}>
                    <StatsCell>
                      <EndpointCell method={item.method} endpoint={item.endpoint} />
                    </StatsCell>
                    <StatsCell align="right" className="text-zinc-100">
                      {item.stats.notCachedEntries.size}
                    </StatsCell>
                    <StatsCell>
                      <Share
                        value={item.stats.generalStats.notCachedSize}
                        biggest={notCached[0].stats.generalStats.notCachedSize}
                        total={notCachedSize}
                        color="#74747c"
                      />
                    </StatsCell>
                    <StatsCell align="right">{formatSize(item.stats.generalStats.notCachedSize)}</StatsCell>
                  </StatsRow>
                ))}
              </StatsTable>
            )}
            {notCached.length > TOP_ENDPOINTS && (
              <p className="mt-2.5 text-[11px] text-zinc-600">
                {plural(notCached.length - TOP_ENDPOINTS, "more endpoint")} holding less
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
};
