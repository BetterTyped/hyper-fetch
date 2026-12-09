import { useNavigate } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { AppCard } from "./app-card";
import { ConnectGhost } from "./connect-ghost";
import { OfflineList } from "./offline-list";
import { Onboarding } from "./onboarding";
import { PulseHeader } from "./pulse-header";
import { PulseKpis } from "./pulse-kpis";
import { getAppColors, matchesSearch } from "./pulse.utils";
import { TrafficChart } from "./traffic-chart";
import { usePulse } from "./use-pulse";
import { ListEmpty } from "@/components/module/module";
import { useApplications } from "@/store/applications/apps.store";
import { useConnectionStore } from "@/store/applications/connection.store";

/** The main screen: totals and traffic of the live apps, a card per live app and a row per offline one. */
export const Applications = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const applications = useApplications((state) => state.applications);
  // Select only the flags, so the page re-renders when an app connects or leaves and not on other connection changes
  const connected = useConnectionStore(
    useShallow((state) =>
      Object.fromEntries(Object.entries(state.connections).map(([name, connection]) => [name, connection.connected])),
    ),
  );

  const all = Object.values(applications);
  const live = all.filter((application) => connected[application.name]);
  const offline = all.filter((application) => !connected[application.name]);
  const liveNames = live.map((application) => application.name);
  const pulses = usePulse(all.map((application) => application.name));
  const colors = getAppColors(all.map((application) => application.name));

  const shownLive = live.filter((application) => matchesSearch(application, search));
  const shownOffline = offline.filter((application) => matchesSearch(application, search));
  const searching = !!search.trim();

  const onOpen = (applicationName: string) => {
    navigate({
      to: "/applications/$applicationName/network",
      params: { applicationName },
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PulseHeader live={live.length} offline={offline.length} search={search} onSearch={setSearch} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {all.length === 0 ? (
          <Onboarding />
        ) : (
          <div className="flex flex-col gap-3.5 px-5 pb-6 pt-[18px]">
            <PulseKpis live={liveNames} total={all.length} pulses={liveNames.map((name) => pulses[name])} />
            <TrafficChart
              series={liveNames.map((name) => ({
                name,
                color: colors[name],
                values: pulses[name].buckets,
              }))}
            />

            {searching && shownLive.length === 0 && shownOffline.length === 0 ? (
              <ListEmpty
                icon={SearchX}
                title="No apps match"
                description={`No name, environment, adapter or url contains "${search.trim()}".`}
              />
            ) : (
              <>
                {(!searching || shownLive.length > 0) && (
                  <section aria-labelledby="live-apps" className="flex flex-col gap-2">
                    <h2
                      id="live-apps"
                      className="flex items-center gap-2 text-[11px] font-semibold tracking-[.02em] text-zinc-500"
                    >
                      Live <span className="font-mono font-medium text-zinc-600">{shownLive.length}</span>
                    </h2>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {shownLive.map((application) => (
                        <AppCard
                          key={application.name}
                          application={application}
                          pulse={pulses[application.name]}
                          color={colors[application.name]}
                          onOpen={() => onOpen(application.name)}
                        />
                      ))}
                      {!searching && shownLive.length % 2 === 1 && <ConnectGhost />}
                      {!searching && shownLive.length === 0 && <ConnectGhost wide />}
                    </div>
                  </section>
                )}
                {shownOffline.length > 0 && <OfflineList applications={shownOffline} pulses={pulses} onOpen={onOpen} />}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
