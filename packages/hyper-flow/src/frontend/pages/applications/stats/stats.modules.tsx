import { StatsCache } from "./stats.cache";
import { StatsDb } from "./stats.db";
import { StatsOverview } from "./stats.overview";
import { StatsPerformance } from "./stats.performance";
import { StatsQueues } from "./stats.queues";
import { StatsSockets } from "./stats.sockets";
import { ModuleStats } from "@/components/module/module";
import { usePulseClock } from "@/pages/dashboard/applications/use-pulse";

/*
 * The Stats view of each module, opened from the Stats item of its navigator. The clock lives here, so the list of a
 * module does not render again on every tick while its numbers are closed.
 */

export const NetworkModuleStats = ({ name }: { name: string }) => {
  const now = usePulseClock();
  return (
    <ModuleStats label="Network stats">
      <div className="flex flex-col gap-3">
        <StatsOverview name={name} now={now} />
        <StatsPerformance name={name} />
      </div>
    </ModuleStats>
  );
};

export const CacheModuleStats = ({ name }: { name: string }) => {
  const now = usePulseClock();
  return (
    <ModuleStats label="Cache stats">
      <StatsCache name={name} now={now} />
    </ModuleStats>
  );
};

export const SocketsModuleStats = ({ name }: { name: string }) => {
  const now = usePulseClock();
  return (
    <ModuleStats label="Sockets stats">
      <StatsSockets name={name} now={now} />
    </ModuleStats>
  );
};

export const QueuesModuleStats = ({ name }: { name: string }) => {
  return (
    <ModuleStats label="Queues stats">
      <StatsQueues name={name} />
    </ModuleStats>
  );
};

export const DbModuleStats = ({ name }: { name: string }) => {
  return (
    <ModuleStats label="Db stats">
      <StatsDb name={name} />
    </ModuleStats>
  );
};
