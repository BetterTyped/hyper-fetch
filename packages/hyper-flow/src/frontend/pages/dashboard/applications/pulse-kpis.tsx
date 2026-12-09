import { formatCount, formatDuration, formatPercent } from "./pulse.utils";
import type { AppPulse } from "./use-pulse";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { getPercentile } from "@/store/applications/network-stats.store";

const getTrend = (current: number, previous: number) => {
  if (!previous) {
    return current ? "No traffic the minute before" : "Last minute";
  }
  const change = Math.round(((current - previous) / previous) * 100);
  if (!change) {
    return "Same as the minute before";
  }
  return `${change > 0 ? "↑" : "↓"} ${Math.abs(change)}% vs the minute before`;
};

const getSocketsNote = (open: number, reconnecting: number) => {
  if (reconnecting) {
    return `${reconnecting} reconnecting`;
  }
  return open ? "All connected" : "None open";
};

/** Totals for the live apps: how many are live, their traffic, failures, response time and sockets. */
export const PulseKpis = ({ live, total, pulses }: { live: string[]; total: number; pulses: AppPulse[] }) => {
  const requests = pulses.reduce((sum, pulse) => sum + pulse.requests, 0);
  const failed = pulses.reduce((sum, pulse) => sum + pulse.failed, 0);
  const perMinute = pulses.reduce((sum, pulse) => sum + pulse.perMinute, 0);
  const previousMinute = pulses.reduce((sum, pulse) => sum + pulse.previousMinute, 0);
  const samples = pulses.flatMap((pulse) => pulse.samples);
  const sockets = pulses.reduce((sum, pulse) => sum + pulse.openSockets, 0);
  const reconnecting = pulses.reduce((sum, pulse) => sum + pulse.reconnectingSockets, 0);
  const median = samples.length > 0 ? formatDuration(getPercentile(samples, 50)) : null;
  const offline = total - live.length;

  const items: StripKpi[] = [
    {
      label: "Live apps",
      value: live.length,
      unit: `/ ${total}`,
      note: offline ? `${offline} offline` : "All connected",
    },
    { label: "Requests", value: formatCount(requests), note: "This session" },
    {
      label: "Per minute",
      value: perMinute,
      note: getTrend(perMinute, previousMinute),
    },
    {
      label: "Failed",
      value: failed,
      tone: failed ? "err" : undefined,
      note: `${formatPercent(failed, requests)} of requests`,
    },
    {
      label: "Median time",
      value: median?.value ?? "–",
      unit: median?.unit,
      note: median ? `Latest ${formatCount(samples.length)} responses` : "No responses yet",
    },
    {
      label: "Open sockets",
      value: sockets,
      note: getSocketsNote(sockets, reconnecting),
      noteTone: reconnecting ? "orange" : undefined,
    },
  ];

  return <KpiStrip label="Totals" items={items} />;
};
