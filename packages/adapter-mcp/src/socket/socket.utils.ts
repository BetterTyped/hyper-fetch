import { McpErrorCodes, mcpMetaKeys, mcpProtocolVersion } from "../adapter/adapter.constants";
import type { McpAdapterOptionsType } from "../adapter/adapter.types";
import { getMcpMeta, isRecord } from "../adapter/adapter.utils";
import { McpTopics, mcpListenMethod, mcpListTopicFilters, mcpTopicMethods } from "./socket.constants";
import type { McpListenFilterType, McpTopicType } from "./socket.types";

/** One subscription of the server - a topic, and for `resources/updated` one URI */
export type McpSubscriptionTargetType =
  | { topic: Exclude<McpTopicType, typeof McpTopics.resourceUpdated>; uri?: undefined }
  | { topic: typeof McpTopics.resourceUpdated; uri: string };

const topics = new Set<string>(Object.values(McpTopics));

/**
 * Reads the subscription a listener asks for. Returns an error message for a topic that is not an MCP notification,
 * or a `resources/updated` listener without the URI.
 */
export const getMcpSubscriptionTarget = (topic: string, payload: unknown): McpSubscriptionTargetType | string => {
  if (!topics.has(topic)) {
    return `"${topic}" is not an MCP notification topic. Use one of: ${[...topics].join(", ")}`;
  }
  if (topic === McpTopics.resourceUpdated) {
    const uri = isRecord(payload) ? payload.uri : undefined;
    if (typeof uri !== "string" || !uri) {
      return `A "${McpTopics.resourceUpdated}" listener needs the URI of the resource as its payload, { uri }`;
    }
    return { topic, uri };
  }
  return { topic: topic as Exclude<McpTopicType, typeof McpTopics.resourceUpdated> };
};

/** The key of a subscription, shared by every listener of the same topic and URI */
export const getMcpSubscriptionKey = ({ topic, uri }: McpSubscriptionTargetType) => {
  return uri === undefined ? topic : `${topic} ${uri}`;
};

/** The `notifications` filter that covers every subscription */
export const getMcpListenFilter = (targets: McpSubscriptionTargetType[]): McpListenFilterType => {
  const filter: McpListenFilterType = {};
  const uris = new Set<string>();
  targets.forEach((target) => {
    if (target.topic === McpTopics.resourceUpdated) {
      uris.add(target.uri);
    } else {
      filter[mcpListTopicFilters[target.topic]] = true;
    }
  });
  if (uris.size > 0) {
    filter.resourceSubscriptions = [...uris];
  }
  return filter;
};

/** Whether two filters turn on the same notifications, whatever the order of the URIs */
export const isSameMcpListenFilter = (first: McpListenFilterType, second: McpListenFilterType) => {
  const flags = Object.values(mcpListTopicFilters);
  if (flags.some((flag) => !!first[flag] !== !!second[flag])) {
    return false;
  }
  const firstUris = new Set(first.resourceSubscriptions);
  const secondUris = new Set(second.resourceSubscriptions);
  return firstUris.size === secondUris.size && [...firstUris].every((uri) => secondUris.has(uri));
};

export const isMcpListenFilterEmpty = (filter: McpListenFilterType) => {
  return isSameMcpListenFilter(filter, {});
};

/** Whether the filter turns on the notifications of the subscription */
export const isMcpTargetInFilter = (target: McpSubscriptionTargetType, filter: McpListenFilterType) => {
  if (target.topic === McpTopics.resourceUpdated) {
    return !!filter.resourceSubscriptions?.includes(target.uri);
  }
  return filter[mcpListTopicFilters[target.topic]] === true;
};

/** Reads the honored filter of a `notifications/subscriptions/acknowledged`. Unknown fields are left out. */
export const getMcpAcknowledgedFilter = (params: unknown): McpListenFilterType => {
  const notifications = isRecord(params) && isRecord(params.notifications) ? params.notifications : {};
  const filter: McpListenFilterType = {};
  Object.values(mcpListTopicFilters).forEach((flag) => {
    if (notifications[flag] === true) {
      filter[flag] = true;
    }
  });
  if (Array.isArray(notifications.resourceSubscriptions)) {
    filter.resourceSubscriptions = notifications.resourceSubscriptions.filter(
      (uri): uri is string => typeof uri === "string",
    );
  }
  return filter;
};

/** The topic of a notification method, `null` for methods the adapter doesn't deliver */
export const getMcpNotificationTopic = (method: unknown): McpTopicType | null => {
  const entry = Object.entries(mcpTopicMethods).find(([, value]) => value === method);
  return entry ? (entry[0] as McpTopicType) : null;
};

/** The id of the listen request a notification was stamped with, `undefined` when the server didn't stamp it */
export const getMcpSubscriptionId = (params: unknown): unknown => {
  return isRecord(params) && isRecord(params._meta) ? params._meta[mcpMetaKeys.subscriptionId] : undefined;
};

/** The JSON-RPC body of a `subscriptions/listen` request */
export const getMcpListenBody = ({
  id,
  filter,
  options,
}: {
  id: string;
  filter: McpListenFilterType;
  options: McpAdapterOptionsType;
}) => {
  return {
    jsonrpc: "2.0",
    id,
    method: mcpListenMethod,
    params: { notifications: filter, _meta: getMcpMeta(options) },
  };
};

/** The headers of a `subscriptions/listen` request. The MCP headers are set last, so user headers can't change them. */
export const getMcpListenHeaders = (headers: Record<string, string> | undefined): Headers => {
  const result = new Headers(headers);
  result.set("Content-Type", "application/json");
  result.set("Accept", "application/json, text/event-stream");
  result.set("MCP-Protocol-Version", mcpProtocolVersion);
  result.set("Mcp-Method", mcpListenMethod);
  return result;
};

/** How a `subscriptions/listen` request ended */
export type McpListenEndType =
  /** The server ended the stream with the result of the request */
  | { kind: "ended" }
  /** The server refused the request - the subscriptions of the stream are over */
  | { kind: "rejected"; message: string; code?: number; data?: unknown };

const modernErrorCodes = new Set<number>(Object.values(McpErrorCodes));

/**
 * Reads the end of a listen request from its JSON-RPC answer, or from the HTTP status when there is none. `null`
 * means the failure is worth retrying, like a `503` of a restarting server.
 */
export const getMcpListenEnd = ({ status, message }: { status: number; message: unknown }): McpListenEndType | null => {
  if (isRecord(message) && isRecord(message.error)) {
    const { code, message: errorMessage, data } = message.error;
    const numericCode = typeof code === "number" ? code : undefined;
    // Servers before 2026-07-28 answer a request without a session with an error code this revision doesn't use
    const legacy = numericCode !== undefined && status >= 400 && !modernErrorCodes.has(numericCode);
    return {
      kind: "rejected",
      message: legacy
        ? `The server does not support MCP ${mcpProtocolVersion}: ${String(errorMessage)}`
        : String(errorMessage ?? "The server refused the subscription"),
      code: numericCode,
      data,
    };
  }
  if (isRecord(message) && "result" in message) {
    return { kind: "ended" };
  }
  // Timeouts, rate limits and server errors pass, the rest needs a change on the client or the server
  if (status === 408 || status === 429 || status >= 500) {
    return null;
  }
  if (status < 400) {
    return { kind: "rejected", message: "The server answer is not a JSON-RPC response" };
  }
  return { kind: "rejected", message: `The server answered the subscription with HTTP ${status}`, code: status };
};
