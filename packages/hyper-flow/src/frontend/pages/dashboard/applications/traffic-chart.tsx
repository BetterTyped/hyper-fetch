import type { MouseEvent } from "react";
import { useState } from "react";

import { BUCKET_COUNT, BUCKET_MS } from "./pulse.utils";
import { cn } from "@/lib/utils";

export type TrafficSeries = { name: string; color: string; values: number[] };

const WIDTH = 1000;
const HEIGHT = 150;
const STEP = WIDTH / (BUCKET_COUNT - 1);
const axis = ["−5m", "−4m", "−3m", "−2m", "−1m", "now"];

const x = (index: number) => (index * STEP).toFixed(1);

/** How long ago a bucket started, e.g. `2m 15s ago`. */
const getAgo = (index: number) => {
  const seconds = ((BUCKET_COUNT - 1 - index) * BUCKET_MS) / 1000;
  if (!seconds) {
    return "Now";
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes ? `${minutes}m ` : ""}${rest ? `${rest}s ` : ""}ago`;
};

/** Each series stacked on the ones before it, as the bottom and top of its band. */
const stack = (series: TrafficSeries[]) => {
  const total = Array.from({ length: BUCKET_COUNT }, () => 0);
  const layers = series.map((item) => {
    const bottom = [...total];
    item.values.forEach((value, index) => {
      total[index] += value;
    });
    return { ...item, bottom, top: [...total] };
  });
  return { layers, total };
};

/** Requests of every live app over the last 5 minutes, stacked so the top line is the total. */
export const TrafficChart = ({
  series,
  title = "Traffic",
  unit = "requests",
}: {
  series: TrafficSeries[];
  title?: string;
  /** What the chart counts, e.g. `messages` */
  unit?: string;
}) => {
  const [hovered, setHovered] = useState<number | null>(null);
  const { layers, total } = stack(series);
  const peak = Math.max(...total, 0);
  const max = Math.max(peak * 1.1, 4);
  const y = (value: number) => (HEIGHT - (value / max) * HEIGHT).toFixed(1);

  const onMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) {
      return;
    }
    const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    setHovered(Math.round(ratio * (BUCKET_COUNT - 1)));
  };

  return (
    <section aria-label={title} className="rounded-xl border border-white/[0.055] bg-white/[0.018] px-4 pb-2.5 pt-3.5">
      <header className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold tracking-[.02em] text-zinc-500">
        {title}
        <span className="font-mono font-medium text-zinc-600">{unit} / 5s · last 5 min</span>
        <ul aria-label="Legend" className="ml-auto flex min-w-0 flex-wrap justify-end gap-x-3.5 gap-y-1 font-medium">
          {series.map((item) => (
            <li key={item.name} className="flex items-center gap-1.5 text-zinc-400">
              <i aria-hidden className="size-2 rounded-[2px]" style={{ background: item.color }} />
              <span className="max-w-[160px] truncate">{item.name}</span>
            </li>
          ))}
        </ul>
      </header>

      <div className="relative" onMouseMove={onMouseMove} onMouseLeave={() => setHovered(null)}>
        <svg
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="block"
          role="img"
          aria-label={`${total.reduce((sum, value) => sum + value, 0)} ${unit} in the last 5 minutes`}
        >
          {[0.25, 0.5, 0.75].map((fraction) => (
            <line
              key={fraction}
              x1="0"
              x2={WIDTH}
              y1={HEIGHT * fraction}
              y2={HEIGHT * fraction}
              stroke="rgba(255,255,255,.045)"
              strokeDasharray="2 4"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {layers.map((layer) => {
            const top = layer.top.map((value, index) => `${index ? "L" : "M"}${x(index)} ${y(value)}`).join("");
            const bottom = layer.bottom
              .map((_, index) => {
                const reversed = BUCKET_COUNT - 1 - index;
                return `L${x(reversed)} ${y(layer.bottom[reversed])}`;
              })
              .join("");
            return (
              <g key={layer.name}>
                <path d={`${top}${bottom}Z`} fill={layer.color} fillOpacity=".14" />
                <path
                  d={top}
                  fill="none"
                  stroke={layer.color}
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>

        {!peak && (
          <p className="pointer-events-none absolute inset-0 grid place-items-center text-[12px] text-zinc-600">
            {series.length > 0 ? `No ${unit} in the last 5 minutes` : "Traffic shows up here when an app connects"}
          </p>
        )}

        {hovered !== null && series.length > 0 && (
          <>
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-px bg-white/15"
              style={{ left: `${(hovered / (BUCKET_COUNT - 1)) * 100}%` }}
            />
            <div
              role="tooltip"
              className={cn(
                "pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-lg border border-white/[0.08] bg-zinc-900/95 px-2.5 py-2 text-[11.5px] shadow-[0_12px_30px_-10px_rgba(0,0,0,.7)] backdrop-blur",
                hovered > BUCKET_COUNT / 2 ? "-translate-x-[calc(100%+10px)]" : "translate-x-2.5",
              )}
              style={{ left: `${(hovered / (BUCKET_COUNT - 1)) * 100}%` }}
            >
              <div className="mb-1 text-[10.5px] font-medium text-zinc-500">{getAgo(hovered)}</div>
              {layers.map((layer) => (
                <div key={layer.name} className="flex items-center gap-2 text-zinc-300">
                  <i aria-hidden className="size-2 flex-none rounded-[2px]" style={{ background: layer.color }} />
                  <span className="min-w-0 flex-1 truncate">{layer.name}</span>
                  <b className="font-semibold tabular-nums text-zinc-100">{layer.values[hovered]}</b>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div aria-hidden className="mt-1 flex justify-between font-mono text-[10.5px] text-zinc-600">
        {axis.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </section>
  );
};
