import type { LucideIcon } from "lucide-react";
import { ArrowDownLeft, ArrowUpRight, Copy, Filter, Hash, Plug, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import type { TopicRow } from "./sockets.utils";
import {
  directionLooks,
  eventLabels,
  formatClock,
  formatCount,
  formatDate,
  getErrorMessage,
  getMessageTitle,
  getSocketLabel,
  getTopicRows,
  socketStatusLooks,
} from "./sockets.utils";
import { isEmptyValue } from "@/components/json-viewer/json-viewer.utils";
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
import { Dash, StatusGlyph, StatusPill, toneStyle } from "@/components/module/status";
import { useClipboard } from "@/hooks/use-clipboard";
import { cn } from "@/lib/utils";
import type { InspectedSocket, SocketMessage, SocketMessageKind } from "@/store/applications/sockets.store";
import { formatBytes } from "@/utils/format";

const directionIcons: Record<SocketMessageKind, LucideIcon> = {
  received: ArrowDownLeft,
  sent: ArrowUpRight,
  failed: TriangleAlert,
  connection: Plug,
  error: TriangleAlert,
};

/** How the icon names the message: a failed send is an error too */
const directionLabels: Record<SocketMessageKind, string> = {
  received: "Received",
  sent: "Sent",
  failed: "Error",
  connection: "Connection",
  error: "Error",
};

/** Which way a message went: received, sent, a connection event or an error. */
export const DirectionIcon = ({ kind, decorative }: { kind: SocketMessageKind; decorative?: boolean }) => {
  const Icon = directionIcons[kind];
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : directionLabels[kind]}
      aria-hidden={decorative || undefined}
      title={directionLooks[kind].label}
      style={toneStyle(directionLooks[kind].tone)}
      className="grid size-[18px] flex-none place-items-center rounded-[5px] bg-[color-mix(in_srgb,var(--t)_13%,transparent)] text-(--t)"
    >
      <Icon className="size-3" strokeWidth={2.25} />
    </span>
  );
};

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

/** Data as JSON, a plain value shown as `{ value }` so it can still be read and copied */
const DataCard = ({ data, label }: { data: unknown; label: string }) => (
  <InspectorData data={typeof data === "object" && data !== null ? data : { value: data }} label={label} />
);

/** The connection a message or topic went over */
const ConnectionCard = ({ socket, onClick }: { socket: InspectedSocket; onClick?: () => void }) => {
  const look = socketStatusLooks[socket.status];
  const content = (
    <>
      <StatusGlyph status={look} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono text-xs text-zinc-100" title={socket.url}>
          {socket.url}
        </span>
        <span className="truncate text-[11.5px] text-zinc-500">
          {socket.adapterName} · ↓ {formatCount(socket.received)} · ↑ {formatCount(socket.sent)}
        </span>
      </span>
      <span className="ml-auto">
        <StatusPill status={look}>
          {socket.status === "reconnecting" && socket.reconnectAttempts
            ? `${look.label} · ${socket.reconnectAttempts}`
            : look.label}
        </StatusPill>
      </span>
    </>
  );
  const className =
    "flex w-full items-center gap-3 rounded-[10px] bg-white/[0.025] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]";
  return onClick ? (
    <button
      type="button"
      title="Show only this connection"
      onClick={onClick}
      className={cn(className, "transition-colors hover:bg-white/[0.045]")}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Message
 * -----------------------------------------------------------------------------------------------*/

const MessageInspector = ({
  message,
  socket,
  scoped,
  onClose,
  onScope,
  onOnlyTopic,
}: {
  message: SocketMessage;
  socket: InspectedSocket | undefined;
  /** The list already shows only this message's connection */
  scoped: boolean;
  onClose: () => void;
  onScope: (socketId: string) => void;
  onOnlyTopic: (topic: string) => void;
}) => {
  const { copy } = useClipboard({
    onSuccess: () => toast.success("Copied to clipboard"),
    onError: () => toast.error("Could not copy to clipboard"),
  });
  const look = directionLooks[message.kind];
  const errorMessage = getErrorMessage(message);
  const hasData = message.data !== undefined;
  const isError = message.kind === "error" || message.kind === "failed";
  const dataTitle = message.kind === "received" ? "Data" : "Payload";
  // Adapters send an empty extra with most messages, which says nothing, so it gets no tab
  const hasExtra = !isEmptyValue(message.extra);
  const hasError = !isEmptyValue(message.error);
  const tabs = useInspectorTab<"overview" | "data" | "extra" | "error">("sockets-message", [
    { id: "overview", label: "Overview" },
    { id: "data", label: dataTitle, hidden: !hasData },
    { id: "extra", label: "Extra", hidden: !hasExtra },
    { id: "error", label: "Error", hidden: !hasError },
  ]);

  const summary = (
    <>
      <div className="flex flex-col gap-3 px-5 py-5">
        {isError && (
          <Callout
            icon={TriangleAlert}
            tone="err"
            title={message.kind === "failed" ? "The message was not sent" : "The socket reported an error"}
          >
            {errorMessage ?? "It came without a message."}
          </Callout>
        )}
        {socket && <ConnectionCard socket={socket} onClick={scoped ? undefined : () => onScope(socket.id)} />}
      </div>

      <InspectorSection title="Details">
        <KeyValues
          items={[
            ["Direction", look.label],
            ["Event", eventLabels[message.event] ?? message.event],
            ["Adapter", socket?.adapterName ?? <Dash key="adapter" />],
            ["Size", message.size > 0 ? formatBytes(message.size) : <Dash key="size" />],
            ["Time", <Time key="time" timestamp={message.timestamp} />],
            ["Connection", <Mono key="connection">{getSocketLabel(socket, message.socketId)}</Mono>, { wide: true }],
          ]}
        />
      </InspectorSection>
    </>
  );

  return (
    <div data-testid="socket-message-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-center gap-2">
            <DirectionIcon kind={message.kind} decorative />
            <span
              className={cn(
                "truncate font-medium tracking-tight",
                message.topic ? "font-mono text-[16px]" : "text-[17px]",
              )}
            >
              {getMessageTitle(message)}
            </span>
          </h2>
        }
        status={look}
        meta={[
          <Mono key="time" className="text-zinc-400">
            {formatClock(message.timestamp)}
          </Mono>,
          message.size > 0 && formatBytes(message.size),
          message.attempts !== null && `Attempt ${message.attempts}`,
        ]}
        actions={
          <>
            <InspectorAction
              icon={Copy}
              label={`Copy ${dataTitle.toLowerCase()}`}
              disabled={!hasData}
              onClick={() => copy(JSON.stringify(message.data, null, 2))}
            />
            <InspectorAction
              icon={Filter}
              label="Only this topic"
              disabled={!message.topic}
              onClick={() => message.topic && onOnlyTopic(message.topic)}
            />
          </>
        }
        tabs={tabs}
        onClose={onClose}
      />

      <InspectorTabPanels
        tabs={tabs}
        panels={{
          overview: summary,
          data: (
            <InspectorPane>
              <DataCard data={message.data} label="Message data" />
            </InspectorPane>
          ),
          extra: (
            <InspectorPane>
              <DataCard data={message.extra} label="Message extra" />
            </InspectorPane>
          ),
          error: (
            <InspectorPane>
              <DataCard data={message.error} label="Message error" />
            </InspectorPane>
          ),
        }}
      />
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Topic
 * -----------------------------------------------------------------------------------------------*/

const TopicInspector = ({
  row,
  socket,
  lastMessage,
  onClose,
  onShowMessages,
}: {
  row: TopicRow;
  socket: InspectedSocket | undefined;
  lastMessage: SocketMessage | undefined;
  onClose: () => void;
  onShowMessages: (row: TopicRow) => void;
}) => {
  const tabs = useInspectorTab<"overview" | "last">("sockets-topic", [
    { id: "overview", label: "Overview" },
    { id: "last", label: "Last message" },
  ]);
  return (
    <div data-testid="socket-topic-details">
      <InspectorHeader
        title={
          <h2 className="flex min-w-0 items-center gap-2">
            <Hash className="size-3.5 flex-none text-zinc-500" />
            <span className="truncate font-mono text-[16px] font-medium tracking-tight">{row.topic}</span>
          </h2>
        }
        meta={[getSocketLabel(socket, row.socketId), `↓ ${formatCount(row.received)}`, `↑ ${formatCount(row.sent)}`]}
        actions={<InspectorAction icon={Filter} label="Show messages" onClick={() => onShowMessages(row)} />}
        tabs={tabs}
        onClose={onClose}
      />

      <InspectorTabPanels
        tabs={tabs}
        panels={{
          overview: (
            <>
              {socket && (
                <div className="px-5 py-5">
                  <ConnectionCard socket={socket} />
                </div>
              )}

              <InspectorSection title="Details">
                <KeyValues
                  items={[
                    ["Received", formatCount(row.received)],
                    ["Sent", formatCount(row.sent)],
                    ["Last message", <Time key="last" timestamp={row.lastAt} />],
                    [
                      "Connection",
                      <Mono key="connection">{getSocketLabel(socket, row.socketId)}</Mono>,
                      { wide: true },
                    ],
                  ]}
                />
              </InspectorSection>
            </>
          ),
          last: (
            <InspectorPane>
              {lastMessage && lastMessage.data !== undefined ? (
                <>
                  <div className="flex items-center gap-2 text-[11.5px] text-zinc-500">
                    <DirectionIcon kind={lastMessage.kind} />
                    {directionLooks[lastMessage.kind].label} at {formatClock(lastMessage.timestamp)}
                  </div>
                  <DataCard data={lastMessage.data} label="Last message" />
                </>
              ) : (
                <Note title="Not in the log">
                  The log holds no message with data on this topic. It may have been cleared.
                </Note>
              )}
            </InspectorPane>
          ),
        }}
      />
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Connection
 * -----------------------------------------------------------------------------------------------*/

const ConnectionInspector = ({
  socket,
  onClose,
  onShowTopic,
}: {
  socket: InspectedSocket;
  onClose: () => void;
  onShowTopic: (topic: string) => void;
}) => {
  const look = socketStatusLooks[socket.status];
  const topics = getTopicRows([socket]);
  const tabs = useInspectorTab<"overview" | "topics">("sockets-connection", [
    { id: "overview", label: "Overview" },
    { id: "topics", label: "Topics", count: topics.length },
  ]);
  return (
    <div data-testid="socket-connection-details">
      <InspectorHeader
        title={
          <h2 className="truncate font-mono text-[16px] font-medium tracking-tight" title={socket.url}>
            {getSocketLabel(socket)}
          </h2>
        }
        status={look}
        statusLabel={
          socket.status === "reconnecting" && socket.reconnectAttempts
            ? `${look.label} · attempt ${socket.reconnectAttempts}`
            : undefined
        }
        meta={[socket.adapterName, socket.connectedAt !== null && `Since ${formatClock(socket.connectedAt)}`]}
        tabs={tabs}
        onClose={onClose}
      />

      <InspectorTabPanels
        tabs={tabs}
        panels={{
          overview: (
            <>
              <div className="flex flex-col gap-3 px-5 py-5">
                {(socket.errors > 0 || socket.failed > 0) && (
                  <Callout icon={TriangleAlert} tone="err" title="This connection had problems">
                    {[
                      socket.errors > 0 && `${socket.errors} socket error${socket.errors === 1 ? "" : "s"}`,
                      socket.failed > 0 && `${socket.failed} message${socket.failed === 1 ? "" : "s"} not sent`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Callout>
                )}

                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: "Received", count: socket.received, bytes: socket.bytesReceived, tone: "ok" as const },
                    { label: "Sent", count: socket.sent, bytes: socket.bytesSent, tone: "info" as const },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-[10px] bg-white/[0.025] px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]"
                    >
                      <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-500">
                        <span style={toneStyle(item.tone)} className="size-1.5 rounded-full bg-(--t)" />
                        {item.label}
                      </div>
                      <div className="mt-1 text-[17px] font-semibold tabular-nums text-zinc-100">
                        {formatCount(item.count)}
                        <small className="ml-1.5 text-[11.5px] font-medium text-zinc-500">
                          {formatBytes(item.bytes)}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <InspectorSection title="Details">
                <KeyValues
                  items={[
                    ["Adapter", socket.adapterName],
                    ["Status", look.label],
                    [
                      "Connected at",
                      socket.connectedAt !== null ? (
                        <Time key="connected" timestamp={socket.connectedAt} />
                      ) : (
                        <Dash key="connected" />
                      ),
                    ],
                    [
                      "Last activity",
                      socket.lastActivity !== null ? (
                        <Time key="activity" timestamp={socket.lastActivity} />
                      ) : (
                        <Dash key="activity" />
                      ),
                    ],
                    ["Reconnect attempts", socket.reconnectAttempts],
                    ["Failed sends", socket.failed],
                    ["Errors", socket.errors],
                    ["URL", <Mono key="url">{socket.url}</Mono>, { wide: true }],
                  ]}
                />
              </InspectorSection>
            </>
          ),
          topics: (
            <InspectorPane>
              {topics.length > 0 ? (
                <div className="-mx-2 flex flex-col">
                  {topics.map((topic) => (
                    <button
                      key={topic.key}
                      type="button"
                      title="Show the messages of this topic"
                      onClick={() => onShowTopic(topic.topic)}
                      className="flex h-8 items-center gap-2 rounded-[7px] px-2 text-left text-[12.5px] transition-colors hover:bg-white/[0.035]"
                    >
                      <Hash className="size-3 flex-none text-zinc-600" />
                      <span className="truncate font-mono text-xs text-zinc-100">{topic.topic}</span>
                      <span className="ml-auto flex gap-3 text-[11.5px] tabular-nums text-zinc-500">
                        <span>↓ {formatCount(topic.received)}</span>
                        <span>↑ {formatCount(topic.sent)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <Note title="No topics yet">Topics appear once a message is received or sent on them.</Note>
              )}
            </InspectorPane>
          ),
        }}
      />
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Inspector
 * -----------------------------------------------------------------------------------------------*/

/** What the sockets inspector shows: the picked message or topic, else the scoped connection */
export type SocketsSelection =
  | { kind: "message"; message: SocketMessage }
  | { kind: "topic"; row: TopicRow; lastMessage: SocketMessage | undefined }
  | { kind: "connection"; socket: InspectedSocket }
  | null;

/** Rendered only while something is picked, as a card floating over the list */
export const SocketsInspector = ({
  selection,
  sockets,
  scoped,
  onClose,
  onScope,
  onOnlyTopic,
  onShowTopicMessages,
}: {
  selection: NonNullable<SocketsSelection>;
  sockets: Record<string, InspectedSocket>;
  scoped: boolean;
  onClose: (kind: "message" | "topic" | "connection") => void;
  onScope: (socketId: string) => void;
  onOnlyTopic: (topic: string) => void;
  onShowTopicMessages: (row: TopicRow) => void;
}) => {
  const close = () => onClose(selection.kind);
  return (
    <Inspector label="Socket details" onClose={close}>
      {selection.kind === "message" && (
        <MessageInspector
          message={selection.message}
          socket={sockets[selection.message.socketId]}
          scoped={scoped}
          onClose={close}
          onScope={onScope}
          onOnlyTopic={onOnlyTopic}
        />
      )}
      {selection.kind === "topic" && (
        <TopicInspector
          row={selection.row}
          socket={sockets[selection.row.socketId]}
          lastMessage={selection.lastMessage}
          onClose={close}
          onShowMessages={onShowTopicMessages}
        />
      )}
      {selection.kind === "connection" && (
        <ConnectionInspector socket={selection.socket} onClose={close} onShowTopic={onOnlyTopic} />
      )}
    </Inspector>
  );
};
