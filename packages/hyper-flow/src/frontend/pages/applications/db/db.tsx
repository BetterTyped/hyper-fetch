import { Database, Inbox, Layers, Rows3, Table2, Zap } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { DbModuleStats } from "../stats/stats.modules";
import type { DbSelection } from "./db.inspector";
import { DbInspector } from "./db.inspector";
import { OpTag, PlanPill, Subscribers } from "./db.kit";
import type {
  CollectionsFilter,
  DbCollection,
  DbQuery,
  DbRow,
  DbView,
  DbWrite,
  QueriesFilter,
  RowsFilter,
  WritesFilter,
} from "./db.utils";
import {
  collectionFilters,
  countByCollection,
  describeWhere,
  diffRow,
  emptyDbs,
  formatCellValue,
  formatClock,
  formatCount,
  getCollectionLook,
  getDbLook,
  getRowChange,
  getRowFields,
  getRowId,
  getWriteLook,
  matchesCollectionFilter,
  matchesQueryFilter,
  matchesRowFilter,
  matchesWriteFilter,
  pluralize,
  queryFilters,
  queryStatusLooks,
  rowFilters,
  rowLooks,
  writeFilters,
} from "./db.utils";
import type { DataListColumn } from "@/components/module/data-list";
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
  ModuleViews,
  Navigator,
  NavigatorItem,
  NavigatorSection,
  NavigatorStats,
} from "@/components/module/module";
import { Dash, Pill, StatusGlyph, Tag, toneStyle } from "@/components/module/status";
import { DocsButton } from "@/components/ui/docs-button";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { cn } from "@/lib/utils";
import { useDbStore } from "@/store/applications/db.store";
import { useModuleView } from "@/store/general/module-views.store";

/** Narrows a list to what contains the search, keeping the db's own order */
const search = <T,>(items: T[], term: string, keys: ((item: T) => string)[]) => {
  if (!term) {
    return items;
  }
  const found = new Set(matchSorter(items, term, { keys, threshold: matchSorter.rankings.CONTAINS }));
  return items.filter((item) => found.has(item));
};

const viewNames: Record<DbView, string> = {
  collections: "collections",
  data: "rows",
  queries: "live queries",
  outbox: "writes",
};

/**
 * The columns of a collection's rows: its state, then the first fields of its rows. A field a pending write changes
 * shows the new value in amber, with the server value on hover; a row a pending delete hides is struck through.
 */
const getRowColumns = (fields: string[]): DataListColumn<DbRow>[] => [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (row) => <StatusGlyph status={rowLooks[getRowChange(row)]} />,
  },
  ...fields.map(
    (field, index): DataListColumn<DbRow> => ({
      id: `field:${field}`,
      header: field,
      width: index === 0 ? "minmax(64px,0.6fr)" : "minmax(90px,1fr)",
      cell: (row) => {
        const change = getRowChange(row);
        const value = (row.current ?? row.server)?.[field];
        const changed = change === "update" && diffRow(row).some((item) => item.field === field);
        const text = formatCellValue(value);
        return (
          <span
            title={changed ? `Server: ${formatCellValue(row.server?.[field])}` : text}
            className={cn(
              "truncate font-mono text-xs",
              index === 0 ? "text-zinc-100" : "text-zinc-300",
              changed && "text-amber-200",
              change === "delete" && "text-zinc-500 line-through decoration-zinc-600",
              value === null && "text-zinc-500",
            )}
          >
            {value === undefined ? <Dash /> : text}
          </span>
        );
      },
    }),
  ),
];

const collectionColumns: DataListColumn<DbCollection>[] = [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (collection) => <StatusGlyph status={getCollectionLook(collection)} />,
  },
  {
    id: "collection",
    header: "Collection",
    width: "minmax(160px,1fr)",
    cell: (collection) => <span className="truncate font-mono text-xs">{collection.name}</span>,
  },
  {
    id: "rows",
    header: "Rows",
    width: "64px",
    align: "right",
    cell: (collection) => <span className="tabular-nums">{formatCount(collection.rows)}</span>,
  },
  {
    id: "subsets",
    header: "Subsets",
    width: "60px",
    align: "right",
    cell: (collection) => <span className="tabular-nums text-zinc-400">{collection.subsets.length}</span>,
  },
  {
    id: "pending",
    header: "Pending",
    width: "84px",
    align: "right",
    cell: (collection) =>
      collection.layers.length > 0 ? <Pill tone="warn">{pluralize(collection.layers.length, "write")}</Pill> : <Dash />,
  },
  {
    id: "sync",
    header: "Sync",
    width: "60px",
    align: "right",
    cell: (collection) =>
      collection.subsets.some((subset) => subset.live) ? (
        <Pill tone="cyan" dot>
          live
        </Pill>
      ) : (
        <span className="text-zinc-500">idle</span>
      ),
  },
];

const queryColumns: DataListColumn<DbQuery>[] = [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (query) => <StatusGlyph status={queryStatusLooks[query.status]} />,
  },
  {
    id: "query",
    header: "Query",
    width: "minmax(240px,1fr)",
    cell: (query) => {
      const where = describeWhere(query);
      return (
        <span className="truncate font-mono text-xs" title={where}>
          {query.collection}
          {where && (
            <>
              {" "}
              <span className="text-zinc-500">where</span> <span className="text-zinc-300">{where}</span>
            </>
          )}
        </span>
      );
    },
  },
  {
    id: "plan",
    header: "Answered by",
    width: "112px",
    cell: (query) => <PlanPill plan={query.plan} />,
  },
  {
    id: "rows",
    header: "Rows",
    width: "52px",
    align: "right",
    cell: (query) => (query.rows === undefined ? <Dash /> : <span className="tabular-nums">{query.rows}</span>),
  },
  {
    id: "subscribers",
    header: "Subscribers",
    width: "80px",
    align: "right",
    cell: (query) => <Subscribers count={query.subscribers} />,
  },
  {
    id: "syncs",
    header: "Syncs",
    width: "minmax(120px,200px)",
    align: "right",
    cell: (query) => {
      const [first, ...rest] = query.plan.syncs;
      if (!first) {
        return <Dash />;
      }
      return (
        <span
          className="truncate text-[11.5px]"
          title={query.plan.syncs.map((sync) => `${sync.type} ${sync.topic}`).join("\n")}
        >
          <span className="text-zinc-500">{first.type}</span>{" "}
          <span className="font-mono text-zinc-300">{first.topic}</span>
          {rest.length > 0 && <span className="text-zinc-500"> +{rest.length}</span>}
        </span>
      );
    },
  },
];

const writeColumns: DataListColumn<DbWrite>[] = [
  {
    id: "state",
    header: "",
    width: "16px",
    cell: (write) => <StatusGlyph status={getWriteLook(write)} />,
  },
  {
    id: "write",
    header: "Write",
    width: "minmax(220px,1fr)",
    cell: (write) => (
      <span className="flex min-w-0 items-center gap-2">
        <OpTag op={write.op} />
        <span className="truncate font-mono text-xs">
          {write.collection} <span className="text-zinc-600">/</span> {String(write.key)}
        </span>
        {write.temporaryKey && <Tag>temp key</Tag>}
        {write.transaction && <Tag>{write.transaction.name}</Tag>}
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    width: "72px",
    cell: (write) => {
      const look = getWriteLook(write);
      return (
        <span style={toneStyle(look.tone)} className="text-(--t)">
          {look.label}
        </span>
      );
    },
  },
  {
    id: "depends",
    header: "Waits on",
    width: "68px",
    align: "right",
    cell: (write) =>
      write.dependsOn?.length ? (
        <span className="tabular-nums">{pluralize(write.dependsOn.length, "write")}</span>
      ) : (
        <Dash />
      ),
  },
  {
    id: "queued",
    header: "Queued",
    width: "96px",
    align: "right",
    cell: (write) => <span className="font-mono text-[11.5px] text-zinc-500">{formatClock(write.createdAt)}</span>,
  },
];

/** The collections, loaded subsets, live queries with their plans, optimistic layers and outbox of an app's dbs */
export const ApplicationDb = () => {
  const {
    application: { name },
  } = useDevtools();
  const { dbs, selectedDbId, selectedCollection } = useDbStore(
    useShallow((state) => state.applications[name] ?? emptyDbs),
  );
  const { selectDb, selectCollection } = useDbStore(
    useShallow((state) => ({ selectDb: state.selectDb, selectCollection: state.selectCollection })),
  );
  const [view, setView] = useState<DbView>("collections");
  const [moduleView, setModuleView] = useModuleView("db");
  /** Narrows live queries and the outbox to one collection */
  const [scope, setScope] = useState<string | null>(null);
  const [queryKey, setQueryKey] = useState<string | null>(null);
  const [writeId, setWriteId] = useState<string | null>(null);
  const [searches, setSearches] = useState<Record<DbView, string>>({
    collections: "",
    data: "",
    queries: "",
    outbox: "",
  });
  /** The collection the Data view shows, the first one with rows until one is picked */
  const [dataCollection, setDataCollection] = useState<string | null>(null);
  const [rowId, setRowId] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<RowsFilter>("all");
  const [collectionFilter, setCollectionFilter] = useState<CollectionsFilter>("all");
  const [queryFilter, setQueryFilter] = useState<QueriesFilter>("all");
  const [writeFilter, setWriteFilter] = useState<WritesFilter>("all");

  const dbList = useMemo(() => Object.values(dbs), [dbs]);
  const current = (selectedDbId ? dbs[selectedDbId] : undefined) ?? dbList[0];
  const inspection = current?.inspection;
  const term = searches[view];

  const stats = useMemo(() => {
    const all = dbList.map((db) => db.inspection);
    const queries = all.flatMap((item) => item.queries);
    return {
      rows: all.reduce(
        (sum, item) => sum + item.collections.reduce((rows, collection) => rows + collection.rows, 0),
        0,
      ),
      queries: queries.length,
      local: queries.filter((query) => query.plan.answeredLocally).length,
      pending: all.reduce((sum, item) => sum + item.outbox.length, 0),
    };
  }, [dbList]);

  const collections = useMemo(() => {
    const filtered = (inspection?.collections ?? []).filter((item) => matchesCollectionFilter(item, collectionFilter));
    return search(filtered, searches.collections, [(item) => item.name]);
  }, [inspection, collectionFilter, searches.collections]);

  const scopedQueries = useMemo(
    () => (inspection?.queries ?? []).filter((query) => !scope || query.collection === scope),
    [inspection, scope],
  );
  const queries = useMemo(() => {
    const filtered = scopedQueries.filter((query) => matchesQueryFilter(query, queryFilter));
    return search(filtered, searches.queries, [
      (query) => query.collection,
      describeWhere,
      (query) => query.plan.syncs.map((sync) => sync.topic).join(" "),
    ]);
  }, [scopedQueries, queryFilter, searches.queries]);

  const dataTarget = useMemo(() => {
    const all = inspection?.collections ?? [];
    return (
      all.find((item) => item.name === dataCollection) ?? all.find((item) => (item.data?.length ?? 0) > 0) ?? all[0]
    );
  }, [inspection, dataCollection]);
  const dataRows = useMemo(() => dataTarget?.data ?? [], [dataTarget]);
  const rowFields = useMemo(() => getRowFields(dataRows), [dataRows]);
  const rowColumns = useMemo(() => getRowColumns(rowFields.fields), [rowFields]);
  const rows = useMemo(() => {
    const filtered = dataRows.filter((row) => matchesRowFilter(row, rowFilter));
    return search(filtered, searches.data, [
      (row) => String(row.key),
      (row) => JSON.stringify(row.current ?? row.server ?? {}),
    ]);
  }, [dataRows, rowFilter, searches.data]);

  const scopedWrites = useMemo(
    () => (inspection?.outbox ?? []).filter((write) => !scope || write.collection === scope),
    [inspection, scope],
  );
  const writes = useMemo(() => {
    const filtered = scopedWrites.filter((write) => matchesWriteFilter(write, writeFilter));
    return search(filtered, searches.outbox, [
      (write) => write.collection,
      (write) => String(write.key),
      (write) => write.op,
      (write) => write.transaction?.name ?? "",
    ]);
  }, [scopedWrites, writeFilter, searches.outbox]);

  const selection = useMemo<DbSelection>(() => {
    if (!inspection) {
      return null;
    }
    if (view === "collections") {
      const collection = inspection.collections.find((item) => item.name === selectedCollection);
      return collection ? { kind: "collection", collection } : null;
    }
    if (view === "data") {
      const row = dataRows.find((item) => getRowId(item) === rowId);
      return row && dataTarget ? { kind: "row", collection: dataTarget, row } : null;
    }
    if (view === "queries") {
      const query = inspection.queries.find((item) => item.key === queryKey);
      return query ? { kind: "query", query } : null;
    }
    const write = inspection.outbox.find((item) => item.id === writeId);
    return write ? { kind: "write", write } : null;
  }, [inspection, view, selectedCollection, queryKey, writeId, dataRows, dataTarget, rowId]);

  const openRow = (collection: string, key: string) => {
    setDataCollection(collection);
    setRowFilter("all");
    setSearches((previous) => ({ ...previous, data: "" }));
    setRowId(key);
    setView("data");
  };

  const openWrite = (id: string) => {
    setScope(null);
    setWriteFilter("all");
    setSearches((previous) => ({ ...previous, outbox: "" }));
    setWriteId(id);
    setView("outbox");
  };

  const browseRows = (collection: string) => {
    setDataCollection(collection);
    setRowId(null);
    setView("data");
  };

  const switchDb = (dbId: string) => {
    setModuleView("browse");
    selectDb(name, dbId);
    setScope(null);
    setQueryKey(null);
    setWriteId(null);
    setDataCollection(null);
    setRowId(null);
  };

  let dataTitle = "No rows";
  let dataDescription = `${dataTarget?.name ?? "This collection"} holds no rows yet.`;
  if (!dataTarget?.data) {
    dataTitle = "Rows are not reported";
    dataDescription = "Update @hyper-fetch/db and @hyper-fetch/plugin-devtools to see the rows of each collection.";
  } else if (dataTarget.data.length > 0) {
    dataTitle = "No matching rows";
    dataDescription = "No row matches the search or the filter.";
  }

  const header = (
    <ModuleHeader
      icon={Database}
      title="DB"
      aside={
        dbList.length > 0 && (
          <Kpis
            items={[
              { label: "Rows", value: formatCount(stats.rows) },
              { label: "Live queries", value: stats.queries },
              { label: "Pending writes", value: stats.pending, tone: stats.pending ? "warn" : undefined },
              stats.queries > 0
                ? { label: "Answered locally", value: Math.round((stats.local / stats.queries) * 100), unit: "%" }
                : { label: "Answered locally", value: "–" },
            ]}
          />
        )
      }
    >
      {inspection && moduleView === "browse" && (
        <ModuleViews
          value={view}
          onChange={setView}
          views={[
            { value: "collections", label: "Collections", count: inspection.collections.length },
            { value: "data", label: "Data", count: dataTarget?.data?.length },
            { value: "queries", label: "Live queries", count: inspection.queries.length },
            { value: "outbox", label: "Outbox", count: inspection.outbox.length },
          ]}
        />
      )}
    </ModuleHeader>
  );

  if (!current || !inspection) {
    return (
      <ModulePage testId="db-page">
        {header}
        <ListEmpty
          icon={Database}
          title="No dbs inspected"
          description="Pass your db to the devtools plugin: DevtoolsPlugin({ appName, dbs: [db] })"
        >
          <DocsButton />
        </ListEmpty>
      </ModulePage>
    );
  }

  const scopeCounts =
    view === "queries"
      ? countByCollection(inspection.queries, inspection.collections)
      : countByCollection(inspection.outbox, inspection.collections);

  return (
    <ModulePage testId="db-page">
      {header}
      <ModuleBody
        navigator={
          <Navigator label="Browse dbs">
            <NavigatorSection title="Databases" count={dbList.length}>
              {dbList.map((db) => {
                const { collections: dbCollections, queries: dbQueries, outbox } = db.inspection;
                return (
                  <NavigatorItem
                    key={db.id}
                    testId={`db-${db.id}`}
                    active={moduleView === "browse" && db.id === current.id}
                    onClick={() => switchDb(db.id)}
                    icon={<StatusGlyph status={getDbLook(db)} />}
                    label={db.id}
                    description={
                      <>
                        {pluralize(dbCollections.length, "collection")} · {dbQueries.length}{" "}
                        {dbQueries.length === 1 ? "query" : "queries"}
                        {outbox.length > 0 && (
                          <span className="text-yellow-400"> · {pluralize(outbox.length, "write")}</span>
                        )}
                      </>
                    }
                  />
                );
              })}
              <NavigatorStats
                active={moduleView === "stats"}
                onClick={() => setModuleView("stats")}
                description={dbList.length > 1 ? "Every db of the app" : undefined}
              />
            </NavigatorSection>
            {moduleView === "browse" && view === "data" && (
              <NavigatorSection title="Collections" count={inspection.collections.length}>
                {inspection.collections.map((collection) => (
                  <NavigatorItem
                    key={collection.name}
                    active={collection.name === dataTarget?.name}
                    onClick={() => browseRows(collection.name)}
                    icon={<Table2 className="size-3" />}
                    label={collection.name}
                    mono
                    count={collection.data?.length ?? collection.rows}
                  />
                ))}
              </NavigatorSection>
            )}
            {moduleView === "browse" && (view === "queries" || view === "outbox") && (
              <NavigatorSection title="Collections">
                <NavigatorItem
                  active={!scope}
                  onClick={() => setScope(null)}
                  icon={<Layers className="size-3.5" />}
                  label={`All ${viewNames[view]}`}
                  count={view === "queries" ? inspection.queries.length : inspection.outbox.length}
                />
                {scopeCounts.map(([collection, count]) => (
                  <NavigatorItem
                    key={collection}
                    active={scope === collection}
                    onClick={() => setScope(scope === collection ? null : collection)}
                    icon={<Table2 className="size-3" />}
                    label={collection}
                    mono
                    count={count}
                  />
                ))}
              </NavigatorSection>
            )}
          </Navigator>
        }
        inspector={
          moduleView === "browse" &&
          selection && (
            <DbInspector
              db={current}
              selection={selection}
              onClose={() => {
                if (view === "collections") {
                  selectCollection(name, null);
                } else if (view === "data") {
                  setRowId(null);
                } else if (view === "queries") {
                  setQueryKey(null);
                } else {
                  setWriteId(null);
                }
              }}
              onOpenQuery={(key) => {
                setScope(null);
                setQueryFilter("all");
                setQueryKey(key);
                setView("queries");
              }}
              onOpenRow={openRow}
              onOpenWrite={openWrite}
              onBrowseRows={browseRows}
            />
          )
        }
      >
        {moduleView === "stats" ? (
          <DbModuleStats name={name} />
        ) : (
          <>
            <ListToolbar>
              <ListSearch
                label={`Search ${viewNames[view]}`}
                placeholder={
                  {
                    collections: "Search by collection",
                    data: "Search by key or any value",
                    queries: "Search by collection, condition or sync",
                    outbox: "Search by collection, key or operation",
                  }[view]
                }
                value={term}
                onChange={(value) => setSearches((previous) => ({ ...previous, [view]: value }))}
              />
              {view === "collections" && (
                <FilterSegments
                  label="Filter collections"
                  value={collectionFilter}
                  onChange={setCollectionFilter}
                  options={collectionFilters.map((option) => ({
                    ...option,
                    count: inspection.collections.filter((item) => matchesCollectionFilter(item, option.value)).length,
                  }))}
                />
              )}
              {view === "data" && (
                <FilterSegments
                  label="Filter rows"
                  value={rowFilter}
                  onChange={setRowFilter}
                  options={rowFilters.map((option) => ({
                    ...option,
                    count: dataRows.filter((row) => matchesRowFilter(row, option.value)).length,
                  }))}
                />
              )}
              {view === "queries" && (
                <FilterSegments
                  label="Filter live queries"
                  value={queryFilter}
                  onChange={setQueryFilter}
                  options={queryFilters.map((option) => ({
                    ...option,
                    count: scopedQueries.filter((query) => matchesQueryFilter(query, option.value)).length,
                  }))}
                />
              )}
              {view === "outbox" && (
                <FilterSegments
                  label="Filter writes"
                  value={writeFilter}
                  onChange={setWriteFilter}
                  options={writeFilters.map((option) => ({
                    ...option,
                    count: scopedWrites.filter((write) => matchesWriteFilter(write, option.value)).length,
                  }))}
                />
              )}
            </ListToolbar>

            {view === "collections" &&
              (collections.length > 0 ? (
                <DataList
                  label="Collections"
                  testId="db-collections"
                  rows={collections}
                  columns={collectionColumns}
                  getKey={(collection) => collection.name}
                  selectedKey={selectedCollection}
                  onSelect={(collection) =>
                    selectCollection(name, collection === selectedCollection ? null : collection)
                  }
                />
              ) : (
                <ListEmpty
                  icon={Table2}
                  title={inspection.collections.length > 0 ? "No matching collections" : "No collections"}
                  description={
                    inspection.collections.length > 0
                      ? "No collection matches the search or the filter."
                      : "This db has no collections yet."
                  }
                />
              ))}

            {view === "data" &&
              (dataTarget?.data && rows.length > 0 ? (
                <DataList
                  label={`Rows of ${dataTarget.name}`}
                  testId="db-rows"
                  rows={rows}
                  columns={rowColumns}
                  getKey={getRowId}
                  selectedKey={rowId}
                  onSelect={setRowId}
                  isDimmed={(row) => getRowChange(row) === "delete"}
                />
              ) : (
                <ListEmpty icon={Rows3} title={dataTitle} description={dataDescription} />
              ))}

            {view === "queries" &&
              (queries.length > 0 ? (
                <DataList
                  label="Live queries"
                  testId="db-queries"
                  rows={queries}
                  columns={queryColumns}
                  getKey={(query) => query.key}
                  selectedKey={queryKey}
                  onSelect={setQueryKey}
                />
              ) : (
                <ListEmpty
                  icon={Zap}
                  title={inspection.queries.length > 0 ? "No matching live queries" : "Nothing subscribed"}
                  description={
                    inspection.queries.length > 0
                      ? "No live query matches the search, the filter or the collection."
                      : "No live queries."
                  }
                />
              ))}

            {view === "outbox" &&
              (writes.length > 0 ? (
                <DataList
                  label="Outbox"
                  testId="db-outbox"
                  rows={writes}
                  columns={writeColumns}
                  getKey={(write) => write.id}
                  selectedKey={writeId}
                  onSelect={setWriteId}
                />
              ) : (
                <ListEmpty
                  icon={Inbox}
                  title={inspection.outbox.length > 0 ? "No matching writes" : "No writes waiting"}
                  description={
                    inspection.outbox.length > 0
                      ? "No write matches the search, the filter or the collection."
                      : "The outbox is empty."
                  }
                />
              ))}
          </>
        )}
      </ModuleBody>
    </ModulePage>
  );
};
