import { Atom, Hourglass } from "lucide-react";
import { useMemo } from "react";

import { countRequestStates, getQueueMethod } from "../queues/queues.utils";
import { EndpointCell, Panel, PanelEmpty, ShareBar, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import { formatMsShort, toWidth } from "./stats.utils";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { Dash, StatusGlyph } from "@/components/module/status";
import { cn } from "@/lib/utils";
import { formatCount, formatPercent } from "@/pages/dashboard/applications/pulse.utils";
import { useQueueStatsStore } from "@/store/applications/queue-stats.store";
import { useQueueStore } from "@/store/applications/queue.store";
import { getQueueStatus, QueueStatus, queueStatusLook } from "@/utils/queue.status.utils";

/** The queues shown in the ranking, the busiest first. */
const TOP_QUEUES = 8;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How the dispatchers did: what went through each queue, what failed and what waits right now. */
export const StatsQueues = ({ name }: { name: string }) => {
  const queues = useQueueStore((state) => state.applications[name].queues);
  const stats = useQueueStatsStore((state) => state.applications[name]?.stats);

  const rows = useMemo(() => {
    const keys = new Set([...queues.keys(), ...(stats?.keys() ?? [])]);
    return [...keys].map((queryKey) => {
      const queue = queues.get(queryKey);
      const method = queue ? getQueueMethod(queue) : queryKey.split("_")[0];
      return {
        queryKey,
        method,
        // Query keys read `GET_/users_`: the method goes in its tag
        endpoint: queryKey.startsWith(`${method}_`) ? queryKey.slice(method.length + 1) : queryKey,
        status: queue ? getQueueStatus(queue) : QueueStatus.IDLE,
        requests: queue ? countRequestStates(queue) : { running: 0, waiting: 0, paused: 0 },
        stats: stats?.get(queryKey) ?? null,
      };
    });
  }, [queues, stats]);

  const processed = rows.reduce((sum, row) => sum + (row.stats?.totalRequests ?? 0), 0);
  const failed = rows.reduce((sum, row) => sum + (row.stats?.totalRequestsFailed ?? 0), 0);
  const succeeded = rows.reduce((sum, row) => sum + (row.stats?.totalRequestsSuccess ?? 0), 0);
  const running = rows.filter((row) => row.status === QueueStatus.RUNNING).length;
  const stopped = rows.filter((row) => row.status === QueueStatus.STOPPED).length;
  const waiting = rows.reduce((sum, row) => sum + row.requests.waiting + row.requests.paused, 0);
  // Weighted by requests, so one slow request in a quiet queue does not decide the number
  const average = processed
    ? rows.reduce((sum, row) => sum + (row.stats ? row.stats.avgResponseTime * row.stats.totalRequests : 0), 0) /
      processed
    : null;

  const busiest = useMemo(
    () =>
      rows
        .flatMap((row) => (row.stats?.totalRequests ? [{ ...row, stats: row.stats }] : []))
        .toSorted((a, b) => b.stats.totalRequests - a.stats.totalRequests),
    [rows],
  );
  const busiestCount = busiest[0]?.stats.totalRequests ?? 0;
  const busy = rows.filter((row) => row.requests.running + row.requests.waiting + row.requests.paused > 0);

  const kpis: StripKpi[] = [
    {
      label: "Queues",
      value: rows.length,
      note: rows.length > 0 ? `${running} running` : "No queues yet",
    },
    {
      label: "Waiting",
      value: waiting,
      tone: waiting ? "info" : undefined,
      note: waiting ? `In ${plural(busy.length, "queue")}` : "Nothing waits",
    },
    {
      label: "Stopped",
      value: stopped,
      tone: stopped ? "orange" : undefined,
      note: stopped ? "Requests stay until started" : "All queues run",
    },
    {
      label: "Processed",
      value: formatCount(processed),
      note: processed ? `${formatPercent(succeeded, processed)} succeeded` : "No finished requests",
    },
    {
      label: "Failed",
      value: failed,
      tone: failed ? "err" : undefined,
      note: failed ? `${formatPercent(failed, processed)} of requests` : "None so far",
    },
    {
      label: "Average time",
      value: average === null ? "–" : formatMsShort(average),
      note: "Per processed request",
    },
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="stats-queues">
      <KpiStrip label="Queue totals" items={kpis} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel title="Busiest queues" hint={busiest.length > 0 ? `${busiest.length} · by requests` : undefined}>
          {busiest.length === 0 ? (
            <PanelEmpty icon={Atom} title="Nothing processed yet">
              Queues are ranked here once their first request finishes.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Queues by requests"
              columns={[
                { label: "Queue" },
                { label: "Share", width: "22%" },
                { label: "Requests", align: "right", width: "72px" },
                { label: "Failed", align: "right", width: "56px" },
                { label: "Avg time", align: "right", width: "72px" },
              ]}
            >
              {busiest.slice(0, TOP_QUEUES).map((row) => {
                const rowStats = row.stats;
                return (
                  <StatsRow key={row.queryKey}>
                    <StatsCell>
                      <EndpointCell method={row.method} endpoint={row.endpoint} />
                    </StatsCell>
                    <StatsCell>
                      <ShareBar value={toWidth(rowStats.totalRequests, busiestCount)} />
                    </StatsCell>
                    <StatsCell align="right" className="text-zinc-100">
                      {rowStats.totalRequests}
                    </StatsCell>
                    <StatsCell align="right">
                      {rowStats.totalRequestsFailed ? (
                        <span className="text-red-400">{rowStats.totalRequestsFailed}</span>
                      ) : (
                        <Dash />
                      )}
                    </StatsCell>
                    <StatsCell align="right" className={cn(rowStats.avgResponseTime > 1000 && "text-amber-300")}>
                      {formatMsShort(rowStats.avgResponseTime)}
                    </StatsCell>
                  </StatsRow>
                );
              })}
            </StatsTable>
          )}
          {busiest.length > TOP_QUEUES && (
            <p className="mt-2.5 text-[11px] text-zinc-600">
              {plural(busiest.length - TOP_QUEUES, "more queue")} with fewer requests
            </p>
          )}
        </Panel>

        <Panel title="Right now" hint={busy.length > 0 ? `${busy.length} with requests` : undefined}>
          {busy.length === 0 ? (
            <PanelEmpty icon={Hourglass} title="Nothing in the queues">
              Requests show up here while they run or wait for their turn.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Queues with requests"
              columns={[
                { label: "Queue" },
                { label: "Running", align: "right", width: "64px" },
                { label: "Waiting", align: "right", width: "64px" },
                { label: "Paused", align: "right", width: "60px" },
              ]}
            >
              {busy.map((row) => (
                <StatsRow key={row.queryKey}>
                  <StatsCell>
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusGlyph status={queueStatusLook[row.status]} />
                      <span className="truncate font-mono text-xs text-zinc-200" title={row.queryKey}>
                        {row.queryKey}
                      </span>
                    </span>
                  </StatsCell>
                  <StatsCell align="right">{row.requests.running || <Dash />}</StatsCell>
                  <StatsCell align="right">{row.requests.waiting || <Dash />}</StatsCell>
                  <StatsCell align="right">
                    {row.requests.paused ? <span className="text-orange-300">{row.requests.paused}</span> : <Dash />}
                  </StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
        </Panel>
      </div>
    </div>
  );
};
