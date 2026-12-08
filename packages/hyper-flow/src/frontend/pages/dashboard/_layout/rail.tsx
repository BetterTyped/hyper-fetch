import { AlertTriangle, BookOpen, LayoutGrid, MessageSquare, SlidersHorizontal } from "lucide-react";

import { Rail, RailExternal, RailLink } from "@/components/app/rail/rail";
import { CurrentVersion } from "@/components/ui/current-version";
import { useConnectionStore } from "@/store/applications/connection.store";
import { useSettings } from "@/store/general/settings.store";

/** Pages outside any application: the apps, the settings, then the docs and the version at the bottom. */
export function DashboardRail() {
  const crashed = useSettings((state) => state.serverStatus === "crashed");
  const live = useConnectionStore(
    (state) => Object.values(state.connections).filter((connection) => connection.connected).length,
  );

  return (
    <Rail
      footer={
        <>
          <RailExternal icon={BookOpen} label="Docs" href="https://hyperfetch.bettertyped.com/docs/hyper-flow" />
          <RailExternal
            icon={MessageSquare}
            label="Feedback"
            href="https://github.com/BetterTyped/hyper-fetch/discussions"
          />
          <CurrentVersion className="mt-1.5 min-h-0 border-0 px-1 py-0 font-mono text-[9.5px] font-medium text-zinc-600" />
        </>
      }
    >
      <RailLink testId="dashboard-nav-apps" to="/" icon={LayoutGrid} label="Apps" badge={{ count: live, tone: "ok" }} />
      <div className="relative">
        <RailLink testId="dashboard-nav-settings" to="/settings" icon={SlidersHorizontal} label="Settings" />
        {crashed && (
          <span
            role="img"
            aria-label="Server crashed"
            title="The server crashed. Open settings to restart it."
            className="pointer-events-none absolute right-[7px] top-[5px] grid size-[15px] animate-pulse place-items-center rounded-full bg-red-400 text-zinc-900 shadow-[0_0_0_2px_#1c1c1d]"
          >
            <AlertTriangle className="size-[9px]" strokeWidth={2.5} />
          </span>
        )}
      </div>
    </Rail>
  );
}
