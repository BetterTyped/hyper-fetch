import { Database, Send } from "lucide-react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { Panel, PanelEmpty, ShareBar, StatsCell, StatsRow, StatsTable } from "./stats.kit";
import { toWidth } from "./stats.utils";
import type { StripKpi } from "@/components/module/kpi-strip";
import { KpiStrip } from "@/components/module/kpi-strip";
import { Dash } from "@/components/module/status";
import { formatCount, formatPercent } from "@/pages/dashboard/applications/pulse.utils";
import type { InspectedDb } from "@/store/applications/db.store";
import { useDbStore } from "@/store/applications/db.store";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const emptyDbs: Record<string, InspectedDb> = {};

type WriteCounts = { insert: number; update: number; delete: number; unsent: number; total: number };

/**
 * The local data of the app: how many rows each collection holds, how its queries are answered and which writes still
 * wait for the server. Covers every db of the app, each collection named by its db when there is more than one.
 */
export const StatsDb = ({ name }: { name: string }) => {
  const dbs = useDbStore(useShallow((state) => state.applications[name]?.dbs ?? emptyDbs));
  const list = useMemo(() => Object.values(dbs), [dbs]);
  const several = list.length > 1;

  const collections = useMemo(
    () =>
      list
        .flatMap((db) =>
          db.inspection.collections.map((collection) => ({
            key: `${db.id}\u0000${collection.name}`,
            label: several ? `${db.id} · ${collection.name}` : collection.name,
            rows: collection.rows,
            changes: collection.layers.length,
            subsets: collection.subsets.length,
            observers: collection.subsets.reduce((sum, subset) => sum + subset.observers, 0),
          })),
        )
        .toSorted((a, b) => b.rows - a.rows || a.label.localeCompare(b.label)),
    [list, several],
  );
  const queries = useMemo(() => list.flatMap((db) => db.inspection.queries), [list]);
  const outbox = useMemo(() => list.flatMap((db) => db.inspection.outbox), [list]);

  const writes = useMemo(() => {
    const counts = new Map<string, WriteCounts>();
    outbox.forEach((write) => {
      const entry = counts.get(write.collection) ?? { insert: 0, update: 0, delete: 0, unsent: 0, total: 0 };
      if (write.op === "insert" || write.op === "update" || write.op === "delete") {
        entry[write.op] += 1;
      }
      entry.unsent += write.sent ? 0 : 1;
      entry.total += 1;
      counts.set(write.collection, entry);
    });
    return [...counts.entries()].toSorted(([, a], [, b]) => b.total - a.total);
  }, [outbox]);

  const rows = collections.reduce((sum, collection) => sum + collection.rows, 0);
  const changes = collections.reduce((sum, collection) => sum + collection.changes, 0);
  const local = queries.filter((query) => query.plan.answeredLocally).length;
  const failing = queries.filter((query) => query.status === "error").length;
  const unsent = outbox.filter((write) => !write.sent).length;
  const largest = collections[0]?.rows ?? 0;

  const kpis: StripKpi[] = [
    {
      label: "Collections",
      value: collections.length,
      note: list.length > 0 ? plural(list.length, "db") : "No db yet",
    },
    { label: "Rows", value: formatCount(rows), note: collections.length > 0 ? "Held on this device" : "–" },
    {
      label: "Live queries",
      value: queries.length,
      tone: failing ? "err" : undefined,
      note: failing ? `${failing} failing` : `${queries.filter((query) => query.subscribers > 0).length} observed`,
    },
    {
      label: "Answered locally",
      value: queries.length > 0 ? formatPercent(local, queries.length) : "–",
      tone: local ? "ok" : undefined,
      note: queries.length > 0 ? `${local} of ${queries.length} without a request` : "No queries yet",
    },
    {
      label: "Pending writes",
      value: outbox.length,
      tone: outbox.length > 0 ? "warn" : undefined,
      note: outbox.length > 0 ? `${unsent} not sent yet` : "Everything is synced",
    },
    {
      label: "Optimistic changes",
      value: changes,
      tone: changes ? "violet" : undefined,
      note: changes ? "Shown before the server confirms" : "None",
    },
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="stats-db">
      <KpiStrip label="Db totals" items={kpis} />

      <div className="grid gap-3 @[980px]/stats:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel title="Collections" hint={collections.length > 0 ? `${collections.length} · by rows` : undefined}>
          {collections.length === 0 ? (
            <PanelEmpty icon={Database} title="No collections yet">
              Pass your db to the devtools plugin to see its collections here.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Collections by rows"
              columns={[
                { label: "Collection" },
                { label: "Share", width: "24%" },
                { label: "Rows", align: "right", width: "60px" },
                { label: "Changes", align: "right", width: "64px" },
                { label: "Subsets", align: "right", width: "60px" },
              ]}
            >
              {collections.map((collection) => (
                <StatsRow key={collection.key}>
                  <StatsCell className="font-mono text-xs text-zinc-200">
                    <span title={collection.label}>{collection.label}</span>
                  </StatsCell>
                  <StatsCell>
                    <ShareBar value={toWidth(collection.rows, largest)} color="#a78bfa" />
                  </StatsCell>
                  <StatsCell align="right" className="text-zinc-100">
                    {collection.rows}
                  </StatsCell>
                  <StatsCell align="right">
                    {collection.changes ? <span className="text-violet-300">{collection.changes}</span> : <Dash />}
                  </StatsCell>
                  <StatsCell align="right">{collection.subsets || <Dash />}</StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
        </Panel>

        <Panel title="Pending writes" hint={outbox.length > 0 ? `${outbox.length} · by collection` : undefined}>
          {writes.length === 0 ? (
            <PanelEmpty icon={Send} title="Everything is synced">
              Writes wait here until the server confirms them.
            </PanelEmpty>
          ) : (
            <StatsTable
              label="Pending writes by collection"
              columns={[
                { label: "Collection" },
                { label: "Insert", align: "right", width: "52px" },
                { label: "Update", align: "right", width: "56px" },
                { label: "Delete", align: "right", width: "52px" },
                { label: "Unsent", align: "right", width: "56px" },
              ]}
            >
              {writes.map(([collection, counts]) => (
                <StatsRow key={collection}>
                  <StatsCell className="font-mono text-xs text-zinc-200">{collection}</StatsCell>
                  <StatsCell align="right">{counts.insert || <Dash />}</StatsCell>
                  <StatsCell align="right">{counts.update || <Dash />}</StatsCell>
                  <StatsCell align="right">{counts.delete || <Dash />}</StatsCell>
                  <StatsCell align="right">
                    {counts.unsent ? <span className="text-amber-300">{counts.unsent}</span> : <Dash />}
                  </StatsCell>
                </StatsRow>
              ))}
            </StatsTable>
          )}
        </Panel>
      </div>
    </div>
  );
};
