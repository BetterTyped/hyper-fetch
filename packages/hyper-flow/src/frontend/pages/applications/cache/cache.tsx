import { Boxes, Eye, EyeOff, Layers, ServerCog } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useMemo, useState } from "react";

import { CacheModuleStats } from "../stats/stats.modules";
import { CacheInspector } from "./cache.inspector";
import { CacheStateGlyph, LifetimeCell } from "./cache.lifetime";
import type { CacheRow, CacheScope } from "./cache.utils";
import {
  CacheState,
  countEndpoints,
  getCacheState,
  getEntrySize,
  matchesScope,
  matchesState,
  sortRows,
  stateFilters,
  useTick,
} from "./cache.utils";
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
import { Tag } from "@/components/module/status";
import { DocsButton } from "@/components/ui/docs-button";
import { getMethodColor } from "@/components/ui/method";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { cn } from "@/lib/utils";
import { useCacheStatsStore } from "@/store/applications/cache-stats.store";
import { useCacheStore } from "@/store/applications/cache.store";
import { useNetworkStore } from "@/store/applications/network.store";
import { useModuleView } from "@/store/general/module-views.store";
import { formatBytes } from "@/utils/format";

const columns: DataListColumn<CacheRow>[] = [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (row) => <CacheStateGlyph row={row} />,
  },
  {
    id: "key",
    header: "Cache key",
    width: "minmax(200px,1fr)",
    sortable: true,
    cell: (row) => (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-mono text-xs" title={row.cacheKey}>
          {row.cacheKey}
        </span>
        {row.data.hydrated && <Tag>SSR</Tag>}
        {row.mocked && <Tag className="text-violet-400">mock</Tag>}
        {row.data.success === false && row.data.status !== null && row.data.status !== undefined && (
          <Tag className="text-red-400">{String(row.data.status)}</Tag>
        )}
      </span>
    ),
  },
  {
    id: "observers",
    header: "Observers",
    width: "80px",
    align: "right",
    sortable: true,
    cell: (row) => (
      <span className={cn("flex items-center gap-1.5 tabular-nums", row.observers ? "text-zinc-300" : "text-zinc-600")}>
        <Eye className="size-3 text-zinc-500" aria-hidden />
        {row.observers}
      </span>
    ),
  },
  {
    id: "size",
    header: "Size",
    width: "72px",
    align: "right",
    sortable: true,
    cell: (row) => <span className="tabular-nums text-zinc-400">{formatBytes(row.size)}</span>,
  },
  {
    id: "lifetime",
    header: "Lifetime",
    width: "150px",
    align: "right",
    sortable: true,
    cell: (row) => <LifetimeCell row={row} />,
  },
  {
    id: "updated",
    header: "Updated",
    width: "84px",
    align: "right",
    sortable: true,
    cell: (row) => (
      <span className="text-[11.5px] tabular-nums text-zinc-500">
        {new Date(row.data.responseTimestamp).toLocaleTimeString()}
      </span>
    ),
  },
];

export const ApplicationCache = () => {
  const { application } = useDevtools();
  const name = application.name;
  const caches = useCacheStore((state) => state.applications[name].caches);
  const observers = useCacheStore((state) => state.applications[name].observers);
  const searchTerm = useCacheStore((state) => state.applications[name].cacheSearchTerm);
  const detailsId = useCacheStore((state) => state.applications[name].detailsId);
  const { setSearchTerm, openDetails, closeDetails } = useCacheStore.getState();

  // Plain strings, so the list only rebuilds when an entry's endpoint or mock really changes, not on every request
  const endpointsSignature = useCacheStatsStore((state) => {
    const lines: string[] = [];
    state.applications[name]?.cachesStats.forEach((stats, key) => {
      // Stats are keyed by "<method>-<endpoint as the adapter shows it>"
      const endpoint = key.slice(stats.method.length + 1);
      stats.cacheEntries.forEach((_, cacheKey) => lines.push([cacheKey, stats.method, endpoint].join("\t")));
    });
    return lines.join("\n");
  });
  const mockedSignature = useNetworkStore((state) => {
    // Newest first, so the first request of each key is its latest
    const latest = new Map<string, boolean>();
    state.applications[name]?.requests.forEach((item) => {
      if (!latest.has(item.request.cacheKey)) {
        latest.set(item.request.cacheKey, !!item.request.isMockerEnabled && !!item.request.hasMock);
      }
    });
    return [...latest.entries()]
      .filter(([, mocked]) => mocked)
      .map(([cacheKey]) => cacheKey)
      .toSorted()
      .join("\n");
  });

  const [scope, setScope] = useState<CacheScope>({ kind: "all" });
  const [view, setView] = useModuleView("cache");
  const [filter, setFilter] = useState<CacheState | null>(null);
  const [sort, setSort] = useState<DataListSort>(null);

  // Entries go stale on their own, so the counts and filters follow the clock
  useTick();
  const now = Date.now();

  const rows = useMemo<CacheRow[]>(() => {
    const endpoints = new Map(
      endpointsSignature
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [cacheKey, method, endpoint] = line.split("\t");
          return [cacheKey, { method, endpoint }] as const;
        }),
    );
    const mocked = new Set(mockedSignature.split("\n"));
    return [...caches.values()]
      .filter((cache) => !!cache.cacheData)
      .map((cache) => ({
        cacheKey: cache.cacheKey,
        data: cache.cacheData,
        observers: observers.get(cache.cacheKey) ?? 0,
        size: getEntrySize(cache.cacheData),
        endpoint: endpoints.get(cache.cacheKey) ?? null,
        mocked: mocked.has(cache.cacheKey),
      }));
  }, [caches, observers, endpointsSignature, mockedSignature]);

  const endpoints = useMemo(() => countEndpoints(rows), [rows]);
  const inScope = useMemo(() => rows.filter((row) => matchesScope(row, scope)), [rows, scope]);
  const filtered = inScope.filter((row) => matchesState(row, filter, now));
  // Filtered in render: a debounced search kept a stale copy of the list and hid entries that came in meanwhile
  const found = searchTerm ? matchSorter(filtered, searchTerm, { keys: ["cacheKey"] }) : filtered;
  const items = sortRows(found, sort);

  const states = rows.map((row) => getCacheState(row, now));
  const stale = states.filter((state) => state === CacheState.STALE).length;
  const errors = states.filter((state) => state === CacheState.ERROR).length;
  const totalSize = rows.reduce((sum, row) => sum + row.size, 0);
  const [sizeValue, sizeUnit] = formatBytes(totalSize).split(" ");
  const unobserved = rows.filter((row) => row.observers === 0).length;
  const hydrated = rows.filter((row) => row.data.hydrated).length;

  const filters = stateFilters
    .map((option) => ({ ...option, count: inScope.filter((row) => matchesState(row, option.value, now)).length }))
    // Mocks are rare, so their filter shows up only when there is one
    .filter((option) => option.value !== CacheState.MOCKED || option.count > 0 || filter === CacheState.MOCKED);

  const selected = useMemo(
    () => (detailsId ? (rows.find((row) => row.cacheKey === detailsId) ?? null) : null),
    [rows, detailsId],
  );

  const scopeActive = (kind: CacheScope["kind"], value?: string) =>
    view === "browse" && scope.kind === kind && (!("value" in scope) || scope.value === value);
  const browse = (next: CacheScope) => {
    setScope(next);
    setView("browse");
  };

  const header = (
    <ModuleHeader
      icon={Boxes}
      title="Cache"
      aside={
        rows.length > 0 && (
          <Kpis
            items={[
              { label: "Entries", value: rows.length },
              { label: "Stale", value: stale, tone: stale ? "warn" : undefined },
              { label: "Errors", value: errors, tone: errors ? "err" : undefined },
              { label: "Size", value: sizeValue, unit: sizeUnit },
            ]}
          />
        )
      }
    />
  );

  if (rows.length === 0) {
    return (
      <ModulePage testId="cache-page">
        {header}
        <ListEmpty icon={Boxes} title="No cache entries" description="Make some cached request to see its data here.">
          <DocsButton />
        </ListEmpty>
      </ModulePage>
    );
  }

  return (
    <ModulePage testId="cache-page">
      {header}
      <ModuleBody
        navigator={
          <Navigator label="Browse cache">
            <NavigatorSection title="Browse">
              <NavigatorItem
                active={scopeActive("all")}
                onClick={() => browse({ kind: "all" })}
                icon={<Layers className="size-3.5" />}
                label="All entries"
                count={rows.length}
              />
              <NavigatorStats active={view === "stats"} onClick={() => setView("stats")} />
              <NavigatorItem
                active={scopeActive("unobserved")}
                onClick={() => browse({ kind: "unobserved" })}
                icon={<EyeOff className="size-3.5" />}
                label="Unobserved"
                count={unobserved}
              />
              {hydrated > 0 && (
                <NavigatorItem
                  active={scopeActive("hydrated")}
                  onClick={() => browse({ kind: "hydrated" })}
                  icon={<ServerCog className="size-3.5" />}
                  label="Hydrated"
                  count={hydrated}
                />
              )}
            </NavigatorSection>
            {endpoints.length > 0 && (
              <NavigatorSection title="Endpoints" count={endpoints.length}>
                {endpoints.map(([label, endpoint]) => (
                  <NavigatorItem
                    key={label}
                    active={scopeActive("endpoint", label)}
                    onClick={() => browse({ kind: "endpoint", value: label })}
                    icon={<span className={cn("size-1.5 rounded-full", getMethodColor(endpoint.method).background)} />}
                    label={endpoint.endpoint}
                    mono
                    count={endpoint.count}
                  />
                ))}
              </NavigatorSection>
            )}
          </Navigator>
        }
        inspector={
          view === "browse" && selected && <CacheInspector row={selected} onClose={() => closeDetails(name)} />
        }
      >
        {view === "stats" ? (
          <CacheModuleStats name={name} />
        ) : (
          <>
            <ListToolbar>
              <ListSearch
                label="Search cache"
                placeholder="Search by cache key"
                value={searchTerm}
                onChange={(value) => setSearchTerm(name, value)}
              />
              <FilterSegments label="Filter by state" value={filter} onChange={setFilter} options={filters} />
            </ListToolbar>
            {items.length > 0 ? (
              <DataList
                label="Cache entries"
                testId="cache-list"
                rows={items}
                columns={columns}
                getKey={(row) => row.cacheKey}
                selectedKey={detailsId}
                onSelect={(cacheKey) => (cacheKey ? openDetails({ application: name, cacheKey }) : closeDetails(name))}
                sort={sort}
                onSort={setSort}
              />
            ) : (
              <ListEmpty
                icon={Boxes}
                title="No matching cache entries"
                description="No cache entry matches the search or the state filter."
              />
            )}
          </>
        )}
      </ModuleBody>
    </ModulePage>
  );
};
