import { ArrowDownToLine, ArrowUpFromLine, Atom, Layers } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useMemo, useState } from "react";

import { QueuesModuleStats } from "../stats/stats.modules";
import { QueuesInspector } from "./queues.inspector";
import { QueueLane, QueueSummary } from "./queues.lane";
import type { QueueFilter, QueueRow, QueueScope } from "./queues.utils";
import {
  countRequestStates,
  formatMs,
  matchesFilter,
  matchesScope,
  queueFilters,
  sortRows,
  toQueueRow,
} from "./queues.utils";
import type { DataListColumn, DataListSort } from "@/components/module/data-list";
import { DataList } from "@/components/module/data-list";
import {
  FilterSegments,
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
import { Dash, StatusGlyph, Tag } from "@/components/module/status";
import { DocsButton } from "@/components/ui/docs-button";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { useNetworkStore } from "@/store/applications/network.store";
import { useQueueStatsStore } from "@/store/applications/queue-stats.store";
import { useQueueStore } from "@/store/applications/queue.store";
import { useModuleView } from "@/store/general/module-views.store";
import { QueueStatus, queueStatusLook } from "@/utils/queue.status.utils";

const columns: DataListColumn<QueueRow>[] = [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (row) => <StatusGlyph status={queueStatusLook[row.status]} />,
  },
  {
    id: "queue",
    header: "Queue",
    width: "minmax(180px,1fr)",
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-mono text-xs" title={row.queryKey}>
          {row.queryKey}
        </span>
        <Tag>{row.dispatcher}</Tag>
      </span>
    ),
  },
  {
    id: "requests",
    header: "Requests",
    width: "200px",
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-0 items-center gap-2.5">
        <QueueLane queue={row.queue} />
        <QueueSummary queue={row.queue} />
      </span>
    ),
  },
  {
    id: "processed",
    header: "Processed",
    width: "76px",
    align: "right",
    sortable: true,
    cell: (row) => <span className="tabular-nums text-zinc-300">{row.stats?.totalRequests ?? 0}</span>,
  },
  {
    id: "failed",
    header: "Failed",
    width: "56px",
    align: "right",
    sortable: true,
    cell: (row) =>
      row.stats?.totalRequestsFailed ? (
        <span className="tabular-nums text-red-400">{row.stats.totalRequestsFailed}</span>
      ) : (
        <span className="tabular-nums text-zinc-600">0</span>
      ),
  },
  {
    id: "time",
    header: "Avg time",
    width: "72px",
    align: "right",
    sortable: true,
    cell: (row) =>
      row.stats?.totalRequests ? (
        <span className="tabular-nums text-zinc-300">{formatMs(row.stats.avgResponseTime)}</span>
      ) : (
        <Dash />
      ),
  },
];

export const ApplicationQueues = () => {
  const { application } = useDevtools();
  const name = application.name;
  const queues = useQueueStore((state) => state.applications[name].queues);
  const observers = useQueueStore((state) => state.applications[name].observers);
  const searchTerm = useQueueStore((state) => state.applications[name].searchTerm);
  const detailsId = useQueueStore((state) => state.applications[name].detailsId);
  const { setSearchTerm, openDetails, closeDetails } = useQueueStore.getState();
  const stats = useQueueStatsStore((state) => state.applications[name]?.stats);

  // A plain string, so the list only rebuilds when the method of a key changes, not on every request
  const methodsSignature = useNetworkStore((state) => {
    // Newest first, so the first request of each key is its latest
    const methods = new Map<string, string>();
    state.applications[name]?.requests.forEach((item) => {
      if (!methods.has(item.request.queryKey)) {
        methods.set(item.request.queryKey, item.request.method);
      }
    });
    return [...methods.entries()].map((entry) => entry.join("\t")).join("\n");
  });

  const [scope, setScope] = useState<QueueScope>({ kind: "all" });
  const [view, setView] = useModuleView("queues");
  const browse = (next: QueueScope) => {
    setScope(next);
    setView("browse");
  };
  const [filter, setFilter] = useState<QueueFilter>(null);
  const [sort, setSort] = useState<DataListSort>(null);

  const rows = useMemo<QueueRow[]>(() => {
    const methods = new Map(
      methodsSignature
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t") as [string, string]),
    );
    return [...queues.values()].map((queue) =>
      toQueueRow({
        queue,
        sentMethod: methods.get(queue.queryKey),
        stats: stats?.get(queue.queryKey),
        observers: observers.get(queue.queryKey) ?? 0,
      }),
    );
  }, [queues, stats, observers, methodsSignature]);

  const inScope = useMemo(() => rows.filter((row) => matchesScope(row, scope)), [rows, scope]);
  const items = useMemo(() => {
    const filtered = inScope.filter((row) => matchesFilter(row, filter));
    // Filtered in render: a debounced search kept a stale copy of the list and froze queues that changed meanwhile
    const found = searchTerm ? matchSorter(filtered, searchTerm, { keys: ["queryKey"] }) : filtered;
    return sortRows(found, sort);
  }, [inScope, filter, searchTerm, sort]);

  const kpis = useMemo(() => {
    const requests = rows.map((row) => countRequestStates(row.queue));
    return {
      running: rows.filter((row) => row.status === QueueStatus.RUNNING).length,
      stopped: rows.filter((row) => row.status === QueueStatus.STOPPED).length,
      waiting: requests.reduce((sum, counts) => sum + counts.waiting + counts.paused, 0),
      processed: rows.reduce((sum, row) => sum + (row.stats?.totalRequests ?? 0), 0),
    };
  }, [rows]);

  const fetchQueues = rows.filter((row) => row.dispatcher === "fetch").length;
  const selected = useMemo(
    () => (detailsId ? (rows.find((row) => row.queryKey === detailsId) ?? null) : null),
    [rows, detailsId],
  );

  const header = (
    <ModuleHeader
      icon={Atom}
      title="Queues"
      aside={
        rows.length > 0 && (
          <Kpis
            items={[
              { label: "Running", value: kpis.running, tone: kpis.running ? "info" : undefined },
              { label: "Waiting", value: kpis.waiting },
              { label: "Stopped", value: kpis.stopped, tone: kpis.stopped ? "orange" : undefined },
              { label: "Processed", value: kpis.processed },
            ]}
          />
        )
      }
    />
  );

  if (rows.length === 0) {
    return (
      <ModulePage testId="queues-page">
        {header}
        <ListEmpty icon={Atom} title="No active queues" description="Make some request to see all active queues here.">
          <DocsButton />
        </ListEmpty>
      </ModulePage>
    );
  }

  return (
    <ModulePage testId="queues-page">
      {header}
      <ModuleBody
        navigator={
          <Navigator label="Browse queues">
            <NavigatorSection title="Browse">
              <NavigatorItem
                active={view === "browse" && scope.kind === "all"}
                onClick={() => browse({ kind: "all" })}
                icon={<Layers className="size-3.5" />}
                label="All queues"
                count={rows.length}
              />
              <NavigatorStats active={view === "stats"} onClick={() => setView("stats")} />
            </NavigatorSection>
            <NavigatorSection title="Dispatchers">
              <NavigatorItem
                active={view === "browse" && scope.kind === "dispatcher" && scope.value === "fetch"}
                onClick={() => browse({ kind: "dispatcher", value: "fetch" })}
                icon={<ArrowDownToLine className="size-3.5" />}
                label="Fetch"
                description="GET and QUERY requests"
                count={fetchQueues}
              />
              <NavigatorItem
                active={view === "browse" && scope.kind === "dispatcher" && scope.value === "submit"}
                onClick={() => browse({ kind: "dispatcher", value: "submit" })}
                icon={<ArrowUpFromLine className="size-3.5" />}
                label="Submit"
                description="Requests that change data"
                count={rows.length - fetchQueues}
              />
            </NavigatorSection>
          </Navigator>
        }
        inspector={
          view === "browse" && selected && <QueuesInspector row={selected} onClose={() => closeDetails(name)} />
        }
      >
        {view === "stats" ? (
          <QueuesModuleStats name={name} />
        ) : (
          <>
            <ListToolbar>
              <ListSearch
                label="Search queues"
                placeholder="Search by query key"
                value={searchTerm}
                onChange={(value) => setSearchTerm(name, value)}
              />
              <FilterSegments
                label="Filter by status"
                value={filter}
                onChange={setFilter}
                options={queueFilters.map((option) => ({
                  ...option,
                  count: inScope.filter((row) => matchesFilter(row, option.value)).length,
                }))}
              />
            </ListToolbar>
            {items.length > 0 ? (
              <DataList
                label="Queues"
                testId="queues-list"
                rows={items}
                columns={columns}
                getKey={(row) => row.queryKey}
                selectedKey={detailsId}
                onSelect={(queryKey) => (queryKey ? openDetails(name, queryKey) : closeDetails(name))}
                sort={sort}
                onSort={setSort}
              />
            ) : (
              <ListEmpty
                icon={Atom}
                title="No matching queues"
                description="No queue matches the search or the status filter."
              />
            )}
          </>
        )}
      </ModuleBody>
    </ModulePage>
  );
};
