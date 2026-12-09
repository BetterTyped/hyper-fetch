import { Hash, Info, Layers, ListX, Radio } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { SocketsModuleStats } from "../stats/stats.modules";
import type { SocketsSelection } from "./sockets.inspector";
import { DirectionIcon, SocketsInspector } from "./sockets.inspector";
import type { SocketsView, TopicRow, TopicsFilter } from "./sockets.utils";
import {
  countTopics,
  emptySockets,
  formatClock,
  formatCount,
  getPreview,
  getSocketLabel,
  getTopicRows,
  matchesFilter,
  matchesTopicFilter,
  messageFilters,
  pluralize,
  socketStatusLooks,
  topicFilters,
} from "./sockets.utils";
import type { DataListColumn } from "@/components/module/data-list";
import { DataList } from "@/components/module/data-list";
import {
  FilterSegments,
  IconAction,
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
import { Dash, StatusGlyph } from "@/components/module/status";
import { DocsButton } from "@/components/ui/docs-button";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { cn } from "@/lib/utils";
import type { InspectedSocket, SocketMessage } from "@/store/applications/sockets.store";
import { useSocketsStore } from "@/store/applications/sockets.store";
import { useModuleView } from "@/store/general/module-views.store";
import { formatBytes } from "@/utils/format";

/** The second line of a connection in the navigator: its adapter, then its problems or its traffic */
const SocketSummary = ({ socket }: { socket: InspectedSocket }) => {
  const problems = [
    socket.status === "reconnecting" &&
      !!socket.reconnectAttempts && {
        key: "attempt",
        text: `attempt ${socket.reconnectAttempts}`,
        tone: "text-orange-400",
      },
    !!socket.errors && { key: "errors", text: pluralize(socket.errors, "error"), tone: "text-red-400" },
    !!socket.failed && { key: "failed", text: pluralize(socket.failed, "failed send"), tone: "text-red-400" },
  ].filter((part) => !!part);
  const parts = [
    { key: "adapter", text: socket.adapterName, tone: "" },
    ...(problems.length > 0
      ? problems
      : [
          {
            key: "traffic",
            text: `↓ ${formatCount(socket.received)} ↑ ${formatCount(socket.sent)}`,
            tone: "tabular-nums",
          },
        ]),
  ];
  return (
    <>
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && " · "}
          <span className={part.tone}>{part.text}</span>
        </span>
      ))}
    </>
  );
};

/** Every socket the application inspects, and what went over them */
export const ApplicationSockets = () => {
  const { application } = useDevtools();
  const name = application.name;
  const { sockets, messages, selectedSocketId, detailsMessageId, searchTerm, filter } = useSocketsStore(
    useShallow((state) => {
      const app = state.applications[name] ?? emptySockets;
      return {
        sockets: app.sockets,
        messages: app.messages,
        selectedSocketId: app.selectedSocketId,
        detailsMessageId: app.detailsMessageId,
        searchTerm: app.searchTerm,
        filter: app.filter,
      };
    }),
  );
  const { selectSocket, openDetails, closeDetails, setSearchTerm, setFilter, clearMessages } = useSocketsStore(
    useShallow((state) => ({
      selectSocket: state.selectSocket,
      openDetails: state.openDetails,
      closeDetails: state.closeDetails,
      setSearchTerm: state.setSearchTerm,
      setFilter: state.setFilter,
      clearMessages: state.clearMessages,
    })),
  );
  const [view, setView] = useState<SocketsView>("messages");
  const [moduleView, setModuleView] = useModuleView("sockets");
  /** Narrows the log to one topic */
  const [topic, setTopic] = useState<string | null>(null);
  const [topicKey, setTopicKey] = useState<string | null>(null);
  /** Shows the scoped connection in the inspector, when no message or topic is picked */
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [topicSearch, setTopicSearch] = useState("");
  const [topicFilter, setTopicFilter] = useState<TopicsFilter>("all");

  const socketList = useMemo(() => Object.values(sockets), [sockets]);
  const selectedSocket = selectedSocketId ? sockets[selectedSocketId] : undefined;
  const showConnection = socketList.length > 1 && !selectedSocketId;

  /* Messages */

  const inScope = useMemo(
    () => messages.filter((message) => !selectedSocketId || message.socketId === selectedSocketId),
    [messages, selectedSocketId],
  );
  const topics = useMemo(() => countTopics(inScope), [inScope]);
  const ofTopic = useMemo(
    () => (topic ? inScope.filter((message) => message.topic === topic) : inScope),
    [inScope, topic],
  );
  const visible = useMemo(() => {
    const filtered = ofTopic.filter((message) => matchesFilter(message, filter));
    if (!searchTerm) {
      return filtered;
    }
    return matchSorter(filtered, searchTerm, {
      keys: ["topic", (message) => getPreview(message)],
      // Keep the log in time order, a search narrows it rather than ranking it
      baseSort: (a, b) => b.item.id - a.item.id,
      threshold: matchSorter.rankings.CONTAINS,
    }).toSorted((a, b) => b.id - a.id);
  }, [ofTopic, filter, searchTerm]);

  /* Topics */

  const topicRows = useMemo(
    () => getTopicRows(selectedSocket ? [selectedSocket] : socketList),
    [selectedSocket, socketList],
  );
  const visibleTopics = useMemo(() => {
    const filtered = topicRows.filter((row) => matchesTopicFilter(row, topicFilter));
    if (!topicSearch) {
      return filtered;
    }
    return matchSorter(filtered, topicSearch, {
      keys: ["topic", (row) => getSocketLabel(sockets[row.socketId])],
      baseSort: (a, b) => b.item.lastAt - a.item.lastAt,
      threshold: matchSorter.rankings.CONTAINS,
    });
  }, [topicRows, topicFilter, topicSearch, sockets]);

  const stats = useMemo(
    () => ({
      connected: socketList.filter((socket) => socket.status === "connected").length,
      received: socketList.reduce((sum, socket) => sum + socket.received, 0),
      sent: socketList.reduce((sum, socket) => sum + socket.sent, 0),
      errors: socketList.reduce((sum, socket) => sum + socket.errors + socket.failed, 0),
    }),
    [socketList],
  );

  const messageColumns = useMemo<DataListColumn<SocketMessage>[]>(
    () => [
      {
        id: "direction",
        header: "",
        width: "18px",
        cell: (message) => <DirectionIcon kind={message.kind} />,
      },
      {
        id: "time",
        header: "Time",
        width: "84px",
        cell: (message) => (
          <span className="font-mono text-[11.5px] text-zinc-500">{formatClock(message.timestamp)}</span>
        ),
      },
      {
        id: "topic",
        header: "Topic",
        width: "minmax(110px,160px)",
        cell: (message) =>
          message.topic ? (
            <span className="truncate font-mono text-xs" title={message.topic}>
              {message.topic}
            </span>
          ) : (
            <span className="text-zinc-500">{message.kind === "connection" ? "connection" : "error"}</span>
          ),
      },
      {
        id: "content",
        header: "Content",
        width: "minmax(200px,1fr)",
        cell: (message) => {
          const isData = message.kind === "received" || message.kind === "sent";
          return (
            <span
              className={cn(
                "truncate",
                isData ? "font-mono text-[11.5px] text-zinc-300" : "text-zinc-400",
                (message.kind === "error" || message.kind === "failed") && "text-red-400",
              )}
            >
              {getPreview(message)}
            </span>
          );
        },
      },
      ...(showConnection
        ? [
            {
              id: "connection",
              header: "Connection",
              width: "minmax(90px,150px)",
              cell: (message: SocketMessage) => (
                <span className="truncate text-zinc-500">
                  {getSocketLabel(sockets[message.socketId], message.socketId)}
                </span>
              ),
            },
          ]
        : []),
      {
        id: "size",
        header: "Size",
        width: "64px",
        align: "right",
        cell: (message) =>
          message.size > 0 ? <span className="tabular-nums text-zinc-400">{formatBytes(message.size)}</span> : <Dash />,
      },
    ],
    [showConnection, sockets],
  );

  const topicColumns = useMemo<DataListColumn<TopicRow>[]>(
    () => [
      {
        id: "icon",
        header: "",
        width: "14px",
        cell: () => <Hash className="size-3.5 text-zinc-600" />,
      },
      {
        id: "topic",
        header: "Topic",
        width: "minmax(180px,1fr)",
        cell: (row) => <span className="truncate font-mono text-xs">{row.topic}</span>,
      },
      ...(showConnection
        ? [
            {
              id: "connection",
              header: "Connection",
              width: "minmax(90px,150px)",
              cell: (row: TopicRow) => (
                <span className="truncate text-zinc-500">{getSocketLabel(sockets[row.socketId], row.socketId)}</span>
              ),
            },
          ]
        : []),
      {
        id: "received",
        header: "Received",
        width: "72px",
        align: "right",
        cell: (row) => (row.received ? <span className="tabular-nums">{formatCount(row.received)}</span> : <Dash />),
      },
      {
        id: "sent",
        header: "Sent",
        width: "56px",
        align: "right",
        cell: (row) => (row.sent ? <span className="tabular-nums">{formatCount(row.sent)}</span> : <Dash />),
      },
      {
        id: "last",
        header: "Last message",
        width: "96px",
        align: "right",
        cell: (row) => <span className="font-mono text-[11.5px] text-zinc-500">{formatClock(row.lastAt)}</span>,
      },
    ],
    [showConnection, sockets],
  );

  const details = useMemo(
    () => (detailsMessageId ? messages.find((message) => message.id === detailsMessageId) : undefined),
    [messages, detailsMessageId],
  );
  const selectedTopic = topicKey ? topicRows.find((row) => row.key === topicKey) : undefined;

  const selection = useMemo<SocketsSelection>(() => {
    if (view === "messages" && details) {
      return { kind: "message", message: details };
    }
    if (view === "topics" && selectedTopic) {
      return {
        kind: "topic",
        row: selectedTopic,
        lastMessage: messages.find(
          (message) =>
            message.socketId === selectedTopic.socketId &&
            message.topic === selectedTopic.topic &&
            message.data !== undefined,
        ),
      };
    }
    return connectionOpen && selectedSocket ? { kind: "connection", socket: selectedSocket } : null;
  }, [view, details, selectedTopic, selectedSocket, connectionOpen, messages]);

  const scopeTo = (socketId: string | null) => {
    setModuleView("browse");
    selectSocket(name, socketId);
    setTopic(null);
    setTopicKey(null);
    setConnectionOpen(false);
  };

  const openConnection = (socketId: string) => {
    selectSocket(name, socketId);
    setTopicKey(null);
    setConnectionOpen(true);
  };

  const connectionAction = selectedSocket && (
    <IconAction
      label="Connection details"
      icon={Info}
      active={selection?.kind === "connection"}
      onClick={() => (selection?.kind === "connection" ? setConnectionOpen(false) : openConnection(selectedSocket.id))}
    />
  );

  const showTopic = (value: string | null) => {
    setModuleView("browse");
    setTopic(value);
    setView("messages");
    closeDetails(name);
  };

  const header = (
    <ModuleHeader
      icon={Radio}
      title="Sockets"
      aside={
        socketList.length > 0 && (
          <Kpis
            items={[
              {
                label: "Connections",
                value: stats.connected,
                unit: `/ ${socketList.length}`,
                tone: stats.connected ? "ok" : undefined,
              },
              { label: "Received", value: formatCount(stats.received) },
              { label: "Sent", value: formatCount(stats.sent) },
              { label: "Errors", value: stats.errors, tone: stats.errors ? "err" : undefined },
            ]}
          />
        )
      }
    >
      {socketList.length > 0 && moduleView === "browse" && (
        <ModuleViews
          value={view}
          onChange={setView}
          views={[
            { value: "messages", label: "Messages", count: inScope.length },
            { value: "topics", label: "Topics", count: topicRows.length },
          ]}
        />
      )}
    </ModuleHeader>
  );

  if (socketList.length === 0) {
    return (
      <ModulePage testId="sockets-page">
        {header}
        <ListEmpty
          icon={Radio}
          title="No sockets inspected"
          description="Pass your sockets to the devtools plugin: DevtoolsPlugin({ appName, sockets: [socket] })"
        >
          <DocsButton />
        </ListEmpty>
      </ModulePage>
    );
  }

  return (
    <ModulePage testId="sockets-page">
      {header}
      <ModuleBody
        navigator={
          <Navigator label="Browse sockets">
            <NavigatorSection title="Connections" count={socketList.length}>
              <NavigatorItem
                active={moduleView === "browse" && !selectedSocketId}
                onClick={() => scopeTo(null)}
                icon={<Radio className="size-3.5" />}
                label="All connections"
                count={messages.length}
              />
              <NavigatorStats active={moduleView === "stats"} onClick={() => setModuleView("stats")} />
              {socketList.map((socket) => (
                <NavigatorItem
                  key={socket.id}
                  testId={`socket-card-${socket.id}`}
                  active={moduleView === "browse" && selectedSocketId === socket.id}
                  onClick={() => scopeTo(selectedSocketId === socket.id ? null : socket.id)}
                  icon={<StatusGlyph status={socketStatusLooks[socket.status]} />}
                  label={getSocketLabel(socket)}
                  mono
                  description={<SocketSummary socket={socket} />}
                />
              ))}
            </NavigatorSection>
            {moduleView === "browse" && view === "messages" && topics.length > 0 && (
              <NavigatorSection title="Topics" count={topics.length}>
                <NavigatorItem
                  active={!topic}
                  onClick={() => setTopic(null)}
                  icon={<Layers className="size-3.5" />}
                  label="All messages"
                  count={inScope.length}
                />
                {topics.map(([value, count]) => (
                  <NavigatorItem
                    key={value}
                    active={topic === value}
                    onClick={() => setTopic(topic === value ? null : value)}
                    icon={<Hash className="size-3" />}
                    label={value}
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
            <SocketsInspector
              selection={selection}
              sockets={sockets}
              scoped={!!selectedSocketId}
              onClose={(kind) => {
                if (kind === "message") {
                  closeDetails(name);
                } else if (kind === "topic") {
                  setTopicKey(null);
                } else {
                  setConnectionOpen(false);
                }
              }}
              onScope={openConnection}
              onOnlyTopic={showTopic}
              onShowTopicMessages={(row) => {
                selectSocket(name, socketList.length > 1 ? row.socketId : selectedSocketId);
                showTopic(row.topic);
              }}
            />
          )
        }
      >
        {moduleView === "stats" && <SocketsModuleStats name={name} />}
        {moduleView === "browse" && view === "messages" && (
          <>
            <ListToolbar
              actions={
                <>
                  {connectionAction}
                  <IconAction label="Clear messages" icon={ListX} onClick={() => clearMessages(name)} />
                </>
              }
            >
              <ListSearch
                label="Search messages"
                placeholder="Search by topic or content"
                value={searchTerm}
                onChange={(value) => setSearchTerm(name, value)}
              />
              <FilterSegments
                label="Filter messages"
                value={filter}
                onChange={(value) => setFilter(name, value)}
                options={messageFilters.map((option) => ({
                  ...option,
                  count: ofTopic.filter((message) => matchesFilter(message, option.value)).length,
                }))}
              />
            </ListToolbar>
            {visible.length > 0 ? (
              <DataList
                label="Messages"
                testId="socket-messages"
                rows={visible}
                columns={messageColumns}
                getKey={(message) => String(message.id)}
                selectedKey={detailsMessageId === null ? null : String(detailsMessageId)}
                onSelect={(key) => {
                  setConnectionOpen(false);
                  return key ? openDetails(name, Number(key)) : closeDetails(name);
                }}
              />
            ) : (
              <ListEmpty
                icon={Radio}
                title={messages.length > 0 ? "No matching messages" : "No messages yet"}
                description={
                  messages.length > 0
                    ? "No message matches the search, the filter or the selected socket."
                    : "Messages your sockets receive and send are listed here."
                }
              />
            )}
          </>
        )}
        {moduleView === "browse" && view === "topics" && (
          <>
            <ListToolbar actions={connectionAction}>
              <ListSearch
                label="Search topics"
                placeholder="Search by topic or connection"
                value={topicSearch}
                onChange={setTopicSearch}
              />
              <FilterSegments
                label="Filter topics"
                value={topicFilter}
                onChange={setTopicFilter}
                options={topicFilters.map((option) => ({
                  ...option,
                  count: topicRows.filter((row) => matchesTopicFilter(row, option.value)).length,
                }))}
              />
            </ListToolbar>
            {visibleTopics.length > 0 ? (
              <DataList
                label="Topics"
                testId="socket-topics"
                rows={visibleTopics}
                columns={topicColumns}
                getKey={(row) => row.key}
                selectedKey={topicKey}
                onSelect={(key) => {
                  setConnectionOpen(false);
                  setTopicKey(key);
                }}
              />
            ) : (
              <ListEmpty
                icon={Hash}
                title={topicRows.length > 0 ? "No matching topics" : "No topics yet"}
                description={
                  topicRows.length > 0
                    ? "No topic matches the search or the filter."
                    : "Topics appear once a message is received or sent on them."
                }
              />
            )}
          </>
        )}
      </ModuleBody>
    </ModulePage>
  );
};
