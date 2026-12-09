import { AlertTriangle, Copy, Loader, Pause, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { toast } from "sonner";

import { formatMs, getDuration, getStartedAt, getStatusCode } from "./network.utils";
import type { InspectorTab } from "@/components/module/inspector";
import {
  Callout,
  Inspector,
  InspectorAction,
  InspectorData,
  InspectorHeader,
  InspectorNote,
  InspectorPane,
  InspectorSection,
  InspectorTabPanels,
  KeyValues,
  useInspectorTab,
} from "@/components/module/inspector";
import { Dash, MethodTag } from "@/components/module/status";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import type { DevtoolsRequestEvent } from "@/context/applications/types";
import { useClipboard } from "@/hooks/use-clipboard";
import { getDisplayEndpoint } from "@/utils/endpoint.utils";
import { getStatus, requestStatusLook, Status } from "@/utils/request.status.utils";
import { formatClock, formatDate } from "@/utils/time";

const Mono = ({ children }: { children: ReactNode }) => <span className="font-mono text-xs">{children}</span>;

/** The time of day, which is what tells requests apart; the full date shows on hover */
const Time = ({ timestamp }: { timestamp: number }) => (
  <span className="font-mono text-xs" title={formatDate(timestamp)}>
    {formatClock(timestamp)}
  </span>
);

/** Where the time of a request went: waiting in its queue, getting ready, and waiting for the server. */
const Timing = ({ item }: { item: DevtoolsRequestEvent }) => {
  const { details } = item;
  if (!details?.responseTimestamp) {
    return null;
  }
  const phases = [
    { label: "Queued", color: "#74747c", ms: Math.max(0, details.triggerTimestamp - details.addedTimestamp) },
    { label: "Preparing", color: "#a78bfa", ms: Math.max(0, details.requestTimestamp - details.triggerTimestamp) },
    {
      label: "Server",
      color: item.isSuccess ? "#4ade80" : "#f87171",
      ms: Math.max(0, details.responseTimestamp - details.requestTimestamp),
    },
  ];
  const total = phases.reduce((sum, phase) => sum + phase.ms, 0);
  return (
    <div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded">
        {phases.map((phase) => (
          <i
            key={phase.label}
            className="block h-full min-w-[3px] rounded-sm"
            style={{ background: phase.color, flex: total ? Math.max(phase.ms, total * 0.01) : 1 }}
          />
        ))}
      </div>
      <dl className="mt-2.5 grid grid-cols-4 gap-2">
        {phases.map((phase) => (
          <div key={phase.label} className="flex flex-col gap-0.5 text-[11.5px] text-zinc-500">
            <dt className="flex items-center">
              <i className="mr-1.5 inline-block size-[7px] rounded-sm" style={{ background: phase.color }} />
              {phase.label}
            </dt>
            <dd className="text-[12.5px] font-medium tabular-nums text-zinc-100">{formatMs(phase.ms)}</dd>
          </div>
        ))}
        <div className="flex flex-col gap-0.5 text-[11.5px] text-zinc-500">
          <dt>Total</dt>
          <dd className="text-[12.5px] font-medium tabular-nums text-zinc-100">{formatMs(total)}</dd>
        </div>
      </dl>
    </div>
  );
};

type NetworkTab = "overview" | "response" | "request" | "timing" | "config";

/** Entries of an object, `1` for any other value that was sent and `0` for none */
const countKeys = (value: unknown) => {
  if (typeof value === "object" && value !== null) {
    return Object.keys(value).length;
  }
  return value === undefined ? 0 : 1;
};

/** One part of what the request sent, folded under its name, with a note when it sent none */
const RequestPart = ({ title, data, empty }: { title: string; data: unknown; empty: string }) => {
  const count = countKeys(data);
  return (
    <InspectorSection title={title} count={count || undefined}>
      {count > 0 ? <InspectorData data={data} label={title} /> : <InspectorNote title="None">{empty}</InspectorNote>}
    </InspectorSection>
  );
};

export const NetworkInspector = ({
  item,
  onClose,
  onRemove,
}: {
  item: DevtoolsRequestEvent;
  onClose: () => void;
  onRemove: (requestId: string) => void;
}) => {
  const { client } = useDevtools();
  const { copy } = useClipboard({
    onSuccess: () => toast.success("Copied to clipboard"),
    onError: () => toast.error("Could not copy to clipboard"),
  });

  const config = useMemo(() => {
    const { payload: _payload, params: _params, queryParams: _query, headers: _headers, ...rest } = item.request;
    return rest;
  }, [item]);

  const status = getStatus(item);
  const code = getStatusCode(item);
  const duration = getDuration(item);
  const endpoint = getDisplayEndpoint(item.request, client);
  const { payload, params, queryParams, headers } = item.request;
  const { details } = item;
  const sentParts = [payload, params, queryParams, headers].filter((part) => countKeys(part) > 0).length;

  const tabs = useInspectorTab<NetworkTab>("network", [
    { id: "overview", label: "Overview" },
    { id: "response", label: "Response" },
    {
      id: "request",
      label: "Request",
      count: sentParts,
    },
    { id: "timing", label: "Timing" },
    { id: "config", label: "Config" },
  ] satisfies InspectorTab<NetworkTab>[]);

  const overview = (
    <>
      <div className="flex flex-col gap-3 px-5 py-5 empty:hidden">
        {status === Status.FAILED && (
          <Callout
            icon={AlertTriangle}
            tone="err"
            title={code ? `The request failed with ${code}` : "The request failed"}
          >
            {details?.isOffline ? "The app was offline." : "Open Response to see what the server sent."}
          </Callout>
        )}
        {status === Status.IN_PROGRESS && (
          <Callout icon={Loader} tone="info" title="Waiting for the response">
            The request is sent or waiting in its queue.
          </Callout>
        )}
        {status === Status.PAUSED && (
          <Callout icon={Pause} tone="warn" title="Paused">
            Its queue is stopped. Start the queue to send it.
          </Callout>
        )}
        <Timing item={item} />
      </div>

      <InspectorSection title="Details">
        <KeyValues
          items={[
            ["Method", item.request.method],
            ["Status code", code ?? <Dash key="code" />],
            ["Started", <Time key="started" timestamp={getStartedAt(item)} />],
            [
              "Response at",
              details?.responseTimestamp ? (
                <Time key="response" timestamp={details.responseTimestamp} />
              ) : (
                <Dash key="response" />
              ),
            ],
            ["Retries", details?.retries ?? 0],
            ["Duration", duration !== null ? formatMs(duration) : <Dash key="duration" />],
            ["Endpoint", <Mono key="endpoint">{String(item.request.endpoint)}</Mono>, { wide: true }],
            [
              "Cache key",
              item.request.cache ? <Mono key="cache">{item.request.cacheKey}</Mono> : "Not cached",
              { wide: true },
            ],
            ["Query key", <Mono key="query">{item.request.queryKey}</Mono>, { wide: true }],
            ["Abort key", <Mono key="abort">{item.request.abortKey}</Mono>, { wide: true }],
          ]}
        />
      </InspectorSection>
    </>
  );

  return (
    <Inspector label="Request details" onClose={onClose}>
      <InspectorHeader
        title={
          <>
            <MethodTag method={item.request.method} className="w-auto text-sm" />
            <span className="truncate text-[17px] font-medium tracking-tight" title={endpoint}>
              {endpoint}
            </span>
          </>
        }
        status={requestStatusLook[status]}
        statusLabel={code && item.isFinished ? `${status} · ${code}` : status}
        meta={[
          duration !== null && formatMs(duration),
          !!details?.retries && `Retried ${details.retries}×`,
          item.request.isMockerEnabled && !!item.request.hasMock && "Mocked",
          item.request.cache && "Cached",
        ]}
        actions={
          <>
            <InspectorAction
              icon={Copy}
              label="Copy response"
              disabled={!item.response}
              onClick={() => copy(JSON.stringify(item.response, null, 2))}
            />
            <InspectorAction icon={Trash2} label="Remove" danger onClick={() => onRemove(item.requestId)} />
          </>
        }
        tabs={tabs}
        onClose={onClose}
      />

      <InspectorTabPanels
        tabs={tabs}
        panels={{
          overview,
          response: (
            <InspectorPane>
              <InspectorData
                data={item.response}
                label="Response"
                empty={
                  <InspectorNote title="No response">
                    The request did not receive a response from the server yet.
                  </InspectorNote>
                }
              />
            </InspectorPane>
          ),
          request: (
            <>
              <RequestPart title="Payload" data={payload} empty="The request sent no payload." />
              <RequestPart title="Params" data={params} empty="The endpoint has no params." />
              <RequestPart title="Query params" data={queryParams} empty="The request sent no query params." />
              <RequestPart title="Headers" data={headers} empty="The request set no headers of its own." />
            </>
          ),
          timing: (
            <>
              <InspectorPane>
                {details?.responseTimestamp ? (
                  <Timing item={item} />
                ) : (
                  <InspectorNote title="Not finished">The phases show once the response arrives.</InspectorNote>
                )}
              </InspectorPane>
              <InspectorSection title="Timestamps">
                <KeyValues
                  items={[
                    ["Added", <Time key="added" timestamp={details?.addedTimestamp ?? item.timestamp} />],
                    [
                      "Triggered",
                      details?.triggerTimestamp ? (
                        <Time key="trigger" timestamp={details.triggerTimestamp} />
                      ) : (
                        <Dash key="trigger" />
                      ),
                    ],
                    [
                      "Sent",
                      details?.requestTimestamp ? (
                        <Time key="sent" timestamp={details.requestTimestamp} />
                      ) : (
                        <Dash key="sent" />
                      ),
                    ],
                    [
                      "Response at",
                      details?.responseTimestamp ? (
                        <Time key="response" timestamp={details.responseTimestamp} />
                      ) : (
                        <Dash key="response" />
                      ),
                    ],
                    ["Retries", details?.retries ?? 0],
                    ["Offline", details?.isOffline ? "Yes" : "No"],
                  ]}
                />
              </InspectorSection>
              <InspectorSection title="Processing details" defaultOpen={false}>
                <InspectorData
                  data={details}
                  label="Processing details"
                  empty={
                    <InspectorNote title="No processing details">
                      The request did not receive a response from the server yet.
                    </InspectorNote>
                  }
                />
              </InspectorSection>
            </>
          ),
          config: (
            <InspectorPane>
              <InspectorData data={config} label="Request config" />
            </InspectorPane>
          ),
        }}
      />
    </Inspector>
  );
};
