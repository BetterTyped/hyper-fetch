import { Box, Earth, Layers, ListX } from "lucide-react";
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { NetworkModuleStats } from "../stats/stats.modules";
import { NetworkInspector } from "./network.inspector";
import type { NetworkScope } from "./network.utils";
import {
  countBy,
  formatClock,
  formatMs,
  getDuration,
  getEndpointTemplate,
  getStartedAt,
  getStatusCode,
  matchesScope,
  matchesStatus,
  sortRequests,
  splitMs,
  statusFilters,
} from "./network.utils";
import type { DataListColumn, DataListSort } from "@/components/module/data-list";
import { DataList } from "@/components/module/data-list";
import {
  FilterSegments,
  IconAction,
  Kpis,
  ListEmpty,
  ListSearch,
  ListToolbar,
  ModuleBody,
  ModuleHeader,
  ModulePage,
  Navigator,
  NavigatorItem,
  NavigatorSection,
  NavigatorStats,
} from "@/components/module/module";
import { Dash, MethodTag, StatusGlyph, Tag } from "@/components/module/status";
import { DocsButton } from "@/components/ui/docs-button";
import { getMethodColor } from "@/components/ui/method";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import type { DevtoolsRequestEvent } from "@/context/applications/types";
import { useSearch } from "@/hooks/use-search";
import { cn } from "@/lib/utils";
import { useNetworkStore } from "@/store/applications/network.store";
import { useModuleView } from "@/store/general/module-views.store";
import { getDisplayEndpoint } from "@/utils/endpoint.utils";
import { getStatus, requestStatusLook, Status } from "@/utils/request.status.utils";

export const ApplicationNetwork = () => {
  const { application, client } = useDevtools();
  const name = application.name;
  const { requests, filter, searchTerm, sort, detailsRequestId } = useNetworkStore(
    useShallow((state) => {
      const app = state.applications[name];
      return {
        requests: app.requests,
        filter: app.networkFilter,
        searchTerm: app.networkSearchTerm,
        sort: app.networkSort,
        detailsRequestId: app.detailsRequestId,
      };
    }),
  );
  const { setNetworkFilter, setNetworkSearchTerm, setNetworkSort, clearNetwork, openDetails, closeDetails } =
    useNetworkStore(
      useShallow((state) => ({
        setNetworkFilter: state.setNetworkFilter,
        setNetworkSearchTerm: state.setNetworkSearchTerm,
        setNetworkSort: state.setNetworkSort,
        clearNetwork: state.clearNetwork,
        openDetails: state.openDetails,
        closeDetails: state.closeDetails,
      })),
    );
  const [scope, setScope] = useState<NetworkScope>({ kind: "all" });
  const [view, setView] = useModuleView("network");

  const listSort: DataListSort = sort ? { column: sort.key, order: sort.order } : null;

  const methods = useMemo(() => countBy(requests, (item) => item.request.method), [requests]);
  const endpoints = useMemo(() => countBy(requests, (item) => getEndpointTemplate(item, client)), [requests, client]);
  const inScope = useMemo(
    () => requests.filter((item) => matchesScope(item, scope, client)),
    [requests, scope, client],
  );
  const filtered = useMemo(() => inScope.filter((item) => matchesStatus(item, filter)), [inScope, filter]);

  const { items: found } = useSearch({
    data: filtered,
    searchKeys: [
      // What the row shows (e.g. a GraphQL operation name), and the raw endpoint for anything inside it
      (item) => getDisplayEndpoint(item.request, client),
      "request.endpoint",
      "request.method",
      "request.queryKey",
      "request.cacheKey",
      "request.abortKey",
    ],
    searchTerm,
    dependencies: [client],
  });
  const items = useMemo(
    () => sortRequests(found, sort ? { column: sort.key, order: sort.order } : null, client),
    [found, sort, client],
  );

  const stats = useMemo(() => {
    const durations = requests.map(getDuration).filter((value): value is number => value !== null);
    return {
      failed: requests.filter((item) => getStatus(item) === Status.FAILED).length,
      running: requests.filter((item) => getStatus(item) === Status.IN_PROGRESS).length,
      average: durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    };
  }, [requests]);

  const columns = useMemo<DataListColumn<DevtoolsRequestEvent>[]>(
    () => [
      {
        id: "state",
        header: "",
        width: "16px",
        cell: (item) => <StatusGlyph status={requestStatusLook[getStatus(item)]} />,
      },
      {
        id: "endpoint",
        header: "Endpoint",
        width: "minmax(220px,1fr)",
        sortable: true,
        cell: (item) => (
          <span className="flex min-w-0 items-center gap-2">
            <MethodTag method={item.request.method} />
            <span className="truncate font-mono text-xs">{getDisplayEndpoint(item.request, client)}</span>
            {item.request.isMockerEnabled && !!item.request.hasMock && <Tag className="text-violet-400">mock</Tag>}
            {!!item.details?.retries && <Tag>retry {item.details.retries}</Tag>}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        width: "60px",
        sortable: true,
        cell: (item) => {
          const code = getStatusCode(item);
          if (!code || !item.isFinished) {
            return <Dash />;
          }
          return (
            <span className={cn("font-mono text-xs", item.isSuccess ? "text-zinc-300" : "text-red-400")}>{code}</span>
          );
        },
      },
      {
        id: "cache",
        header: "Cache",
        width: "52px",
        sortable: true,
        cell: (item) =>
          item.request.cache ? (
            <Box className="size-3.5 text-zinc-600" aria-label="Cached" />
          ) : (
            <span aria-label="Not cached">
              <Dash />
            </span>
          ),
      },
      {
        id: "time",
        header: "Time",
        width: "72px",
        align: "right",
        sortable: true,
        cell: (item) => {
          const duration = getDuration(item);
          return duration === null ? (
            <Dash />
          ) : (
            <span className={cn("tabular-nums text-zinc-300", duration > 1000 && "text-amber-300")}>
              {formatMs(duration)}
            </span>
          );
        },
      },
      {
        id: "started",
        header: "Started",
        width: "96px",
        align: "right",
        sortable: true,
        cell: (item) => (
          <span className="font-mono text-[11.5px] text-zinc-500">{formatClock(getStartedAt(item))}</span>
        ),
      },
    ],
    [client],
  );

  const selected = useMemo(
    () => (detailsRequestId ? (requests.find((item) => item.requestId === detailsRequestId) ?? null) : null),
    [requests, detailsRequestId],
  );

  const scopeActive = (kind: NetworkScope["kind"], value?: string) =>
    view === "browse" && scope.kind === kind && (kind === "all" || ("value" in scope && scope.value === value));
  const browse = (next: NetworkScope) => {
    setScope(next);
    setView("browse");
  };

  const header = (
    <ModuleHeader
      icon={Earth}
      title="Network"
      aside={
        requests.length > 0 && (
          <Kpis
            items={[
              { label: "Requests", value: requests.length },
              { label: "Failed", value: stats.failed, tone: stats.failed ? "err" : undefined },
              { label: "In progress", value: stats.running, tone: stats.running ? "info" : undefined },
              stats.average === null
                ? { label: "Average", value: "–" }
                : { label: "Average", ...splitMs(stats.average) },
            ]}
          />
        )
      }
    />
  );

  if (requests.length === 0) {
    return (
      <ModulePage testId="network-page">
        {header}
        <ListEmpty icon={Earth} title="Network is empty" description="Make some request to see them listed here.">
          <DocsButton />
        </ListEmpty>
      </ModulePage>
    );
  }

  return (
    <ModulePage testId="network-page">
      {header}
      <ModuleBody
        navigator={
          <Navigator label="Browse requests">
            <NavigatorSection title="Browse">
              <NavigatorItem
                active={scopeActive("all")}
                onClick={() => browse({ kind: "all" })}
                icon={<Layers className="size-3.5" />}
                label="All requests"
                count={requests.length}
              />
              <NavigatorStats active={view === "stats"} onClick={() => setView("stats")} />
            </NavigatorSection>
            <NavigatorSection title="Methods">
              {methods.map(([method, count]) => (
                <NavigatorItem
                  key={method}
                  active={scopeActive("method", method)}
                  onClick={() => browse({ kind: "method", value: method })}
                  icon={<span className={cn("size-1.5 rounded-full", getMethodColor(method).background)} />}
                  label={method}
                  count={count}
                />
              ))}
            </NavigatorSection>
            <NavigatorSection title="Endpoints" count={endpoints.length}>
              {endpoints.map(([endpoint, count]) => (
                <NavigatorItem
                  key={endpoint}
                  active={scopeActive("endpoint", endpoint)}
                  onClick={() => browse({ kind: "endpoint", value: endpoint })}
                  label={endpoint}
                  mono
                  count={count}
                />
              ))}
            </NavigatorSection>
          </Navigator>
        }
        inspector={
          view === "browse" &&
          selected && (
            <NetworkInspector
              item={selected}
              onClose={() => closeDetails(name)}
              onRemove={(requestId) =>
                useNetworkStore.getState().removeNetworkRequest({ application: name, requestId })
              }
            />
          )
        }
      >
        {view === "stats" ? (
          <NetworkModuleStats name={name} />
        ) : (
          <>
            <ListToolbar
              actions={
                <IconAction label="Clear network" icon={ListX} onClick={() => clearNetwork({ application: name })} />
              }
            >
              <ListSearch
                label="Search requests"
                placeholder="Search requests"
                value={searchTerm}
                onChange={(value) => setNetworkSearchTerm({ application: name, searchTerm: value })}
              />
              <FilterSegments
                label="Filter by status"
                value={filter}
                onChange={(value) => setNetworkFilter({ application: name, filter: value })}
                options={statusFilters.map((option) => ({
                  ...option,
                  count: inScope.filter((item) => matchesStatus(item, option.value)).length,
                }))}
              />
            </ListToolbar>
            {items.length > 0 ? (
              <DataList
                label="Requests"
                testId="network-list"
                rows={items}
                columns={columns}
                getKey={(item) => item.requestId}
                selectedKey={detailsRequestId}
                onSelect={(requestId) =>
                  requestId ? openDetails({ application: name, requestId }) : closeDetails(name)
                }
                sort={listSort}
                onSort={(next) =>
                  setNetworkSort({ application: name, sorting: next ? { key: next.column, order: next.order } : null })
                }
                isDimmed={(item) => getStatus(item) === Status.REMOVED}
              />
            ) : (
              <ListEmpty
                icon={Earth}
                title="No matching requests"
                description="No request matches the search or the status filter."
              />
            )}
          </>
        )}
      </ModuleBody>
    </ModulePage>
  );
};
