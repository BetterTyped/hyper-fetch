import { useParams } from "@tanstack/react-router";
import { Atom, Boxes, ChartColumn, Database, Earth, Radio, Settings2 } from "lucide-react";

import logo from "../../../../assets/images/icon.png";
import { Rail, RailLink, RailSeparator } from "@/components/app/rail/rail";
import { useNetworkStore } from "@/store/applications/network.store";
import { getStatus, Status } from "@/utils/request.status.utils";

/** The application's pages: the modules first, then its stats and settings. */
export function ApplicationSidebar() {
  const { applicationName = "" } = useParams({ strict: false });
  const params = { applicationName };
  const inFlight = useNetworkStore(
    (state) =>
      state.applications[applicationName]?.requests.filter((item) => getStatus(item) === Status.IN_PROGRESS).length ??
      0,
  );

  return (
    <Rail footer={<img src={logo} alt="HyperFlow" className="mb-1 mt-2 size-9" />}>
      <RailLink
        testId="nav-network"
        to="/applications/$applicationName/network"
        params={params}
        icon={Earth}
        label="Network"
        badge={{ count: inFlight, tone: "info" }}
      />
      <RailLink
        testId="nav-sockets"
        to="/applications/$applicationName/sockets"
        params={params}
        icon={Radio}
        label="Sockets"
      />
      <RailLink
        testId="nav-cache"
        to="/applications/$applicationName/cache"
        params={params}
        icon={Boxes}
        label="Cache"
      />
      <RailLink
        testId="nav-queues"
        to="/applications/$applicationName/queues"
        params={params}
        icon={Atom}
        label="Queues"
      />
      <RailLink testId="nav-db" to="/applications/$applicationName/db" params={params} icon={Database} label="DB" />
      <RailSeparator />
      <RailLink
        testId="nav-stats"
        to="/applications/$applicationName/stats"
        params={params}
        icon={ChartColumn}
        label="Stats"
      />
      <RailLink
        testId="nav-settings"
        to="/applications/$applicationName/settings"
        params={params}
        icon={Settings2}
        label="Settings"
      />
    </Rail>
  );
}
