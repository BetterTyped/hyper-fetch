import { Link } from "@tanstack/react-router";
import { ArrowUpRight, CircleCheck, Earth } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { formatSpan } from "../cache/cache.utils";
import { EndpointCell, Panel, PanelEmpty, ShareBar, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import { formatMsShort, getEntryEndpoint, toWidth } from "./stats.utils";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { Dash, toneColors } from "@/components/module/status";
import { getMethodColor } from "@/components/ui/method";
import { cn } from "@/lib/utils";
import { formatCount, formatDuration, formatPercent, getBuckets } from "@/pages/dashboard/applications/pulse.utils";
import { TrafficChart } from "@/pages/dashboard/applications/traffic-chart";
import { useErrorStatsStore } from "@/store/applications/error-stats.store";
import { useMethodStatsStore } from "@/store/applications/method-stats.store";
import { getPercentile, useNetworkStatsStore } from "@/store/applications/network-stats.store";
import { useNetworkStore } from "@/store/applications/network.store";
import { getStatus, Status } from "@/utils/request.status.utils";
import { formatSize } from "@/utils/size.utils";

/** The endpoints shown in the ranking, the busiest first. */
const TOP_ENDPOINTS = 8;
const TOP_FAILURES = 6;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The app at a glance: its totals, its traffic over the last minutes, where requests go and what fails. */
export const StatsOverview = ({ name, now }: { name: string; now: number }) => {
  const { networkStats, networkEntries, responseTimeSamples } = useNetworkStatsStore(
    useShallow((state) => state.applications[name]),
  );
  const requests = useNetworkStore((state) => state.applications[name].requests);
  const methodsStats = useMethodStatsStore((state) => state.applications[name].methodsStats);
  const { endpointErrorStats, statusErrorStats } = useErrorStatsStore(useShallow((state) => state.applications[name]));

  const total = networkStats.totalRequests;
  const succeeded = networkStats.totalRequestsSuccess;
  const failed = networkStats.totalRequestsFailed;

  const traffic = useMemo(() => {
    const done = requests.map((item) => ({ status: getStatus(item), timestamp: item.timestamp }));
    return [
      {
        name: "Failed",
        color: toneColors.err,
        values: getBuckets(
          done.filter((item) => item.status === Status.FAILED).map((item) => item.timestamp),
          now,
        ),
      },
      {
        name: "Succeeded",
        color: toneColors.ok,
        values: getBuckets(
          done.filter((item) => item.status === Status.SUCCESS).map((item) => item.timestamp),
          now,
        ),
      },
    ];
  }, [requests, now]);

  const lastMinute = requests.filter((item) => now - item.timestamp < 60_000).length;
  const median = responseTimeSamples.length > 0 ? formatDuration(getPercentile(responseTimeSamples, 50)) : null;
  const p95 = responseTimeSamples.length > 0 ? getPercentile(responseTimeSamples, 95) : null;

  const kpis: StripKpi[] = [
    {
      label: "Requests",
      value: formatCount(total),
      note: [
        `${lastMinute} in the last minute`,
        networkStats.totalRequestsCanceled ? `${networkStats.totalRequestsCanceled} canceled` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    },
    {
      label: "Success rate",
      value: total ? formatPercent(succeeded, total) : "–",
      note: total ? `${succeeded} of ${total} succeeded` : "No finished requests yet",
    },
    {
      label: "Failed",
      value: failed,
      tone: failed ? "err" : undefined,
      note: failed ? `${formatPercent(failed, total)} of requests` : "None so far",
    },
    {
      label: "Median time",
      value: median?.value ?? "–",
      unit: median?.unit,
      note: p95 === null ? "No responses yet" : `p95 ${formatMsShort(p95)}`,
    },
    {
      label: "Received",
      value: formatSize(networkStats.totalTransferredResponse),
      note: total ? `${formatSize(networkStats.avgResponseSize)} per response` : "Response bodies",
    },
    {
      label: "Sent",
      value: formatSize(networkStats.totalTransferredPayload),
      note: total ? `${formatSize(networkStats.avgPayloadSize)} per request` : "Request payloads",
    },
  ];

  const endpoints = useMemo(
    () =>
      [...networkEntries.entries()]
        .map(([key, entry]) => ({
          key,
          method: entry.method,
          endpoint: getEntryEndpoint(key, entry.method),
          stats: entry.stats,
        }))
        .toSorted((a, b) => b.stats.totalRequests - a.stats.totalRequests),
    [networkEntries],
  );
  const busiest = endpoints[0]?.stats.totalRequests ?? 0;

  const methods = useMemo(
    () =>
      [...methodsStats.values()]
        .map(({ method, methodStats }) => ({ method, stats: methodStats }))
        .toSorted((a, b) => b.stats.totalRequests - a.stats.totalRequests),
    [methodsStats],
  );

  const failures = useMemo(
    () =>
      [...endpointErrorStats.entries()]
        .filter(([, stats]) => stats.count > 0)
        .map(([key, stats]) => ({ key, ...stats, endpoint: getEntryEndpoint(key, stats.method) }))
        .toSorted((a, b) => b.count - a.count || b.lastOccurrence.getTime() - a.lastOccurrence.getTime()),
    [endpointErrorStats],
  );
  const statuses = useMemo(
    () =>
      [...statusErrorStats.entries()]
        .filter(([, stats]) => stats.count > 0)
        .toSorted(([, a], [, b]) => b.count - a.count),
    [statusErrorStats],
  );

  return (
    <div className="flex flex-col gap-3">
      <KpiStrip label="Totals" items={kpis} />
      <TrafficChart series={traffic} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel
          title="Endpoints"
          hint={endpoints.length > 0 ? `${endpoints.length} · by requests` : undefined}
          aside={
            <Link
              to="/applications/$applicationName/network"
              params={{ applicationName: name }}
              className="flex items-center gap-1 rounded-md text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-200"
            >
              Open Network
              <ArrowUpRight className="size-3" />
            </Link>
          }
        >
          {endpoints.length === 0 ? (
            <PanelEmpty icon={Earth} title="No requests yet">
              Endpoints are ranked here as soon as the app sends requests.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Endpoints by requests"
              columns={[
                { label: "Endpoint" },
                { label: "Share", width: "26%" },
                { label: "Requests", align: "right", width: "72px" },
                { label: "Failed", align: "right", width: "56px" },
                { label: "Avg time", align: "right", width: "72px" },
              ]}
            >
              {endpoints.slice(0, TOP_ENDPOINTS).map((item) => (
                <StatsRow key={item.key}>
                  <StatsCell>
                    <EndpointCell method={item.method} endpoint={item.endpoint} />
                  </StatsCell>
                  <StatsCell>
                    <span className="flex items-center gap-2.5">
                      <ShareBar value={toWidth(item.stats.totalRequests, busiest)} className="flex-1" />
                      <span className="w-10 text-right text-[11px] text-zinc-500">
                        {formatPercent(item.stats.totalRequests, total)}
                      </span>
                    </span>
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-100">
                    {item.stats.totalRequests}
                  </StatsCell>
                  <StatsCell align="right">
                    {item.stats.totalRequestsFailed ? (
                      <span className="text-red-400">{item.stats.totalRequestsFailed}</span>
                    ) : (
                      <Dash />
                    )}
                  </StatsCell>
                  <StatsCell align="right" className={cn(item.stats.avgResponseTime > 1000 && "text-amber-300")}>
                    {formatMsShort(item.stats.avgResponseTime)}
                  </StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
          {endpoints.length > TOP_ENDPOINTS && (
            <p className="mt-2.5 text-[11px] text-zinc-600">
              {plural(endpoints.length - TOP_ENDPOINTS, "more endpoint")} with fewer requests
            </p>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-3">
          <Panel title="Methods" hint={methods.length > 0 ? `${methods.length}` : undefined}>
            {methods.length === 0 ? (
              <p className="py-3 text-[12px] text-zinc-600">Methods show up with the first finished request.</p>
            ) : (
              <>
                <div aria-hidden className="mb-3 mt-1 flex h-2 gap-[3px] overflow-hidden rounded-full">
                  {methods.map((item) => (
                    <i
                      key={item.method}
                      className={cn("block h-full min-w-[3px] rounded-[2px]", getMethodColor(item.method).background)}
                      style={{ flex: item.stats.totalRequests }}
                    />
                  ))}
                </div>
                <ul aria-label="Methods" className="flex flex-col">
                  {methods.map((item) => (
                    <li key={item.method} className="flex h-7 items-center gap-2.5 text-[12.5px]">
                      <i
                        aria-hidden
                        className={cn("size-2 flex-none rounded-[2px]", getMethodColor(item.method).background)}
                      />
                      <span className="w-16 font-mono text-[11.5px] font-semibold text-zinc-200">{item.method}</span>
                      <span className="flex-1 tabular-nums text-zinc-300">
                        {item.stats.totalRequests}
                        <span className="ml-1.5 text-[11px] text-zinc-500">
                          {formatPercent(item.stats.totalRequests, total)}
                        </span>
                      </span>
                      <span className="tabular-nums text-zinc-400">{formatMsShort(item.stats.avgResponseTime)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>

          <Panel title="Failures" hint={failed ? plural(failed, "request") : undefined} className="flex-1">
            {failures.length === 0 ? (
              <PanelEmpty icon={CircleCheck} title="No failed requests">
                {total ? "Every finished request succeeded." : "Failures are listed here by endpoint and status."}
              </PanelEmpty>
            ) : (
              <>
                <ul aria-label="Status codes" className="mb-1 flex flex-wrap gap-1.5">
                  {statuses.map(([status, stats]) => (
                    <li
                      key={String(status)}
                      className="flex h-6 items-center gap-1.5 rounded-md bg-red-400/[0.08] px-2 text-[11.5px] shadow-[inset_0_0_0_1px_rgba(248,113,113,.18)]"
                    >
                      <b className="font-mono font-semibold text-red-300">{status || "No status"}</b>
                      <span className="tabular-nums text-zinc-400">×{stats.count}</span>
                    </li>
                  ))}
                </ul>
                <StatsTable
                  label="Failing endpoints"
                  columns={[
                    { label: "Endpoint" },
                    { label: "Status", width: "56px" },
                    { label: "Count", align: "right", width: "50px" },
                    { label: "Last", align: "right", width: "68px" },
                  ]}
                >
                  {failures.slice(0, TOP_FAILURES).map((item) => (
                    <StatsRow key={item.key}>
                      <StatsCell>
                        <EndpointCell method={item.method} endpoint={item.endpoint} />
                      </StatsCell>
                      <StatsCell className="font-mono text-xs text-red-400">{item.status || "–"}</StatsCell>
                      <StatsCell align="right" className="text-zinc-100">
                        {item.count}
                      </StatsCell>
                      <StatsCell align="right" className="text-[11.5px] text-zinc-500">
                        {now - item.lastOccurrence.getTime() < 1000
                          ? "now"
                          : `${formatSpan(now - item.lastOccurrence.getTime())} ago`}
                      </StatsCell>
                    </StatsRow>
                  ))}
                </StatsTable>
              </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
};
