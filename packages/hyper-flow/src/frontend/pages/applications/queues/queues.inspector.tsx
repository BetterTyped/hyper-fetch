import type { RequestInstance } from "@hyper-fetch/core";
import { useQueue } from "@hyper-fetch/react";
import { LoaderCircle, Pause, Play, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { QueueLane, QueueSummary } from "./queues.lane";
import type { QueueRow } from "./queues.utils";
import { formatClock, formatMs, getRequestStates, getSuccessRate, queueRequestLook } from "./queues.utils";
import {
  Callout,
  Inspector,
  InspectorAction,
  InspectorHeader,
  InspectorSection,
  KeyValues,
} from "@/components/module/inspector";
import { Dash, MethodTag, StatusGlyph, Tag } from "@/components/module/status";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { useNetworkStore } from "@/store/applications/network.store";
import { useQueueStore } from "@/store/applications/queue.store";
import { getDisplayEndpoint } from "@/utils/endpoint.utils";
import { formatBytes } from "@/utils/format";
import { queueStatusLook } from "@/utils/queue.status.utils";

const Mono = ({ children }: { children: ReactNode }) => <span className="font-mono text-xs">{children}</span>;

const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="text-[12.5px] text-zinc-500">
    <b className="font-medium text-zinc-300">{title}</b> · {children}
  </p>
);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The requests waiting in the queue or being sent, in the order the dispatcher takes them */
const QueueRequests = ({ row }: { row: QueueRow }) => {
  const { client } = useDevtools();
  const requests = getRequestStates(row.queue);

  if (requests.length === 0) {
    return <Empty title="Nothing in the queue">New requests with this key show up here until they finish.</Empty>;
  }
  return (
    <div className="flex flex-col">
      {requests.map(({ item, state }) => (
        <div
          key={item.requestId}
          className="grid h-8 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-3 border-b border-white/[0.04] text-[12.5px] last:border-b-0"
        >
          <StatusGlyph status={queueRequestLook[state]} />
          <span className="flex min-w-0 items-center gap-2">
            <MethodTag method={item.request.method} className="w-auto" />
            <span className="truncate font-mono text-xs text-zinc-300">{getDisplayEndpoint(item.request, client)}</span>
            {item.retries > 0 && <Tag>retry {item.retries}</Tag>}
          </span>
          <span className="font-mono text-[11.5px] text-zinc-500" title="Added to the queue">
            {formatClock(item.timestamp)}
          </span>
        </div>
      ))}
    </div>
  );
};

/** Mounted only for the selected queue, because `useQueue` controls the queue of the request it gets */
const QueueDetails = ({ row, onClose }: { row: QueueRow; onClose: () => void }) => {
  const { client, application } = useDevtools();
  const { loadingKeys, addLoadingKey, removeLoadingKey } = useQueueStore(
    useShallow((state) => ({
      loadingKeys: state.applications[application.name].loadingKeys,
      addLoadingKey: state.addLoadingKey,
      removeLoadingKey: state.removeLoadingKey,
    })),
  );
  const requests = useNetworkStore((state) => state.applications[application.name].requests);

  const { queue, queryKey, method, stats } = row;

  const dummyRequest = useMemo(() => {
    return client.createRequest()({ endpoint: "", queryKey, method });
  }, [client, queryKey, method]);

  const { start, stop, dispatcher } = useQueue(dummyRequest as unknown as RequestInstance);
  // The user's application owns the queue, Hyper Flow's own dispatcher only learns about changes made after it mounted
  const { stopped } = queue;

  const toggleQueue = () => {
    if (stopped) {
      start();
      dispatcher.events.emitQueueStatusChanged({ ...queue, stopped: false }, true);
    } else {
      stop();
      dispatcher.events.emitQueueStatusChanged({ ...queue, stopped: true }, true);
    }
  };

  const clear = () => {
    dispatcher.clearQueue(queryKey);
    dispatcher.events.emitDrained(queue, true);
  };

  const isLoading = loadingKeys.has(queryKey);

  const toggleLoading = () => {
    // The loading event only needs the keys the user's hooks listen on, so a queue whose requests left the network
    // list still reaches them through its query key
    const sent = requests.find((el) => el.request.queryKey === queryKey);
    const eventData = {
      request: (sent?.request ?? { queryKey }) as unknown as RequestInstance,
      isRetry: false,
      isOffline: false,
      requestId: "",
    };

    if (isLoading) {
      client.requestManager.events.emitLoading({ ...eventData, loading: false }, true);
      removeLoadingKey({ application: application.name, queryKey });
    } else {
      client.requestManager.events.emitLoading({ ...eventData, loading: true }, true);
      addLoadingKey({ application: application.name, queryKey });
    }
  };

  const total = stats?.totalRequests ?? 0;
  const failed = stats?.totalRequestsFailed ?? 0;
  const dispatcherName = row.dispatcher === "fetch" ? "Fetch" : "Submit";

  return (
    <>
      <InspectorHeader
        title={
          <span className="truncate font-mono text-[16px] font-medium tracking-tight" title={queryKey}>
            {queryKey}
          </span>
        }
        status={queueStatusLook[row.status]}
        meta={[
          `${dispatcherName} queue`,
          `${queue.requests.length} in queue`,
          `${total} processed`,
          plural(row.observers, "observer"),
        ]}
        actions={
          <>
            <InspectorAction
              icon={stopped ? Play : Pause}
              label={stopped ? "Start queue" : "Stop queue"}
              onClick={toggleQueue}
            />
            <InspectorAction
              icon={LoaderCircle}
              label={isLoading ? "Restore loading" : "Set loading"}
              onClick={toggleLoading}
            />
            <InspectorAction
              icon={Trash2}
              label="Clear queue"
              danger
              disabled={queue.requests.length === 0}
              onClick={clear}
            />
          </>
        }
        onClose={onClose}
      />

      <div className="flex flex-col gap-3 px-5 py-5">
        {stopped && (
          <Callout icon={Pause} tone="orange" title="The queue is stopped">
            Requests with this key wait here until you start it.
          </Callout>
        )}
        {isLoading && (
          <Callout icon={LoaderCircle} tone="info" title="Loading is simulated">
            Components using this key show their loading state until you restore it.
          </Callout>
        )}
        <div className="rounded-[10px] bg-white/[0.025] p-3.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]">
          <div className="mb-3 flex items-center justify-between gap-3 text-[11.5px]">
            <span className="text-zinc-500">
              {row.dispatcher === "fetch"
                ? "Fetch dispatcher · GET and QUERY requests"
                : "Submit dispatcher · requests that change data"}
            </span>
            <QueueSummary queue={queue} />
          </div>
          {queue.requests.length > 0 ? (
            <QueueLane queue={queue} max={10} big />
          ) : (
            <span className="text-xs text-zinc-500">Nothing in the queue</span>
          )}
        </div>
      </div>

      <InspectorSection title="Details">
        <KeyValues
          items={[
            ["Dispatcher", dispatcherName],
            ["Status", row.status],
            ["Observers", row.observers],
            ["In queue", queue.requests.length],
            ["Processed", total],
            ["Succeeded", stats?.totalRequestsSuccess ?? 0],
            [
              "Failed",
              failed ? (
                <span key="failed" className="text-red-400">
                  {failed}
                </span>
              ) : (
                0
              ),
            ],
            ["Canceled", stats?.totalRequestsCanceled ?? 0],
            ["Queue key", <Mono key="key">{queryKey}</Mono>, { wide: true }],
          ]}
        />
      </InspectorSection>

      <InspectorSection title="Requests" count={queue.requests.length}>
        <QueueRequests row={row} />
      </InspectorSection>

      {stats && (
        <InspectorSection title="Performance">
          <KeyValues
            items={[
              ["Success rate", getSuccessRate(stats)],
              ["Average response", total ? formatMs(stats.avgResponseTime) : <Dash key="avg" />],
              ["Fastest", total ? formatMs(stats.lowestResponseTime) : <Dash key="fastest" />],
              ["Slowest", total ? formatMs(stats.highestResponseTime) : <Dash key="slowest" />],
              ["Latest", total ? formatMs(stats.latestResponseTime) : <Dash key="latest" />],
              ["Time in queue", total ? formatMs(stats.avgQueueTime) : <Dash key="queue" />],
              ["Processing", total ? formatMs(stats.avgProcessingTime) : <Dash key="processing" />],
            ]}
          />
        </InspectorSection>
      )}

      {stats && (
        <InspectorSection title="Transfer" defaultOpen={false}>
          <KeyValues
            items={[
              ["Payload sent", formatBytes(stats.totalTransferredPayload)],
              ["Response received", formatBytes(stats.totalTransferredResponse)],
              ["Average payload size", formatBytes(stats.avgPayloadSize)],
              ["Average response size", formatBytes(stats.avgResponseSize)],
              ["Cached", stats.totalCachedRequests],
              ["Not cached", stats.totalNonCachedRequests],
            ]}
          />
        </InspectorSection>
      )}
    </>
  );
};

/** Shown only while a queue is selected, floating over the list */
export const QueuesInspector = ({ row, onClose }: { row: QueueRow; onClose: () => void }) => {
  return (
    <Inspector label="Queue details" onClose={onClose}>
      {/* Keyed, so `useQueue` starts over for each queue */}
      <QueueDetails key={row.queryKey} row={row} onClose={onClose} />
    </Inspector>
  );
};
