import type { CSSProperties, ReactNode } from "react";

import type { Tone } from "./status";
import { toneStyle } from "./status";
import { cn } from "@/lib/utils";

export type StripKpi = {
  label: string;
  value: ReactNode;
  /** Drawn smaller after the value, e.g. `ms` */
  unit?: string;
  tone?: Tone;
  /** A short line under the value that explains it, e.g. `4 of 7 succeeded` */
  note?: ReactNode;
  noteTone?: Tone;
};

/**
 * The headline numbers of a page, in one framed strip split by thin rules. It shows them all in one row when there is
 * room, and in two rows of half as many when there is not.
 */
export const KpiStrip = ({ label, items }: { label: string; items: StripKpi[] }) => {
  const columns = { "--all": items.length, "--half": Math.ceil(items.length / 2) } as CSSProperties;
  return (
    <div className="@container/strip overflow-hidden rounded-xl border border-white/[0.055] bg-white/[0.018]">
      {/* Every cell draws its right and bottom rule; the negative margin hides the ones on the outer edges */}
      <dl
        aria-label={label}
        style={columns}
        className="-mb-px -mr-px grid grid-cols-[repeat(var(--half),minmax(0,1fr))] @[820px]/strip:grid-cols-[repeat(var(--all),minmax(0,1fr))]"
      >
        {items.map((item) => (
          <div
            key={item.label}
            className="flex min-w-0 flex-col gap-1 border-b border-r border-white/[0.055] px-4 py-3.5"
          >
            <dt className="truncate text-[11px] text-zinc-500">{item.label}</dt>
            <dd
              style={item.tone ? toneStyle(item.tone) : undefined}
              className={cn(
                "truncate text-[17px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-zinc-100",
                item.tone && "text-(--t)",
              )}
            >
              {item.value}
              {item.unit && <small className="ml-1 text-[11.5px] font-medium text-zinc-500">{item.unit}</small>}
            </dd>
            {item.note !== undefined && (
              <dd
                style={item.noteTone ? toneStyle(item.noteTone) : undefined}
                className={cn("truncate text-[11px] text-zinc-500", item.noteTone && "text-(--t)")}
              >
                {item.note}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
};
