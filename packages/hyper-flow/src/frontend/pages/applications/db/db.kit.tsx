import { Cloud, Eye, Laptop, Split } from "lucide-react";
import type { ReactNode } from "react";

import type { DbQuery } from "./db.utils";
import { formatClock, formatDate, opTones } from "./db.utils";
import { Pill, toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";

/* The small pieces the DB page and its inspectors share */

export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("font-mono text-xs", className)}>{children}</span>
);

/** The time of day, the full date shows on hover */
export const Time = ({ timestamp }: { timestamp: number }) => (
  <span className="font-mono text-xs" title={formatDate(timestamp)}>
    {formatClock(timestamp)}
  </span>
);

/** An insert, update or delete, in its own color */
export const OpTag = ({ op }: { op: string }) => (
  <span
    style={toneStyle(opTones[op] ?? "muted")}
    className="w-[46px] flex-none font-mono text-[10px] font-bold uppercase leading-none text-(--t)"
  >
    {op}
  </span>
);

/** How the db answers a query: from the rows it holds, or by asking a loader */
export const PlanPill = ({ plan }: { plan: DbQuery["plan"] }) => {
  if (plan.kind === "error") {
    return <Pill tone="err">No plan</Pill>;
  }
  if (plan.kind === "local") {
    return (
      <Pill tone="ok">
        <Laptop className="size-3" />
        Local only
      </Pill>
    );
  }
  if (plan.answeredLocally) {
    return (
      <Pill tone="ok">
        <Laptop className="size-3" />
        Local
      </Pill>
    );
  }
  if (plan.parts?.length) {
    return (
      <Pill tone="cyan">
        <Split className="size-3" />
        Split · {plan.parts.length}
      </Pill>
    );
  }
  return (
    <Pill tone="info">
      <Cloud className="size-3" />
      {plan.loader === undefined ? "Remote" : `Loader ${plan.loader}`}
    </Pill>
  );
};

/** A small table inside the inspector */
export const MiniTable = ({
  label,
  columns,
  children,
}: {
  label: string;
  columns: { header: string; width: string; align?: "right" }[];
  children: ReactNode;
}) => {
  const template = { gridTemplateColumns: columns.map((column) => column.width).join(" ") };
  return (
    <div role="table" aria-label={label} className="flex flex-col text-[12.5px]">
      <div
        role="row"
        style={template}
        className="grid h-7 items-center gap-x-3 border-b border-white/[0.055] text-[11px] font-medium text-zinc-500"
      >
        {columns.map((column) => (
          <span key={column.header} role="columnheader" className={cn(column.align === "right" && "text-right")}>
            {column.header}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
};

/** Subscribers of a query, with an eye like the other modules' observers */
export const Subscribers = ({ count }: { count: number }) => (
  <span className={cn("inline-flex items-center gap-1.5 tabular-nums", count === 0 && "text-zinc-600")}>
    <Eye className="size-3 text-zinc-500" />
    {count}
  </span>
);
