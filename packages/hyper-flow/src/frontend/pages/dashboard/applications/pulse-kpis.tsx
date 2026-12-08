import type { ReactNode } from "react";

import { formatCount, formatDuration, formatPercent } from "./pulse.utils";
import type { AppPulse } from "./use-pulse";
import type { Tone } from "@/components/module/status";
import { toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";
import { getPercentile } from "@/store/applications/network-stats.store";

type Kpi = {
  label: string;
  value: ReactNode;
  unit?: string;
  tone?: Tone;
  note: ReactNode;
  noteTone?: Tone;
};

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

  const items: Kpi[] = [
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

  return (
    <dl
      aria-label="Totals"
      className="grid grid-cols-3 overflow-hidden rounded-xl border border-white/[0.055] bg-white/[0.018] xl:grid-cols-6"
    >
      {items.map((item, index) => (
        <div
          key={item.label}
          className={cn(
            "flex flex-col gap-1 border-white/[0.055] px-4 py-3.5",
            index > 0 && "border-l",
            // Three per row below xl: the second row starts without a left rule and gets a top one
            index % 3 === 0 && "max-xl:border-l-0",
            index >= 3 && "max-xl:border-t",
          )}
        >
          <dt className="text-[11px] text-zinc-500">{item.label}</dt>
          <dd
            style={item.tone ? toneStyle(item.tone) : undefined}
            className={cn(
              "text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-zinc-100",
              item.tone && "text-(--t)",
            )}
          >
            {item.value}
            {item.unit && <small className="ml-1 text-[11.5px] font-medium text-zinc-500">{item.unit}</small>}
          </dd>
          <dd
            style={item.noteTone ? toneStyle(item.noteTone) : undefined}
            className={cn("truncate text-[11px] text-zinc-500", item.noteTone && "text-(--t)")}
          >
            {item.note}
          </dd>
        </div>
      ))}
    </dl>
  );
};
