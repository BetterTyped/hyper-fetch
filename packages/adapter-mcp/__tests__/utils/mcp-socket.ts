import type { AppManager } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";

import type {
  McpListChangedType,
  McpResourceUpdatedPayloadType,
  McpResourceUpdatedType,
  McpSocketAdapterOptionsType,
  McpSocketAdapterType,
} from "../../src";
import { McpSocketAdapter, McpTopics } from "../../src";

export const socketUrl = "http://localhost:3000/mcp";

export const createMcpSocket = ({
  adapterOptions,
  reconnect,
  reconnectTime,
  maxReconnectTime,
  connectionTimeout,
  appManager,
  adapter = McpSocketAdapter(),
  url = socketUrl,
}: {
  adapterOptions?: McpSocketAdapterOptionsType;
  reconnect?: number;
  reconnectTime?: number;
  maxReconnectTime?: number;
  connectionTimeout?: number;
  appManager?: AppManager;
  adapter?: McpSocketAdapterType;
  url?: string;
} = {}) => {
  const socket = new Socket({
    url,
    adapter,
    adapterOptions,
    reconnect,
    reconnectTime,
    maxReconnectTime: maxReconnectTime ?? reconnectTime,
    connectionTimeout,
    appManager: appManager && (() => appManager),
  });
  const errors: Error[] = [];
  socket.events.onError(({ error }) => {
    errors.push(error as Error);
  });

  const resourceUpdated = socket.createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({
    topic: McpTopics.resourceUpdated,
  });
  const toolsListChanged = socket.createListener<McpListChangedType>()({ topic: McpTopics.toolsListChanged });
  const promptsListChanged = socket.createListener<McpListChangedType>()({ topic: McpTopics.promptsListChanged });
  const resourcesListChanged = socket.createListener<McpListChangedType>()({
    topic: McpTopics.resourcesListChanged,
  });

  return { socket, errors, resourceUpdated, toolsListChanged, promptsListChanged, resourcesListChanged };
};
