import { AlertTriangle, ArrowRight, Check, Clock, Cloud, Copy, Eye, Laptop, Split, Table2 } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment } from "react";
import { toast } from "sonner";

import type { DbCollection, DbQuery, DbWrite } from "./db.utils";
import {
  describeConditions,
  describeOrder,
  describeWhere,
  formatClock,
  formatCount,
  formatDate,
  getCollectionLook,
  getSubsetStates,
  getWriteLook,
  opTones,
  parseQueryKey,
  pluralize,
  queryStatusLooks,
} from "./db.utils";
import { JSONViewer } from "@/components/json-viewer/json-viewer";
import {
  Callout,
  CodeCard,
  Inspector,
  InspectorAction,
  InspectorColumns,
  InspectorHeader,
  InspectorSection,
  KeyValues,
} from "@/components/module/inspector";
import { Dash, Pill, StatusGlyph, toneStyle } from "@/components/module/status";
import { useClipboard } from "@/hooks/use-clipboard";
import { cn } from "@/lib/utils";
import type { InspectedDb } from "@/store/applications/db.store";

const Mono = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("font-mono text-xs", className)}>{children}</span>
);

const Note = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="text-[12.5px] text-zinc-500">
    <b className="font-medium text-zinc-300">{title}</b> · {children}
  </p>
);

/** The time of day, the full date shows on hover */
const Time = ({ timestamp }: { timestamp: number }) => (
  <span className="font-mono text-xs" title={formatDate(timestamp)}>
    {formatClock(timestamp)}
  </span>
);

/** An insert, update or delete, in its own color */
export const OpTag = ({ op }: { op: string }) => (
  <span
    style={toneStyle(opTones[op] ?? "muted")}
    className="w-[46px] flex-none font-mono text-[10px] font-bold uppercase leading-none text-(--t)"
  >
    {op}
  </span>
);

/** How the db answers a query: from the rows it holds, or by asking a loader */
export const PlanPill = ({ plan }: { plan: DbQuery["plan"] }) => {
  if (plan.kind === "error") {
    return <Pill tone="err">No plan</Pill>;
  }
  if (plan.kind === "local") {
    return (
      <Pill tone="ok">
        <Laptop className="size-3" />
        Local only
      </Pill>
    );
  }
  if (plan.answeredLocally) {
    return (
      <Pill tone="ok">
        <Laptop className="size-3" />
        Local
      </Pill>
    );
  }
  if (plan.parts?.length) {
    return (
      <Pill tone="cyan">
        <Split className="size-3" />
        Split · {plan.parts.length}
      </Pill>
    );
  }
  return (
    <Pill tone="info">
      <Cloud className="size-3" />
      {plan.loader === undefined ? "Remote" : `Loader ${plan.loader}`}
    </Pill>
  );
};

/** A small table inside the inspector */
const MiniTable = ({
  label,
  columns,
  children,
}: {
  label: string;
  columns: { header: string; width: string; align?: "right" }[];
  children: ReactNode;
}) => {
  const template = { gridTemplateColumns: columns.map((column) => column.width).join(" ") };
  return (
    <div role="table" aria-label={label} className="flex flex-col text-[12.5px]">
      <div
        role="row"
        style={template}
        className="grid h-7 items-center gap-x-3 border-b border-white/[0.055] text-[11px] font-medium text-zinc-500"
      >
        {columns.map((column) => (
          <span key={column.header} role="columnheader" className={cn(column.align === "right" && "text-right")}>
            {column.header}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Collection
 * -----------------------------------------------------------------------------------------------*/

const subsetColumns = [
  { header: "Subset", width: "minmax(0,1fr)" },
  { header: "Loader", width: "44px" },
  { header: "Rows", width: "40px", align: "right" as const },
  { header: "State", width: "118px", align: "right" as const },
  { header: "Queries", width: "48px", align: "right" as const },
];
const subsetTemplate = { gridTemplateColumns: subsetColumns.map((column) => column.width).join(" ") };

const subsetTone = (subset: DbCollection["subsets"][number]) => {
  if (subset.error !== null && subset.error !== undefined) {
    return "err" as const;
  }
  if (subset.loading) {
    return "info" as const;
  }
  return subset.fresh ? ("ok" as const) : ("warn" as const);
};

const CollectionInspector = ({
  db,
  collection,
  onClose,
  onOpenQuery,
}: {
  db: InspectedDb;
  collection: DbCollection;
  onClose: () => void;
  onOpenQuery: (key: string) => void;
}) => {
  const queries = db.inspection.queries.filter((query) => query.collection === collection.name);
  const writes = db.inspection.outbox.filter((write) => write.collection === collection.name);
  const loaded = collection.subsets.reduce((sum, subset) => sum + subset.rows, 0);

  return (
    <div data-testid="db-collection-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-center gap-2">
            <Table2 className="size-3.5 flex-none text-zinc-500" />
            <span className="truncate font-mono text-[16px] font-medium tracking-tight">{collection.name}</span>
          </h2>
        }
        status={getCollectionLook(collection)}
        meta={[
          pluralize(collection.rows, "row"),
          pluralize(collection.subsets.length, "subset"),
          collection.layers.length > 0 && pluralize(collection.layers.length, "pending write"),
        ]}
        onClose={onClose}
      />

      {collection.subsets.length > 0 && (
        <div className="px-5 py-5">
          <div className="rounded-[10px] bg-white/[0.025] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]">
            <div className="mb-2.5 flex justify-between text-[11.5px] text-zinc-500">
              <span>Loaded subsets by rows</span>
              <span className="tabular-nums">
                {formatCount(loaded)} in subsets · {formatCount(collection.rows)} held
              </span>
            </div>
            <div className="flex h-2 gap-0.5">
              {collection.subsets.map((subset) => (
                <i
                  key={`${subset.kind}:${subset.id}`}
                  title={`${subset.kind === "key" ? `key ${subset.id}` : subset.id} · ${pluralize(subset.rows, "row")}`}
                  style={{ ...toneStyle(subsetTone(subset)), flex: Math.max(subset.rows, 1) }}
                  className={cn("block min-w-[3px] rounded-sm bg-(--t)", !subset.live && "opacity-55")}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      <InspectorSection title="Details">
        <KeyValues
          items={[
            ["Rows", formatCount(collection.rows)],
            ["Subsets", collection.subsets.length],
            ["Live queries", queries.length],
            ["Optimistic layers", collection.layers.length],
            ["Outbox writes", writes.length],
            ["Snapshot at", <Time key="snapshot" timestamp={db.updatedAt} />],
            ["Database", <Mono key="db">{db.id}</Mono>, { wide: true }],
          ]}
        />
      </InspectorSection>

      <InspectorSection title="Subsets" count={collection.subsets.length}>
        {collection.subsets.length > 0 ? (
          <MiniTable label={`Subsets of ${collection.name}`} columns={subsetColumns}>
            {collection.subsets.map((subset) => (
              <div
                key={`${subset.kind}:${subset.id}`}
                role="row"
                data-testid="db-subset"
                style={subsetTemplate}
                className="grid min-h-8 items-center gap-x-3 border-b border-white/[0.035] py-1 last:border-0"
              >
                <span role="cell" className="truncate font-mono text-xs" title={subset.id}>
                  {subset.kind === "key" ? `key ${subset.id}` : subset.id}
                </span>
                <span role="cell" className="font-mono text-xs text-zinc-500">
                  {subset.loader}
                </span>
                <span role="cell" className="text-right tabular-nums">
                  {subset.rows}
                </span>
                <span role="cell" className="flex justify-end gap-1">
                  {getSubsetStates(subset).map((state, index) => (
                    <Fragment key={state.label}>
                      {/* Spaced, so the states read and copy as words */}
                      {index > 0 && " "}
                      <Pill tone={state.tone}>{state.label}</Pill>
                    </Fragment>
                  ))}
                </span>
                <span role="cell" className="text-right tabular-nums text-zinc-400">
                  {subset.observers}
                </span>
              </div>
            ))}
          </MiniTable>
        ) : (
          <Note title="No subsets loaded">No query has read this collection yet.</Note>
        )}
      </InspectorSection>

      <InspectorSection title="Optimistic layers" count={collection.layers.length}>
        {collection.layers.length > 0 ? (
          <div className="flex flex-col">
            {collection.layers.map((layer) => (
              <div key={layer.id} className="flex h-8 items-center gap-2.5 text-[12.5px]">
                <OpTag op={layer.type} />
                <Mono className="truncate text-zinc-100">{String(layer.key)}</Mono>
                <Mono className="ml-auto truncate text-zinc-500">{layer.id}</Mono>
              </div>
            ))}
          </div>
        ) : (
          <Note title="No optimistic layers">Every row matches the server.</Note>
        )}
      </InspectorSection>

      <InspectorSection title="Live queries" count={queries.length}>
        {queries.length > 0 ? (
          <div className="-mx-2 flex flex-col">
            {queries.map((query) => (
              <button
                key={query.key}
                type="button"
                title="Open this live query"
                onClick={() => onOpenQuery(query.key)}
                className="flex h-8 min-w-0 items-center gap-2.5 rounded-[7px] px-2 text-left transition-colors hover:bg-white/[0.035]"
              >
                <StatusGlyph status={queryStatusLooks[query.status]} />
                <Mono className="truncate text-zinc-300">{describeWhere(query) || "every row"}</Mono>
                <span className="ml-auto flex-none">
                  <PlanPill plan={query.plan} />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Note title="No live queries">Nothing reads this collection right now.</Note>
        )}
      </InspectorSection>
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Live query
 * -----------------------------------------------------------------------------------------------*/

const PlanStep = ({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) => (
  <div
    className={cn(
      "flex min-w-0 flex-1 flex-col gap-1 rounded-[9px] bg-white/[0.025] px-2.5 py-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]",
      className,
    )}
  >
    <small className="text-[11px] text-zinc-500">{label}</small>
    <code className="break-words font-mono text-[11.5px] text-zinc-100">{children}</code>
  </div>
);

const QueryInspector = ({ db, query, onClose }: { db: InspectedDb; query: DbQuery; onClose: () => void }) => {
  const { copy } = useClipboard({
    onSuccess: () => toast.success("Copied to clipboard"),
    onError: () => toast.error("Could not copy to clipboard"),
  });
  const definition = parseQueryKey(query.key);
  const where = describeWhere(query);
  const order = describeOrder(definition);
  const { plan } = query;

  return (
    <div data-testid="db-query-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-baseline gap-2 font-mono font-medium">
            <span className="flex-none text-[16px] tracking-tight">{query.collection}</span>
            {where && <span className="truncate text-[13px] font-normal text-zinc-500">where {where}</span>}
          </h2>
        }
        status={queryStatusLooks[query.status]}
        meta={[
          query.rows !== undefined && pluralize(query.rows, "row"),
          pluralize(query.subscribers, "subscriber"),
          db.id,
        ]}
        actions={<InspectorAction icon={Copy} label="Copy plan" onClick={() => copy(JSON.stringify(plan, null, 2))} />}
        onClose={onClose}
      />

      <InspectorColumns
        data={
          <>
            <InspectorSection title="Definition" defaultOpen={false}>
              <CodeCard>
                <JSONViewer data={definition ?? { key: query.key }} />
              </CodeCard>
            </InspectorSection>

            <InspectorSection title="Plan" defaultOpen={false}>
              <CodeCard>
                <JSONViewer data={plan} />
              </CodeCard>
            </InspectorSection>
          </>
        }
      >
        <div className="flex flex-col gap-3 px-5 py-5">
          {query.status === "error" && (
            <Callout icon={AlertTriangle} tone="err" title="The query failed to load">
              Its first load failed, so it has no rows to show.
            </Callout>
          )}
          <div className="flex items-stretch gap-1.5">
            <PlanStep label={plan.loader === undefined ? "Sent to no loader" : `Sent to loader ${plan.loader}`}>
              {plan.sent.length > 0 ? describeConditions(plan.sent) : <span className="text-zinc-500">nothing</span>}
            </PlanStep>
            <ArrowRight className="size-3.5 flex-none self-center text-zinc-600" />
            <PlanStep label="Filtered locally">
              {plan.local.length > 0 ? describeConditions(plan.local) : <span className="text-zinc-500">nothing</span>}
            </PlanStep>
            <ArrowRight className="size-3.5 flex-none self-center text-zinc-600" />
            <PlanStep label="Result" className="flex-[0.6]">
              {query.rows === undefined ? queryStatusLooks[query.status].label : pluralize(query.rows, "row")}
            </PlanStep>
          </div>
        </div>

        <InspectorSection title="Details">
          <KeyValues
            items={[
              ["Collection", <Mono key="collection">{query.collection}</Mono>],
              ["Plan", <PlanPill key="plan" plan={plan} />],
              ["Limit", definition?.limit ?? <Dash key="limit" />],
              ["Answered locally", plan.answeredLocally ? "Yes" : "No"],
              ["Subscribers", query.subscribers],
              ["Rows", query.rows ?? <Dash key="rows" />],
              ["Where", where ? <Mono key="where">{where}</Mono> : <Dash key="where" />, { wide: true }],
              ["Order", order ? <Mono key="order">{order}</Mono> : <Dash key="order" />, { wide: true }],
            ]}
          />
        </InspectorSection>

        <InspectorSection title="Syncs" count={plan.syncs.length}>
          {plan.syncs.length > 0 ? (
            <div className="flex flex-col">
              {plan.syncs.map((sync) => (
                <div key={`${sync.type}:${sync.topic}`} className="flex h-8 items-center gap-2.5 text-[12.5px]">
                  <span className="w-[60px] flex-none text-zinc-500">{sync.type}</span>
                  <Mono className="truncate text-zinc-100">{sync.topic}</Mono>
                </div>
              ))}
            </div>
          ) : (
            <Note title="No syncs">Nothing keeps this result live. It changes only with local writes and reloads.</Note>
          )}
        </InspectorSection>

        {!!plan.parts?.length && (
          <InspectorSection title="Parts" count={plan.parts.length}>
            <div className="flex flex-col">
              {plan.parts.map((part, index) => (
                // eslint-disable-next-line react/no-array-index-key
                <div key={index} className="flex min-h-8 items-center gap-2.5 text-[12.5px]">
                  <span className="w-5 flex-none tabular-nums text-zinc-600">{index + 1}</span>
                  <Mono className="truncate text-zinc-100">{describeConditions(part.sent) || "nothing sent"}</Mono>
                  <span className="ml-auto flex-none">
                    {part.answeredLocally ? <Pill tone="ok">Local</Pill> : <Pill tone="info">Loader</Pill>}
                  </span>
                </div>
              ))}
            </div>
          </InspectorSection>
        )}
      </InspectorColumns>
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Write
 * -----------------------------------------------------------------------------------------------*/

const WriteInspector = ({ db, write, onClose }: { db: InspectedDb; write: DbWrite; onClose: () => void }) => {
  const dependsOn = write.dependsOn ?? [];
  const hasRaw = write.values !== undefined || !!write.transaction;

  const summary = (
    <>
      <div className="px-5 py-5">
        {write.sent ? (
          <Callout icon={Check} tone="ok" title="Sent to the server">
            It leaves the outbox once the server confirms it.
          </Callout>
        ) : (
          <Callout icon={Clock} tone="warn" title="Applied optimistically">
            The app already shows this change.{" "}
            {dependsOn.length > 0
              ? `It is sent after the ${pluralize(dependsOn.length, "write")} it depends on.`
              : "It has not been sent yet."}
          </Callout>
        )}
      </div>

      <InspectorSection title="Details">
        <KeyValues
          items={[
            ["Operation", write.op],
            ["Status", getWriteLook(write).label],
            ["Collection", <Mono key="collection">{write.collection}</Mono>],
            ["Queued", <Time key="queued" timestamp={write.createdAt} />],
            ["Transaction", write.transaction?.name ?? <Dash key="transaction" />],
            [
              "Key",
              <Mono key="key">
                {String(write.key)}
                {write.temporaryKey && <span className="ml-2 font-sans text-zinc-500">temporary</span>}
              </Mono>,
              { wide: true },
            ],
            ["Write", <Mono key="id">{write.id}</Mono>, { wide: true }],
            [
              "Depends on",
              dependsOn.length > 0 ? <Mono key="depends">{dependsOn.join(", ")}</Mono> : <Dash key="depends" />,
              { wide: true },
            ],
          ]}
        />
      </InspectorSection>
    </>
  );

  const raw = (
    <>
      {write.values !== undefined && (
        <InspectorSection title={write.op === "delete" ? "Removed values" : "Values"}>
          <CodeCard>
            <JSONViewer data={write.values} />
          </CodeCard>
        </InspectorSection>
      )}

      {write.transaction && (
        <InspectorSection title="Transaction writes" count={write.transaction.writes.length} defaultOpen={false}>
          <CodeCard>
            <JSONViewer data={write.transaction.writes} />
          </CodeCard>
        </InspectorSection>
      )}
    </>
  );

  return (
    <div data-testid="db-write-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-center gap-2">
            <OpTag op={write.op} />
            <span className="truncate font-mono text-[16px] font-medium tracking-tight">
              {write.collection} <span className="text-zinc-600">/</span> {String(write.key)}
            </span>
          </h2>
        }
        status={getWriteLook(write)}
        meta={[`Queued ${formatClock(write.createdAt)}`, write.transaction?.name, db.id]}
        onClose={onClose}
      />

      {hasRaw ? <InspectorColumns data={raw}>{summary}</InspectorColumns> : summary}
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Inspector
 * -----------------------------------------------------------------------------------------------*/

export type DbSelection =
  | { kind: "collection"; collection: DbCollection }
  | { kind: "query"; query: DbQuery }
  | { kind: "write"; write: DbWrite }
  | null;

/** Rendered only while something is picked, as a card floating over the list */
export const DbInspector = ({
  db,
  selection,
  onClose,
  onOpenQuery,
}: {
  db: InspectedDb;
  selection: NonNullable<DbSelection>;
  onClose: () => void;
  onOpenQuery: (key: string) => void;
}) => {
  return (
    <Inspector label="Db details" onClose={onClose}>
      {selection.kind === "collection" && (
        <CollectionInspector db={db} collection={selection.collection} onClose={onClose} onOpenQuery={onOpenQuery} />
      )}
      {selection.kind === "query" && <QueryInspector db={db} query={selection.query} onClose={onClose} />}
      {selection.kind === "write" && <WriteInspector db={db} write={selection.write} onClose={onClose} />}
    </Inspector>
  );
};

/** Subscribers of a query, with an eye like the other modules' observers */
export const Subscribers = ({ count }: { count: number }) => (
  <span className={cn("inline-flex items-center gap-1.5 tabular-nums", count === 0 && "text-zinc-600")}>
    <Eye className="size-3 text-zinc-500" />
    {count}
  </span>
);
