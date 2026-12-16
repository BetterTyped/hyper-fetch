import { createClient, createSdk } from "@hyper-fetch/core";
import {
  McpAdapter,
  type McpErrorType,
  mcpSdkOptions,
  McpSocketAdapter,
  McpTopics,
  type McpListChangedType,
  type McpResourceUpdatedPayloadType,
  type McpResourceUpdatedType,
  type McpSchema,
} from "@hyper-fetch/mcp";
import { Socket } from "@hyper-fetch/sockets";

/** The MCP endpoint of server/app.ts. */
const url = `${window.location.origin}/mcp`;
const clientInfo = { name: "hyper-fetch-notes", version: "1.0.0" };

export const client = createClient({ url }).setAdapter(McpAdapter({ clientInfo }));

/** The tools and resources of server/mcp.ts. `pathSegments` maps each key to its tool name or resource URI. */
type Notes = McpSchema<{
  tools: {
    listNotes: { name: "list_notes"; output: { notes: { slug: string; preview: string }[] } };
    saveNote: { name: "save_note"; arguments: { slug: string; text: string } };
  };
  resources: {
    note: { uri: "notes://:slug" };
  };
}>;

export const api = createSdk<typeof client, Notes>(
  client,
  mcpSdkOptions({ pathSegments: { listNotes: "list_notes", saveNote: "save_note", note: "notes://:slug" } }),
);

/** Listens to the notifications of the same endpoint with `subscriptions/listen`. */
export const socket = new Socket({ url, adapter: McpSocketAdapter({ clientInfo }) });

export const onNoteUpdated = socket.createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({
  topic: McpTopics.resourceUpdated,
});

export const onNotesChanged = socket.createListener<McpListChangedType>()({
  topic: McpTopics.resourcesListChanged,
});

/** A failed tool reports its message in its content blocks; the other kinds of `McpErrorType` have a `message`. */
export const getErrorMessage = (error: Error | McpErrorType) => {
  if (!("kind" in error)) return error.message;
  switch (error.kind) {
    case "tool":
      return error.content.map((block) => ("text" in block ? block.text : "")).join(" ");
    case "input_required":
      return "The server asked for more input";
    default:
      return error.message;
  }
};
