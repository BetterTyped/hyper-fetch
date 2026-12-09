import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useId } from "react";

import { MethodTag } from "@/components/module/status";
import { cn } from "@/lib/utils";

/** A framed part of the Stats page with a quiet title row, the same frame the home screen's traffic chart uses. */
export const Panel = ({
  title,
  hint,
  aside,
  children,
  className,
}: {
  title: string;
  /** A short mono note after the title, e.g. what a chart counts */
  hint?: ReactNode;
  /** Small actions or a legend on the right of the title */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) => {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn("flex min-w-0 flex-col rounded-xl border border-white/[0.055] bg-white/[0.018]", className)}
    >
      <header className="flex min-h-10 flex-none items-center gap-2 px-4 pt-1">
        <h2 id={id} className="text-[11px] font-semibold tracking-[.02em] text-zinc-500">
          {title}
        </h2>
        {hint !== undefined && <span className="truncate font-mono text-[10.5px] text-zinc-600">{hint}</span>}
        {aside && <div className="ml-auto flex min-w-0 items-center gap-3">{aside}</div>}
      </header>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">{children}</div>
    </section>
  );
};

/** What a panel says before it has anything to show. */
export const PanelEmpty = ({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) => {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 py-8 text-center text-[12px] text-zinc-500">
      <Icon className="mb-1.5 size-[18px] text-zinc-600" />
      <b className="font-medium text-zinc-300">{title}</b>
      {children && <p className="max-w-[300px]">{children}</p>}
    </div>
  );
};

/** A thin bar filled to `value` percent, on a faint track. */
export const ShareBar = ({
  value,
  color = "#60a5fa",
  className,
}: {
  value: number;
  color?: string;
  className?: string;
}) => {
  return (
    <span aria-hidden className={cn("block h-1.5 overflow-hidden rounded-full bg-white/[0.06]", className)}>
      <i className="block h-full rounded-full" style={{ width: `${value}%`, background: color, opacity: 0.85 }} />
    </span>
  );
};

/** The method tag and the endpoint, as the Network list draws them. */
export const EndpointCell = ({ method, endpoint }: { method: string; endpoint: string }) => {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <MethodTag method={method} />
      <span className="truncate font-mono text-xs text-zinc-200" title={endpoint}>
        {endpoint}
      </span>
    </span>
  );
};

export type StatsColumn = { label: string; align?: "right"; width?: string };

/** A compact table: small headers, rows split by hairlines, numbers right aligned. */
export const StatsTable = ({
  label,
  columns,
  children,
}: {
  label: string;
  columns: StatsColumn[];
  children: ReactNode;
}) => {
  return (
    <table aria-label={label} className="w-full table-fixed border-collapse text-[12.5px]">
      <colgroup>
        {columns.map((column) => (
          <col key={column.label} style={column.width ? { width: column.width } : undefined} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.label}
              scope="col"
              className={cn(
                "h-8 truncate px-2 text-left text-[10.5px] font-medium text-zinc-500 first:pl-0 last:pr-0",
                column.align === "right" && "text-right",
              )}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
};

export const StatsRow = ({ children }: { children: ReactNode }) => {
  return <tr className="h-9 border-t border-white/[0.045] transition-colors hover:bg-white/[0.02]">{children}</tr>;
};

export const StatsCell = ({
  children,
  align,
  className,
}: {
  children: ReactNode;
  align?: "right";
  className?: string;
}) => {
  return (
    <td
      className={cn(
        "truncate px-2 tabular-nums text-zinc-300 first:pl-0 last:pr-0",
        align === "right" && "text-right",
        className,
      )}
    >
      {children}
    </td>
  );
};
