import type { DevtoolsSocketStatus } from "@hyper-fetch/plugin-devtools";
import { format } from "date-fns";

import type { FilterOption } from "@/components/module/module";
import type { StatusLook } from "@/components/module/status";
import type {
  ApplicationSockets,
  InspectedSocket,
  SocketMessage,
  SocketMessageKind,
  SocketsFilter,
} from "@/store/applications/sockets.store";

export type SocketsView = "messages" | "topics";

/** One topic of one connection, with what went over it */
export type TopicRow = {
  key: string;
  socketId: string;
  topic: string;
  received: number;
  sent: number;
  lastAt: number;
};

export type TopicsFilter = "all" | "received" | "sent";

/** The application has no entry until its plugin reports the first socket */
export const emptySockets: ApplicationSockets = {
  sockets: {},
  messages: [],
  nextMessageId: 1,
  selectedSocketId: null,
  detailsMessageId: null,
  searchTerm: "",
  filter: "all",
};

export const eventLabels: Record<string, string> = {
  SOCKET_CONNECTING: "Connecting",
  SOCKET_CONNECTED: "Connected",
  SOCKET_DISCONNECTED: "Disconnected",
  SOCKET_RECONNECTING: "Reconnecting",
  SOCKET_RECONNECT_FAILED: "Reconnecting failed",
  SOCKET_ERROR: "Error",
  SOCKET_MESSAGE_RECEIVED: "Message received",
  SOCKET_MESSAGE_SENT: "Message sent",
  SOCKET_MESSAGE_FAILED: "Sending failed",
};

export const socketStatusLooks: Record<DevtoolsSocketStatus, StatusLook> = {
  connected: { tone: "ok", kind: "live", label: "Connected" },
  connecting: { tone: "info", kind: "spin", label: "Connecting" },
  reconnecting: { tone: "orange", kind: "spin", label: "Reconnecting" },
  disconnected: { tone: "muted", kind: "hollow", label: "Disconnected" },
  failed: { tone: "err", label: "Failed" },
};

/** What happened to a message, as the inspector states it */
export const directionLooks: Record<SocketMessageKind, StatusLook> = {
  received: { tone: "ok", label: "Received" },
  sent: { tone: "info", label: "Sent" },
  failed: { tone: "err", label: "Not sent" },
  connection: { tone: "muted", label: "Connection" },
  error: { tone: "err", label: "Error" },
};

export const messageFilters: FilterOption<SocketsFilter>[] = [
  { value: "all", label: "All" },
  { value: "received", label: "Received", tone: "ok" },
  { value: "sent", label: "Sent", tone: "info" },
  { value: "connection", label: "Connection", tone: "muted" },
  { value: "errors", label: "Errors", tone: "err" },
];

export const topicFilters: FilterOption<TopicsFilter>[] = [
  { value: "all", label: "All" },
  { value: "received", label: "Received", tone: "ok" },
  { value: "sent", label: "Sent", tone: "info" },
];

const messageMatchers: Record<SocketsFilter, (message: SocketMessage) => boolean> = {
  all: () => true,
  received: (message) => message.kind === "received",
  sent: (message) => message.kind === "sent" || message.kind === "failed",
  connection: (message) => message.kind === "connection" || message.kind === "error",
  errors: (message) => message.kind === "error" || message.kind === "failed",
};

export const matchesFilter = (message: SocketMessage, filter: SocketsFilter) => messageMatchers[filter](message);

export const matchesTopicFilter = (row: TopicRow, filter: TopicsFilter) => {
  if (filter === "received") {
    return row.received > 0;
  }
  if (filter === "sent") {
    return row.sent > 0;
  }
  return true;
};

/** The error message of an error or failed send, if it has one */
export const getErrorMessage = (message: SocketMessage) => {
  const error = message.error as { message?: unknown } | null | undefined;
  return typeof error?.message === "string" && error.message ? error.message : null;
};

/** What a row of the log shows for a message: its data, what happened to the connection, or the error */
export const getPreview = (message: SocketMessage) => {
  if (message.kind === "connection") {
    return message.attempts
      ? `${eventLabels[message.event]} (attempt ${message.attempts})`
      : (eventLabels[message.event] ?? message.event);
  }
  if (message.kind === "error" || message.kind === "failed") {
    // Errors without a message, like `new Error()` or a WebSocket error event without a type, still need a label
    return getErrorMessage(message) ?? eventLabels[message.event] ?? message.event;
  }
  // The data arrived as JSON, so it always serializes; a message without data has nothing to preview
  const text = typeof message.data === "string" ? message.data : (JSON.stringify(message.data) ?? "");
  return text.length > 120 ? `${text.slice(0, 120)}…` : text;
};

/** The title of a message: its topic, or what happened when it has none */
export const getMessageTitle = (message: SocketMessage) => {
  if (message.topic) {
    return message.topic;
  }
  if (message.kind === "connection") {
    return getPreview(message);
  }
  return getErrorMessage(message) ?? eventLabels[message.event] ?? message.event;
};

/** A socket url without its protocol, short enough for the navigator */
export const getSocketLabel = (socket: Pick<InspectedSocket, "url"> | undefined, fallback = "") => {
  if (!socket) {
    return fallback;
  }
  return socket.url.replace(/^[a-z]+:\/\//i, "") || socket.url;
};

export const formatClock = (timestamp: number) => format(new Date(timestamp), "HH:mm:ss.SSS");

export const formatDate = (timestamp: number) => format(new Date(timestamp), "yyyy-MM-dd HH:mm:ss.SSS");

export const pluralize = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export const formatCount = (count: number) => count.toLocaleString("en-US");

/** Every topic the given connections received or sent on, the most recent first */
export const getTopicRows = (sockets: InspectedSocket[]): TopicRow[] => {
  return sockets
    .flatMap((socket) =>
      Object.entries(socket.topics).map(([topic, stats]) => ({
        key: `${socket.id}\u0000${topic}`,
        socketId: socket.id,
        topic,
        received: stats.received,
        sent: stats.sent,
        lastAt: stats.lastAt,
      })),
    )
    .toSorted((a, b) => b.lastAt - a.lastAt || a.topic.localeCompare(b.topic));
};

/** Topics of the log with how many messages each has, most messages first */
export const countTopics = (messages: SocketMessage[]) => {
  const counts = new Map<string, number>();
  messages.forEach((message) => {
    if (message.topic) {
      counts.set(message.topic, (counts.get(message.topic) ?? 0) + 1);
    }
  });
  return [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
