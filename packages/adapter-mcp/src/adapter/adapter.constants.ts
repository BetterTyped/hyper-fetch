import { Time } from "@hyper-fetch/core";

import type { McpExtraType } from "./adapter.types";

/** The MCP revision the adapter speaks. Servers that only support older revisions answer with a version error. */
export const mcpProtocolVersion = "2026-07-28";

/**
 * The official MCP SDK waits 60 seconds for a request. Tools often run longer than a REST call, so the adapter uses the
 * same default instead of the 5 seconds of the HTTP adapter.
 */
export const defaultTimeout = Time.SEC * 60;

export const mcpExtra: McpExtraType = {
  headers: {},
  result: null,
};

/**
 * Request methods of the adapter. Both send the same MCP call. `QUERY` goes through the fetch dispatcher, so it is
 * deduplicated and cached, and `MUTATION` goes through the submit dispatcher.
 */
export const McpMethods = {
  QUERY: "QUERY",
  MUTATION: "MUTATION",
} as const;

/** JSON-RPC error codes of MCP 2026-07-28 */
export const McpErrorCodes = {
  ParseError: -32_700,
  InvalidRequest: -32_600,
  MethodNotFound: -32_601,
  InvalidParams: -32_602,
  InternalError: -32_603,
  /** The `Mcp-*` headers disagree with the body, or a required header is missing */
  HeaderMismatch: -32_020,
  /** The call needs a client capability the request didn't declare */
  MissingRequiredClientCapability: -32_021,
  /** The server doesn't speak the protocol version of the request */
  UnsupportedProtocolVersion: -32_022,
} as const;

/** Keys of `_meta` reserved by the protocol */
export const mcpMetaKeys = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientInfo: "io.modelcontextprotocol/clientInfo",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  /** The id of the `subscriptions/listen` request a notification belongs to */
  subscriptionId: "io.modelcontextprotocol/subscriptionId",
} as const;

/** Endpoint prefixes that pick the MCP method */
export const mcpEndpointPrefixes = {
  tools: "tools/",
  resources: "resources/",
} as const;
