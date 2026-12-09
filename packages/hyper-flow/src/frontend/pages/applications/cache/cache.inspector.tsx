import { AlertTriangle, Database, RotateCcw, Trash2, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";

import { LifetimeCard, useCacheState } from "./cache.lifetime";
import type { CacheRow } from "./cache.utils";
import { CacheState, cacheStateLook, formatSpan, getLifetime, splitEntry } from "./cache.utils";
import type { InspectorTabsState } from "@/components/module/inspector";
import {
  Callout,
  Inspector,
  InspectorAction,
  InspectorData,
  InspectorHeader,
  InspectorPane,
  InspectorSection,
  InspectorTabPanels,
  KeyValues,
  useInspectorTab,
} from "@/components/module/inspector";
import { Dash, MethodTag, Pill } from "@/components/module/status";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, ConfirmSubject } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import type { DevtoolsCacheEvent } from "@/context/applications/types";
import type { SimulatedError } from "@/store/applications/apps.store";
import { useCacheStore } from "@/store/applications/cache.store";
import { formatBytes } from "@/utils/format";
import { formatClock, formatDate } from "@/utils/time";

const Mono = ({ children }: { children: ReactNode }) => <span className="font-mono text-xs">{children}</span>;

/** The time of day, the full date shows on hover */
const Time = ({ timestamp }: { timestamp: number }) => (
  <span className="font-mono text-xs" title={formatDate(timestamp)}>
    {formatClock(timestamp)}
  </span>
);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

type CacheData = DevtoolsCacheEvent["cacheData"];

type Dialogs = "invalidate" | "remove" | "error" | null;

/** The header follows the state of the entry, which changes with time alone */
type CacheTab = "overview" | "data" | "settings";

const CacheHeader = ({
  row,
  actions,
  tabs,
  onClose,
}: {
  row: CacheRow;
  actions: ReactNode;
  tabs: InspectorTabsState<CacheTab>;
  onClose: () => void;
}) => {
  const state = useCacheState(row);
  const { status } = row.data;
  return (
    <InspectorHeader
      title={
        <span className="truncate font-mono text-[16px] font-medium tracking-tight" title={row.cacheKey}>
          {row.cacheKey}
        </span>
      }
      status={cacheStateLook[state]}
      statusLabel={state === CacheState.ERROR && status ? `${state} · ${String(status)}` : undefined}
      meta={[
        plural(row.observers, "observer"),
        formatBytes(row.size),
        row.data.hydrated && "Hydrated",
        row.data.isOffline && "Offline",
      ]}
      actions={actions}
      tabs={tabs}
      onClose={onClose}
    />
  );
};

/** A one-line preview of an error body, the way it is sent */
const previewBody = (body: unknown) => (typeof body === "string" ? body : JSON.stringify(body));

const SimulateErrorDialog = ({
  open,
  onOpenChange,
  onSimulate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSimulate: (error: SimulatedError) => void;
}) => {
  const { application } = useDevtools();
  const [selectedName, setSelectedName] = useState("");
  const { simulatedErrors } = application.settings;
  const entries = Object.entries(simulatedErrors);
  const selected = simulatedErrors[selectedName] as SimulatedError | undefined;

  // Every opening starts without a choice, so an error is never sent by habit
  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setSelectedName("");
    }
    onOpenChange(isOpen);
  };

  const simulate = () => {
    if (selected) {
      onSimulate(selected);
      handleOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={Zap} tone="warn">
          <DialogTitle>Simulate error</DialogTitle>
          <DialogDescription>
            The entry takes the chosen error as its response, so every hook that reads it shows the failure.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {entries.length > 0 ? (
            <RadioGroup aria-label="Errors" value={selectedName} onValueChange={setSelectedName} className="gap-1.5">
              {entries.map(([name, error]) => (
                <label
                  key={name}
                  htmlFor={name}
                  className="flex cursor-pointer items-start gap-3 rounded-[10px] bg-white/[0.022] px-3.5 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)] transition-[background-color,box-shadow] duration-150 hover:bg-white/[0.045] has-[[data-state=checked]]:bg-[#fbc646]/[0.055] has-[[data-state=checked]]:shadow-[inset_0_0_0_1px_rgba(251,198,70,.42)]"
                >
                  <RadioGroupItem value={name} id={name} className="mt-px" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[13px] leading-4 font-medium text-zinc-100">{name}</span>
                      <Pill tone="err" className="font-mono">
                        {String(error.status)}
                      </Pill>
                    </span>
                    <span className="truncate font-mono text-[11.5px] text-zinc-500">{previewBody(error.body)}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          ) : (
            <div className="flex flex-col items-center gap-1 rounded-[10px] px-6 py-8 text-center text-[12.5px] text-zinc-500 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)]">
              <AlertTriangle className="mb-1 size-[18px] text-zinc-600" />
              <b className="font-medium text-zinc-300">No errors to simulate</b>
              Add one in the settings of {application.name}.
            </div>
          )}
        </DialogBody>
        <DialogFooter
          note={
            selected ? (
              <>
                Responds with <span className="font-mono text-zinc-300">{String(selected.status)}</span>
              </>
            ) : (
              "Pick an error"
            )
          }
        >
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button disabled={!selected} onClick={simulate}>
            <Zap />
            Simulate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const CacheDetails = ({ row, onClose }: { row: CacheRow; onClose: () => void }) => {
  const { application, client } = useDevtools();
  const setCacheItem = useCacheStore((state) => state.setCacheItem);
  const [dialog, setDialog] = useState<Dialogs>(null);

  const { cacheKey, data } = row;
  const parts = useMemo(() => splitEntry(data), [data]);
  const life = getLifetime(data, data.responseTimestamp);

  // Hyper Flow keeps the value it wrote, and the app gets it flagged as set from outside
  const write = (cacheData: CacheData) => {
    setCacheItem({ application: application.name, cacheKey, cacheData });
    client.cache.events.emitCacheData(cacheData, true);
  };

  const onChangeData = (changed: Partial<CacheData>) => {
    write({ ...data, ...changed, version: client.cache.version, cached: true });
  };

  const invalidate = () => {
    client.cache.events.emitInvalidation(cacheKey, true);
  };

  const remove = () => {
    client.cache.events.emitDelete(cacheKey, true);
  };

  const simulateError = (simulatedError: SimulatedError) => {
    write({
      ...data,
      data: null,
      error: simulatedError.body,
      status: simulatedError.status,
      responseTimestamp: Date.now(),
      extra: client.adapter.defaultExtra,
      success: false,
      cached: true,
    });
  };

  const closeDialog = (open: boolean) => {
    if (!open) {
      setDialog(null);
    }
  };

  const tabs = useInspectorTab<CacheTab>("cache", [
    { id: "overview", label: "Overview" },
    { id: "data", label: "Data" },
    { id: "settings", label: "Settings" },
  ]);

  const isError = data.success === false;
  const status = data.status === null || data.status === undefined ? null : String(data.status);

  return (
    <>
      <CacheHeader
        row={row}
        onClose={onClose}
        actions={
          <>
            <InspectorAction icon={RotateCcw} label="Invalidate" onClick={() => setDialog("invalidate")} />
            <InspectorAction icon={AlertTriangle} label="Simulate error" onClick={() => setDialog("error")} />
            <InspectorAction icon={Trash2} label="Remove" danger onClick={() => setDialog("remove")} />
          </>
        }
        tabs={tabs}
      />

      <InspectorTabPanels
        tabs={tabs}
        panels={{
          overview: (
            <>
              <div className="flex flex-col gap-3 px-5 py-5">
                {isError && (
                  <Callout
                    icon={AlertTriangle}
                    tone="err"
                    title={status ? `The last request failed with ${status}` : "The last request failed"}
                  >
                    Components reading this key get this error until a request succeeds.
                  </Callout>
                )}
                {row.mocked && !isError && (
                  <Callout icon={Zap} tone="violet" title="Mocked response">
                    The last request for this key returned its mock instead of calling the server.
                  </Callout>
                )}
                <LifetimeCard row={row} />
              </div>

              <InspectorSection title="Details">
                <KeyValues
                  items={[
                    ["Status", status ?? <Dash key="status" />],
                    ["Observers", row.observers],
                    ["Updated", <Time key="updated" timestamp={data.responseTimestamp} />],
                    ["Size", formatBytes(row.size)],
                    ["Stale time", formatSpan(life.staleTime)],
                    ["Cache time", formatSpan(life.cacheTime)],
                    ["Retries", data.retries ?? 0],
                    ["Version", data.version ? <Mono key="version">{data.version}</Mono> : <Dash key="version" />],
                    ["Cache key", <Mono key="key">{cacheKey}</Mono>, { wide: true }],
                    [
                      "Endpoint",
                      row.endpoint ? (
                        <span key="endpoint" className="flex min-w-0 items-center gap-2">
                          <MethodTag method={row.endpoint.method} className="w-auto" />
                          <Mono>{row.endpoint.endpoint}</Mono>
                        </span>
                      ) : (
                        <Dash key="endpoint" />
                      ),
                      { wide: true },
                    ],
                    [
                      "Scope",
                      data.scope ? <Mono key="scope">{data.scope}</Mono> : <Dash key="scope" />,
                      { wide: true },
                    ],
                  ]}
                />
              </InspectorSection>
            </>
          ),
          data: (
            <InspectorPane>
              <InspectorData data={parts.response} label="Data" onChange={onChangeData} />
              <p className="text-[11.5px] text-zinc-500">Edit a value to change it in the cache of the app.</p>
            </InspectorPane>
          ),
          settings: (
            <InspectorPane>
              <InspectorData data={parts.settings} label="Cache settings" onChange={onChangeData} />
            </InspectorPane>
          ),
        }}
      />

      <SimulateErrorDialog open={dialog === "error"} onOpenChange={closeDialog} onSimulate={simulateError} />

      <ConfirmDialog
        open={dialog === "invalidate"}
        onOpenChange={closeDialog}
        icon={RotateCcw}
        title="Invalidate cache entry"
        description="The entry is marked stale, so the app fetches it again instead of reading the cache."
        confirmLabel="Invalidate"
        onConfirm={invalidate}
      >
        <ConfirmSubject icon={Database} mono meta={formatBytes(row.size)}>
          {cacheKey}
        </ConfirmSubject>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "remove"}
        onOpenChange={closeDialog}
        icon={Trash2}
        destructive
        title="Remove cache entry"
        description="The entry is deleted from the app's cache. This can't be undone."
        confirmLabel="Remove"
        onConfirm={remove}
      >
        <ConfirmSubject icon={Database} mono meta={formatBytes(row.size)}>
          {cacheKey}
        </ConfirmSubject>
      </ConfirmDialog>
    </>
  );
};

/** Shown only while an entry is selected, floating over the list */
export const CacheInspector = ({ row, onClose }: { row: CacheRow; onClose: () => void }) => {
  return (
    <Inspector label="Cache entry" onClose={onClose}>
      {/* Keyed, so the dialogs and folded sections of one entry never carry over to the next */}
      <CacheDetails key={row.cacheKey} row={row} onClose={onClose} />
    </Inspector>
  );
};
