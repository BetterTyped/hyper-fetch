import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { Atom, Boxes, Database, Earth, Radio } from "lucide-react";

import type { ModuleId, ModuleSummary } from "./pulse.utils";
import { formatCount, modules } from "./pulse.utils";
import { toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";

/** Same icons, labels and pages as the rail of an application. */
const moduleLinks = {
  network: {
    label: "Network",
    icon: Earth,
    to: "/applications/$applicationName/network",
  },
  sockets: {
    label: "Sockets",
    icon: Radio,
    to: "/applications/$applicationName/sockets",
  },
  cache: {
    label: "Cache",
    icon: Boxes,
    to: "/applications/$applicationName/cache",
  },
  queues: {
    label: "Queues",
    icon: Atom,
    to: "/applications/$applicationName/queues",
  },
  db: { label: "DB", icon: Database, to: "/applications/$applicationName/db" },
} as const satisfies Record<ModuleId, { label: string; icon: LucideIcon; to: string }>;

/** A link into each module of the app, with its count. Modules the app does not use are dimmed. */
export const ModuleChips = ({
  applicationName,
  summaries,
}: {
  applicationName: string;
  summaries: Record<ModuleId, ModuleSummary | null>;
}) => {
  return (
    <nav aria-label={`${applicationName} modules`} className="flex flex-wrap gap-1">
      {modules.map((id) => {
        const { label, icon: Icon, to } = moduleLinks[id];
        const summary = summaries[id];
        return (
          <Link
            key={id}
            to={to}
            params={{ applicationName }}
            title={summary?.hint ?? "Not used by this app"}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "relative inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-white/[0.03] pl-2 pr-[9px] text-[11.5px] text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)] outline-none transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5),0_0_0_3px_rgba(251,198,70,.08)]",
              !summary && "opacity-40 hover:opacity-100",
            )}
          >
            <Icon className="size-[13px] text-zinc-500" />
            {label}
            {summary && <b className="font-semibold tabular-nums text-zinc-100">{formatCount(summary.count)}</b>}
            {summary?.attention && (
              <span
                role="img"
                aria-label="Needs attention"
                style={toneStyle(summary.attention)}
                className="ml-px size-[5px] rounded-full bg-(--t)"
              />
            )}
          </Link>
        );
      })}
    </nav>
  );
};
