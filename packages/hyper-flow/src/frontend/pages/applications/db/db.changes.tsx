import { Check, Clock, Rows3 } from "lucide-react";

import { Mono, MiniTable, OpTag } from "./db.kit";
import type { DbCollection, DbRow, DbWrite, FieldChange } from "./db.utils";
import {
  diffRow,
  findWriteOfChange,
  formatCellValue,
  getRowChange,
  getWriteLook,
  pluralize,
  rowLooks,
} from "./db.utils";
import {
  Callout,
  InspectorData,
  InspectorHeader,
  InspectorNote,
  InspectorPane,
  InspectorSection,
  InspectorTabPanels,
  useInspectorTab,
} from "@/components/module/inspector";
import { Dash, StatusGlyph } from "@/components/module/status";
import { cn } from "@/lib/utils";
import type { InspectedDb } from "@/store/applications/db.store";

/* -------------------------------------------------------------------------------------------------
 * Changes
 * -----------------------------------------------------------------------------------------------*/

const changeColumns = [
  { header: "Field", width: "minmax(72px,0.8fr)" },
  { header: "Server", width: "minmax(0,1fr)" },
  { header: "In the app", width: "minmax(0,1fr)" },
];
const changeTemplate = { gridTemplateColumns: changeColumns.map((column) => column.width).join(" ") };

/** A value in the changes table, `–` where the field does not exist on that side */
const ChangeValue = ({ value, missing, className }: { value: unknown; missing: boolean; className?: string }) => (
  <span role="cell" className={cn("truncate font-mono text-xs", className)} title={formatCellValue(value)}>
    {missing ? <Dash /> : formatCellValue(value) || <span className="text-zinc-600">&quot;&quot;</span>}
  </span>
);

/** The fields that differ between the server row and the row the app shows */
const ChangesTable = ({ label, changes }: { label: string; changes: FieldChange[] }) => (
  <MiniTable label={label} columns={changeColumns}>
    {changes.map((change) => (
      <div
        key={change.field}
        role="row"
        style={changeTemplate}
        className="grid min-h-8 items-center gap-x-3 border-b border-white/[0.035] py-1 last:border-0"
      >
        <span role="cell" className="truncate font-mono text-xs text-zinc-400" title={change.field}>
          {change.field}
        </span>
        <ChangeValue
          value={change.before}
          missing={change.kind === "added"}
          className={cn(change.kind !== "added" && "text-zinc-500 line-through decoration-zinc-600")}
        />
        <ChangeValue
          value={change.after}
          missing={change.kind === "removed"}
          className={cn(change.kind === "removed" ? "text-zinc-500" : "text-amber-200")}
        />
      </div>
    ))}
  </MiniTable>
);

/** The pending writes over a row, each opening its write in the outbox */
const PendingWrites = ({
  row,
  outbox,
  onOpenWrite,
}: {
  row: DbRow;
  outbox: DbWrite[];
  onOpenWrite: (id: string) => void;
}) => (
  <div className="-mx-2 flex flex-col">
    {row.pending.map((change) => {
      const write = findWriteOfChange(outbox, change.id);
      return (
        <button
          key={change.id}
          type="button"
          disabled={!write}
          title={write ? "Open this write in the outbox" : "Not in the outbox"}
          onClick={() => write && onOpenWrite(write.id)}
          className="flex h-8 min-w-0 items-center gap-2.5 rounded-[7px] px-2 text-left text-[12.5px] transition-colors enabled:hover:bg-white/[0.035]"
        >
          <OpTag op={change.type} />
          <Mono className="truncate text-zinc-300">{Object.keys(change.values).join(", ") || "no fields"}</Mono>
          <span className="ml-auto flex flex-none items-center gap-2">
            {write && <StatusGlyph status={getWriteLook(write)} />}
            <Mono className="text-zinc-500">{change.id}</Mono>
          </span>
        </button>
      );
    })}
  </div>
);

/** What a row's pending writes change, or why there is nothing to compare */
export const RowChanges = ({
  row,
  outbox,
  onOpenWrite,
}: {
  row: DbRow;
  outbox: DbWrite[];
  onOpenWrite: (id: string) => void;
}) => {
  const changes = diffRow(row);
  const change = getRowChange(row);
  return (
    <>
      <InspectorPane>
        {change === "synced" && (
          <Callout icon={Check} tone="ok" title="Matches the server">
            No pending write changes this row.
          </Callout>
        )}
        {change === "insert" && (
          <Callout icon={Clock} tone="ok" title="Not on the server yet">
            A pending insert adds this row. It stays local until the server confirms it.
          </Callout>
        )}
        {change === "delete" && (
          <Callout icon={Clock} tone="err" title="Hidden by a pending delete">
            Queries no longer see the row. The server still has it until the delete is confirmed.
          </Callout>
        )}
        {change === "update" && (
          <Callout icon={Clock} tone="warn" title="Changed in the app first">
            {pluralize(changes.length, "field")} {changes.length === 1 ? "differs" : "differ"} from the server until the
            pending writes are confirmed.
          </Callout>
        )}
        {changes.length > 0 && <ChangesTable label="Changed fields" changes={changes} />}
      </InspectorPane>
      {row.pending.length > 0 && (
        <InspectorSection title="Pending writes" count={row.pending.length}>
          <PendingWrites row={row} outbox={outbox} onOpenWrite={onOpenWrite} />
        </InspectorSection>
      )}
    </>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Row
 * -----------------------------------------------------------------------------------------------*/

type RowTab = "current" | "server" | "changes";

export const RowInspector = ({
  db,
  collection,
  row,
  onClose,
  onOpenWrite,
}: {
  db: InspectedDb;
  collection: DbCollection;
  row: DbRow;
  onClose: () => void;
  onOpenWrite: (id: string) => void;
}) => {
  const tabs = useInspectorTab<RowTab>("db-row", [
    { id: "current", label: "Current" },
    { id: "server", label: "Server" },
    { id: "changes", label: "Changes", count: row.pending.length },
  ]);
  const change = getRowChange(row);

  return (
    <div data-testid="db-row-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-center gap-2">
            <Rows3 className="size-3.5 flex-none text-zinc-500" />
            <span className="truncate font-mono text-[16px] font-medium tracking-tight">
              {collection.name} <span className="text-zinc-600">/</span> {String(row.key)}
            </span>
          </h2>
        }
        status={rowLooks[change]}
        meta={[row.pending.length > 0 && pluralize(row.pending.length, "pending write"), db.id]}
        tabs={tabs}
        onClose={onClose}
      />
      <InspectorTabPanels
        tabs={tabs}
        panels={{
          current: (
            <InspectorPane>
              <InspectorData
                data={row.current}
                label="Current row"
                empty={
                  <InspectorNote title="Hidden">A pending delete removes this row from every query.</InspectorNote>
                }
              />
              <p className="text-[11.5px] text-zinc-500">
                The row as queries see it, with every pending write applied.
              </p>
            </InspectorPane>
          ),
          server: (
            <InspectorPane>
              <InspectorData
                data={row.server}
                label="Server row"
                empty={<InspectorNote title="Not on the server">Only a pending insert adds this row.</InspectorNote>}
              />
              <p className="text-[11.5px] text-zinc-500">The row as the server last sent it.</p>
            </InspectorPane>
          ),
          changes: <RowChanges row={row} outbox={db.inspection.outbox} onOpenWrite={onOpenWrite} />,
        }}
      />
    </div>
  );
};
