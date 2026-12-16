import type {
  Adapter,
  DefaultMapperType,
  QueryParamsType,
  RequestInstance,
  stringifyQueryParams,
} from "@hyper-fetch/core";

import type { McpMethods } from "./adapter.constants";

export type McpMethod = (typeof McpMethods)[keyof typeof McpMethods];

/** Name and version of the app, sent to the server in `_meta` of every call */
export type McpClientInfoType = {
  name: string;
  version: string;
  title?: string;
};

/**
 * Client capabilities sent in `_meta` of every call. A server asks for input (`input_required`) only of the kinds
 * declared here, for example `{ elicitation: { form: {} } }`.
 */
export type McpClientCapabilitiesType = Record<string, unknown>;

export type McpAdapterOptionsType = {
  /** Name and version of the app, sent as `io.modelcontextprotocol/clientInfo`. Left out when not set. */
  clientInfo?: McpClientInfoType;
  /**
   * Capabilities sent as `io.modelcontextprotocol/clientCapabilities`.
   * @default {}
   */
  capabilities?: McpClientCapabilitiesType;
};

export type McpRequestOptionsType = Omit<RequestInit, "method" | "headers" | "body" | "signal"> & {
  /**
   * Time in milliseconds after which the call is aborted. Closing the stream cancels the call on the server.
   * @default 60000
   */
  timeout?: number;
  /**
   * Tool arguments that are also sent as `Mcp-Param-{Name}` headers, as declared with `x-mcp-header` in the
   * `inputSchema` of the tool - the argument name mapped to the header name, for example `{ region: "Region" }`.
   */
  argumentHeaders?: Record<string, string>;
};

/** The JSON-RPC `result` of a call, as the server sent it, `_meta` included */
export type McpResultType = Record<string, unknown> & {
  resultType?: string;
  _meta?: Record<string, unknown>;
};

export type McpExtraType = {
  /** Headers of the HTTP response */
  headers: Record<string, string>;
  /** The whole result of the call, for example `_meta`, `ttlMs` and `cacheScope`. `null` when there is none. */
  result: McpResultType | null;
};

export type McpAnnotationsType = {
  audience?: ("user" | "assistant")[];
  priority?: number;
  lastModified?: string;
};

export type McpTextResourceContentsType = {
  uri: string;
  mimeType?: string;
  text: string;
  _meta?: Record<string, unknown>;
};

export type McpBlobResourceContentsType = {
  uri: string;
  mimeType?: string;
  /** Base64 encoded data */
  blob: string;
  _meta?: Record<string, unknown>;
};

/** One item of the `contents` of `resources/read` - `text`, or `blob` as base64 */
export type McpResourceContentsType = McpTextResourceContentsType | McpBlobResourceContentsType;

/** A content block of a tool result: the output of tools without an `outputSchema` */
export type McpContentBlockType =
  | { type: "text"; text: string; annotations?: McpAnnotationsType; _meta?: Record<string, unknown> }
  | {
      type: "image" | "audio";
      /** Base64 encoded data */
      data: string;
      mimeType: string;
      annotations?: McpAnnotationsType;
      _meta?: Record<string, unknown>;
    }
  | {
      type: "resource_link";
      uri: string;
      name: string;
      title?: string;
      description?: string;
      mimeType?: string;
      size?: number;
      annotations?: McpAnnotationsType;
      _meta?: Record<string, unknown>;
    }
  | {
      type: "resource";
      resource: McpResourceContentsType;
      annotations?: McpAnnotationsType;
      _meta?: Record<string, unknown>;
    };

/** A request for input embedded in an `input_required` result, for example `elicitation/create` */
export type McpInputRequestType = {
  method: string;
  params?: Record<string, unknown>;
};

/** A JSON-RPC error the server answered with, such as `-32602` for an unknown tool */
export type McpProtocolErrorType = {
  kind: "protocol";
  code: number;
  message: string;
  data?: unknown;
};

/** A tool result with `isError: true`: the tool ran and failed. Its content explains why. */
export type McpToolErrorType = {
  kind: "tool";
  content: McpContentBlockType[];
  structuredContent?: unknown;
};

/**
 * A result with `resultType: "input_required"`: the server needs more input before it can answer. Send the call again
 * with `inputResponses` for the `inputRequests` and the same `requestState`.
 */
export type McpInputRequiredErrorType = {
  kind: "input_required";
  inputRequests?: Record<string, McpInputRequestType>;
  requestState?: string;
};

/**
 * The call didn't reach a JSON-RPC answer: the network failed, the server answered an HTTP error without a JSON-RPC
 * body (like `401` with `WWW-Authenticate` in `extra.headers`), or the answer was not valid MCP.
 */
export type McpTransportErrorType = {
  kind: "transport";
  message: string;
  cause?: unknown;
};

/** Every way an MCP call can fail. `kind` tells them apart. */
export type McpErrorType = McpProtocolErrorType | McpToolErrorType | McpInputRequiredErrorType | McpTransportErrorType;

export type McpAdapterType = Adapter<
  McpRequestOptionsType,
  McpMethod,
  number,
  McpExtraType,
  QueryParamsType | string,
  QueryParamsType | string | undefined,
  string,
  (endpoint: string) => string,
  typeof stringifyQueryParams,
  (request: RequestInstance) => HeadersInit,
  DefaultMapperType
>;
