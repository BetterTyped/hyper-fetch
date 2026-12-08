import { Gauge, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { EndpointCell, Panel, PanelEmpty, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import {
  formatMsShort,
  getEntryEndpoint,
  getLatencyHistogram,
  getLatencyPosition,
  LATENCY_EDGES,
  latencyLabels,
  toWidth,
} from "./stats.utils";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { MethodTag } from "@/components/module/status";
import { getMethodColor } from "@/components/ui/method";
import { cn } from "@/lib/utils";
import { formatCount, formatDuration } from "@/pages/dashboard/applications/pulse.utils";
import { useMethodStatsStore } from "@/store/applications/method-stats.store";
import { getPercentile, useNetworkStatsStore } from "@/store/applications/network-stats.store";
import { formatSize } from "@/utils/size.utils";

const TOP_SLOWEST = 8;

/** The phases of a request, named and colored as in the request inspector's timing bar. */
const phaseLooks = {
  queued: { label: "Queued", color: "#74747c", hint: "Waiting in the queue for its turn" },
  preparing: { label: "Preparing", color: "#a78bfa", hint: "Adapter building and sending the request" },
  server: { label: "Server", color: "#4ade80", hint: "Waiting for the response to arrive" },
};

const percentileLooks = [
  { label: "p50", color: "#e4e4e7" },
  { label: "p95", color: "#facc15" },
  { label: "p99", color: "#fb923c" },
] as const;

/** How quickly the app gets its answers: percentiles, the shape of the latency, where time goes, what is slow. */
export const StatsPerformance = ({ name }: { name: string }) => {
  const { networkStats, networkEntries, responseTimeSamples } = useNetworkStatsStore(
    useShallow((state) => state.applications[name]),
  );
  const methodsStats = useMethodStatsStore((state) => state.applications[name].methodsStats);
  const hasSamples = responseTimeSamples.length > 0;
  const total = networkStats.totalRequests;

  const percentiles = useMemo(
    () =>
      percentileLooks.map((look) => ({
        ...look,
        value: getPercentile(responseTimeSamples, Number(look.label.slice(1))),
      })),
    [responseTimeSamples],
  );

  const time = (ms: number) => (hasSamples || total ? formatDuration(ms) : null);
  const [p50, p95, p99] = percentiles.map((item) => (hasSamples ? formatDuration(item.value) : null));
  const average = time(networkStats.avgResponseTime);
  const slowest = time(networkStats.highestResponseTime);
  const fastest = time(networkStats.lowestResponseTime);

  const kpis: StripKpi[] = [
    { label: "p50", value: p50?.value ?? "–", unit: p50?.unit, note: "Median response" },
    { label: "p95", value: p95?.value ?? "–", unit: p95?.unit, note: "95% are faster" },
    { label: "p99", value: p99?.value ?? "–", unit: p99?.unit, note: "99% are faster" },
    {
      label: "Average",
      value: average?.value ?? "–",
      unit: average?.unit,
      note: total ? `Mean of ${formatCount(total)} responses` : "No responses yet",
    },
    { label: "Slowest", value: slowest?.value ?? "–", unit: slowest?.unit, note: "Longest response" },
    { label: "Fastest", value: fastest?.value ?? "–", unit: fastest?.unit, note: "Shortest response" },
  ];

  const slowestEndpoints = useMemo(
    () =>
      [...networkEntries.entries()]
        .map(([key, entry]) => ({
          key,
          method: entry.method,
          endpoint: getEntryEndpoint(key, entry.method),
          stats: entry.stats,
        }))
        .toSorted((a, b) => b.stats.avgResponseTime - a.stats.avgResponseTime),
    [networkEntries],
  );
  // One scale for every row, so the ranges compare at a glance
  const scale = Math.max(...slowestEndpoints.map((item) => item.stats.highestResponseTime), 0);

  const methods = useMemo(
    () =>
      [...methodsStats.values()]
        .map(({ method, methodStats }) => ({ method, stats: methodStats }))
        .toSorted((a, b) => b.stats.avgResponseTime - a.stats.avgResponseTime),
    [methodsStats],
  );
  const slowestMethod = methods[0]?.stats.avgResponseTime ?? 0;

  const phases = [
    { ...phaseLooks.queued, ms: networkStats.avgQueueTime },
    { ...phaseLooks.preparing, ms: networkStats.avgProcessingTime },
    { ...phaseLooks.server, ms: networkStats.avgResponseTime },
  ];
  const phasesTotal = phases.reduce((sum, phase) => sum + Math.max(0, phase.ms), 0);

  return (
    <div className="flex flex-col gap-3">
      <KpiStrip label="Response times" items={kpis} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel
          title="Latency"
          hint={hasSamples ? `latest ${formatCount(responseTimeSamples.length)} responses · ms` : undefined}
          aside={
            hasSamples && (
              <ul aria-label="Percentiles" className="flex items-center gap-3 text-[11px] font-medium text-zinc-400">
                {percentiles.map((item) => (
                  <li key={item.label} className="flex items-center gap-1.5">
                    <i aria-hidden className="h-2.5 w-px" style={{ background: item.color }} />
                    {item.label}
                  </li>
                ))}
              </ul>
            )
          }
        >
          {hasSamples ? (
            <LatencyHistogram samples={responseTimeSamples} percentiles={percentiles} />
          ) : (
            <PanelEmpty icon={Timer} title="No responses yet">
              The spread of response times shows up here with the first finished request.
            </PanelEmpty>
          )}
        </Panel>

        <Panel title="Where time goes" hint={total ? "average per request" : undefined}>
          {total ? (
            <div className="flex flex-1 flex-col justify-center gap-4 pt-1">
              <div aria-hidden className="flex h-2.5 gap-[3px] overflow-hidden rounded-full">
                {phases.map((phase) => (
                  <i
                    key={phase.label}
                    className="block h-full min-w-[3px] rounded-[2px]"
                    style={{ background: phase.color, flex: Math.max(phase.ms, phasesTotal * 0.01) }}
                  />
                ))}
              </div>
              <dl className="flex flex-col gap-2.5">
                {phases.map((phase) => (
                  <div key={phase.label} className="flex items-start gap-2.5 text-[12.5px]">
                    <i
                      aria-hidden
                      className="mt-[5px] size-2 flex-none rounded-[2px]"
                      style={{ background: phase.color }}
                    />
                    <div className="min-w-0 flex-1">
                      <dt className="font-medium text-zinc-200">{phase.label}</dt>
                      <p className="truncate text-[11px] text-zinc-500">{phase.hint}</p>
                    </div>
                    <dd className="text-right tabular-nums">
                      <span className="text-zinc-100">{formatMsShort(phase.ms)}</span>
                      <span className="block text-[11px] text-zinc-500">
                        {Math.round(toWidth(phase.ms, phasesTotal))}%
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : (
            <PanelEmpty icon={Gauge} title="Nothing measured yet">
              Each request&apos;s time splits into queue, preparation and server time.
            </PanelEmpty>
          )}
        </Panel>
      </div>

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel title="Slowest endpoints" hint={slowestEndpoints.length > 0 ? "by average time" : undefined}>
          {slowestEndpoints.length === 0 ? (
            <PanelEmpty icon={Timer} title="No endpoints measured">
              Endpoints are ranked by their average response time.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Slowest endpoints"
              columns={[
                { label: "Endpoint" },
                { label: "Range", width: "26%" },
                { label: "Avg", align: "right", width: "68px" },
                { label: "Max", align: "right", width: "68px" },
                { label: "Avg size", align: "right", width: "76px" },
              ]}
            >
              {slowestEndpoints.slice(0, TOP_SLOWEST).map((item) => (
                <StatsRow key={item.key}>
                  <StatsCell>
                    <EndpointCell method={item.method} endpoint={item.endpoint} />
                  </StatsCell>
                  <StatsCell>
                    <TimeRange
                      lowest={item.stats.lowestResponseTime}
                      average={item.stats.avgResponseTime}
                      highest={item.stats.highestResponseTime}
                      scale={scale}
                    />
                  </StatsCell>
                  <StatsCell
                    align="right"
                    className={cn("text-zinc-100", item.stats.avgResponseTime > 1000 && "text-amber-300")}
                  >
                    {formatMsShort(item.stats.avgResponseTime)}
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-400">
                    {formatMsShort(item.stats.highestResponseTime)}
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-400">
                    {formatSize(item.stats.avgResponseSize)}
                  </StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
        </Panel>

        <Panel title="By method" hint={methods.length > 0 ? "average time" : undefined}>
          {methods.length === 0 ? (
            <p className="py-3 text-[12px] text-zinc-600">Methods show up with the first finished request.</p>
          ) : (
            <ul aria-label="Average time by method" className="flex flex-col gap-3 pt-1">
              {methods.map((item) => (
                <li key={item.method} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-3">
                    <MethodTag method={item.method} />
                    <span className="flex-1 text-[11px] text-zinc-500">
                      {item.stats.totalRequests} request{item.stats.totalRequests === 1 ? "" : "s"} · max{" "}
                      {formatMsShort(item.stats.highestResponseTime)}
                    </span>
                    <span className="text-[12.5px] tabular-nums text-zinc-100">
                      {formatMsShort(item.stats.avgResponseTime)}
                    </span>
                  </div>
                  <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                    <i
                      className={cn("block h-full rounded-full opacity-85", getMethodColor(item.method).background)}
                      style={{ width: `${toWidth(item.stats.avgResponseTime, slowestMethod)}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
};

/** From the fastest to the slowest response of an endpoint, with a dot on its average. */
const TimeRange = ({
  lowest,
  average,
  highest,
  scale,
}: {
  lowest: number;
  average: number;
  highest: number;
  scale: number;
}) => {
  const left = toWidth(lowest, scale);
  const right = toWidth(highest, scale);
  return (
    <span
      className="relative block h-3"
      title={`${formatMsShort(lowest)} – ${formatMsShort(highest)}, ${formatMsShort(average)} on average`}
    >
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.07]" />
      <span
        aria-hidden
        className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-zinc-500/50"
        style={{ left: `${left}%`, width: `${Math.max(right - left, 0.5)}%` }}
      />
      <span
        aria-hidden
        className={cn(
          "absolute top-1/2 size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[#18181b]",
          average > 1000 ? "bg-amber-300" : "bg-zinc-100",
        )}
        style={{ left: `${toWidth(average, scale)}%` }}
      />
    </span>
  );
};

/** How many responses took how long, on bins that grow with the time, with the percentiles marked over them. */
const LatencyHistogram = ({
  samples,
  percentiles,
}: {
  samples: readonly number[];
  percentiles: { label: string; color: string; value: number }[];
}) => {
  const [hovered, setHovered] = useState<number | null>(null);
  const counts = useMemo(() => getLatencyHistogram(samples), [samples]);
  const peak = Math.max(...counts, 1);

  const describe = (index: number) => {
    const end = LATENCY_EDGES[index + 1];
    const range =
      end === undefined ? `${latencyLabels[index]}` : `${latencyLabels[index]} – ${latencyLabels[index + 1]}`;
    return `${range}${LATENCY_EDGES[index] < 1000 && (end ?? 0) <= 1000 ? " ms" : ""}`;
  };

  return (
    <figure className="flex flex-1 flex-col pt-2">
      <div className="relative h-[148px]" onMouseLeave={() => setHovered(null)}>
        {[0.25, 0.5, 0.75].map((fraction) => (
          <span
            key={fraction}
            aria-hidden
            className="absolute inset-x-0 border-t border-dashed border-white/[0.045]"
            style={{ top: `${fraction * 100}%` }}
          />
        ))}
        <ol aria-label="Responses by time" className="absolute inset-0 flex items-end gap-1.5">
          {counts.map((count, index) => (
            <li
              // The bins are fixed, their index is their identity
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              aria-label={`${describe(index)}: ${count}`}
              onMouseEnter={() => setHovered(index)}
              className="relative flex h-full flex-1 items-end"
            >
              <span
                className={cn(
                  "block w-full rounded-t-[3px] bg-[#60a5fa] transition-opacity",
                  count ? "min-h-[3px]" : "h-px bg-white/10",
                  hovered !== null && hovered !== index ? "opacity-40" : "opacity-80",
                )}
                style={count ? { height: `${(count / peak) * 100}%` } : undefined}
              />
            </li>
          ))}
        </ol>
        {percentiles.map((item, index) => (
          <span
            key={item.label}
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-px"
            style={{
              left: `${getLatencyPosition(item.value) * 100}%`,
              background: `linear-gradient(to bottom, ${item.color}, transparent)`,
            }}
          >
            <span
              className="absolute left-1 whitespace-nowrap rounded bg-zinc-900/90 px-1 font-mono text-[10px] font-medium"
              // One row each, so close percentiles do not cover each other
              style={{ color: item.color, top: index * 16 - 2 }}
            >
              {item.label} {formatMsShort(item.value)}
            </span>
          </span>
        ))}
        {hovered !== null && (
          <div
            role="tooltip"
            className={cn(
              "pointer-events-none absolute bottom-2 z-10 min-w-[120px] rounded-lg border border-white/[0.08] bg-zinc-900/95 px-2.5 py-2 text-[11.5px] shadow-[0_12px_30px_-10px_rgba(0,0,0,.7)] backdrop-blur",
              hovered >= counts.length / 2 ? "-translate-x-[calc(100%+8px)]" : "translate-x-2",
            )}
            style={{ left: `${((hovered + (hovered >= counts.length / 2 ? 0 : 1)) / counts.length) * 100}%` }}
          >
            <div className="mb-0.5 text-[10.5px] font-medium text-zinc-500">{describe(hovered)}</div>
            <b className="font-semibold tabular-nums text-zinc-100">{counts[hovered]}</b>
            <span className="ml-1 text-zinc-400">
              response{counts[hovered] === 1 ? "" : "s"} · {Math.round(toWidth(counts[hovered], samples.length))}%
            </span>
          </div>
        )}
      </div>
      <figcaption aria-hidden className="mt-1.5 flex gap-1.5 font-mono text-[10px] text-zinc-600">
        {latencyLabels.map((label) => (
          <span key={label} className="flex-1 truncate">
            {label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
};
