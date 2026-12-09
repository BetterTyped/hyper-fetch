import { ChartColumn } from "lucide-react";
import { useState } from "react";

import { StatsCache } from "./stats.cache";
import { StatsDb } from "./stats.db";
import { StatsOverview } from "./stats.overview";
import { StatsPerformance } from "./stats.performance";
import { StatsQueues } from "./stats.queues";
import { StatsSockets } from "./stats.sockets";
import type { StatsView } from "./stats.utils";
import { ModuleHeader, ModulePage, ModuleViews } from "@/components/module/module";
import { Pill } from "@/components/module/status";
import { AdapterIcon } from "@/components/ui/adapter-icon";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { usePulseClock } from "@/pages/dashboard/applications/use-pulse";

const views: { value: StatsView; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "performance", label: "Performance" },
  { value: "cache", label: "Cache" },
  { value: "sockets", label: "Sockets" },
  { value: "queues", label: "Queues" },
  { value: "db", label: "DB" },
];

/** The numbers of one app since HyperFlow started: traffic, failures, response times and the cache. */
export const ApplicationStats = () => {
  const { application } = useDevtools();
  const [view, setView] = useState<StatsView>("overview");
  // Moves with the stores and on every 5 second step, so charts slide and "ago" times stay true
  const now = usePulseClock();

  return (
    <ModulePage testId="stats-page">
      <ModuleHeader
        icon={ChartColumn}
        title="Stats"
        aside={
          <div className="flex min-w-0 items-center gap-2 pr-2 text-[11.5px] text-zinc-500">
            {application.environment !== application.name && (
              <Pill>
                <span data-testid="application-environment">{application.environment}</span>
              </Pill>
            )}
            <Pill>
              <AdapterIcon name={application.adapterName} className="size-3 text-zinc-500" />
              {application.adapterName}
            </Pill>
            <span className="min-w-0 truncate font-mono text-[11px]" title={application.url}>
              {application.url || "Not configured"}
            </span>
          </div>
        }
      >
        <ModuleViews views={views} value={view} onChange={setView} />
      </ModuleHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="@container/stats mx-auto w-full max-w-[1480px] px-4 pb-6 pt-4">
          {view === "overview" && <StatsOverview name={application.name} now={now} />}
          {view === "performance" && <StatsPerformance name={application.name} />}
          {view === "cache" && <StatsCache name={application.name} now={now} />}
          {view === "sockets" && <StatsSockets name={application.name} now={now} />}
          {view === "queues" && <StatsQueues name={application.name} />}
          {view === "db" && <StatsDb name={application.name} />}
        </div>
      </div>
    </ModulePage>
  );
};
