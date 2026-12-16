import type { ParamType, RequestInstance } from "@hyper-fetch/core";
import { stringifyKey } from "@hyper-fetch/core";

import { McpErrorCodes, mcpEndpointPrefixes, mcpMetaKeys, mcpProtocolVersion } from "./adapter.constants";
import type {
  McpAdapterOptionsType,
  McpContentBlockType,
  McpErrorType,
  McpInputRequestType,
  McpResultType,
} from "./adapter.types";

/** The MCP call an endpoint stands for: `tools/<name>` calls a tool, `resources/<uri>` reads a resource */
export type McpCallType = { method: "tools/call"; name: string } | { method: "resources/read"; uri: string };

/** Reads the MCP call from an endpoint. One leading `/` is ignored, the rest is the tool name or the resource URI. */
export const getMcpCall = (endpoint: string): McpCallType | null => {
  const path = endpoint.startsWith("/") ? endpoint.slice(1) : endpoint;

  if (path.startsWith(mcpEndpointPrefixes.tools) && path.length > mcpEndpointPrefixes.tools.length) {
    return { method: "tools/call", name: path.slice(mcpEndpointPrefixes.tools.length) };
  }
  if (path.startsWith(mcpEndpointPrefixes.resources) && path.length > mcpEndpointPrefixes.resources.length) {
    return { method: "resources/read", uri: path.slice(mcpEndpointPrefixes.resources.length) };
  }
  return null;
};

const base64Sentinel = /^=\?base64\?.*\?=$/i;
const safeHeaderValue = /^[\u0021-\u007E](?:[\u0020-\u007E]*[\u0021-\u007E])?$/;

const toBase64 = (value: string): string => {
  let binary = "";
  new TextEncoder().encode(value).forEach((byte) => {
    binary += String.fromCodePoint(byte);
  });
  return btoa(binary);
};

/**
 * Encodes a value of an `Mcp-Name` or `Mcp-Param-*` header. Printable ASCII without surrounding whitespace is sent as
 * it is, anything else as `=?base64?<UTF-8 in base64>?=`. A plain value that looks like that form is encoded too.
 */
export const encodeMcpHeaderValue = (value: string): string => {
  if (safeHeaderValue.test(value) && !base64Sentinel.test(value)) {
    return value;
  }
  return `=?base64?${toBase64(value)}?=`;
};

/**
 * The `Mcp-Param-*` headers of a tool call. Strings are sent as they are, numbers in decimal and booleans as
 * `true` or `false`. Arguments that are missing or `null` send no header, the same as other types, which
 * `x-mcp-header` doesn't allow.
 */
export const getMcpArgumentHeaders = (
  payload: unknown,
  argumentHeaders?: Record<string, string>,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (!argumentHeaders || !payload || typeof payload !== "object") {
    return headers;
  }
  const args = payload as Record<string, unknown>;

  Object.entries(argumentHeaders).forEach(([argument, header]) => {
    const value = args[argument];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      headers[`Mcp-Param-${header}`] = encodeMcpHeaderValue(String(value));
    }
  });

  return headers;
};

/** Characters `encodeURIComponent` leaves as they are, but a URI template encodes */
const reservedEncodings: Record<string, string> = { "!": "%21", "'": "%27", "(": "%28", ")": "%29", "*": "%2A" };

/**
 * Encodes a param of a resource template the way a URI template expands `{name}`: everything except the unreserved
 * characters is percent-encoded, so a value stays one segment.
 */
export const encodeMcpParam = (value: ParamType): string => {
  return encodeURIComponent(String(value)).replaceAll(/[!'()*]/g, (char) => reservedEncodings[char]);
};

/** Key of the response - the same tool called with other arguments is another resource */
export const getMcpRequestKey = (request: RequestInstance): string => {
  return `${request.method}_${request.endpoint}-${stringifyKey(request.payload)}-${stringifyKey(request.queryParams)}`;
};

/** The arguments are not a part of this key, so `request.abort()` stops every running call of the tool */
export const getMcpAbortKey = (request: RequestInstance): string => {
  return `${request.method}_${request.endpoint}-${request.cancelable}`;
};

/** Only the user headers, the MCP headers are added while sending */
export const getMcpHeaders = (request: RequestInstance): HeadersInit => {
  return { ...(request.headers as Record<string, string> | undefined) };
};

/** The `_meta` every request of 2026-07-28 carries: the protocol version, the client capabilities and `clientInfo` */
export const getMcpMeta = (options: McpAdapterOptionsType): Record<string, unknown> => {
  const meta: Record<string, unknown> = {
    [mcpMetaKeys.protocolVersion]: mcpProtocolVersion,
    [mcpMetaKeys.clientCapabilities]: options.capabilities ?? {},
  };
  if (options.clientInfo) {
    meta[mcpMetaKeys.clientInfo] = options.clientInfo;
  }
  return meta;
};

/** The JSON-RPC body of a call, with the `_meta` every request of 2026-07-28 carries */
export const getMcpBody = ({
  call,
  payload,
  id,
  options,
}: {
  call: McpCallType;
  payload: unknown;
  id: string;
  options: McpAdapterOptionsType;
}) => {
  const meta = { ...getMcpMeta(options), progressToken: id };

  const params: Record<string, unknown> =
    call.method === "tools/call" ? { name: call.name, arguments: payload ?? undefined } : { uri: call.uri };

  return { jsonrpc: "2.0", id, method: call.method, params: { ...params, _meta: meta } };
};

/** The headers of a call. The MCP headers are set last, so the request headers can't change them. */
export const getMcpHttpHeaders = ({
  call,
  headers,
  payload,
  argumentHeaders,
}: {
  call: McpCallType;
  headers: HeadersInit;
  payload: unknown;
  argumentHeaders: Record<string, string> | undefined;
}): Headers => {
  const result = new Headers(headers);
  const mcpHeaders: Record<string, string> = {
    ...(call.method === "tools/call" ? getMcpArgumentHeaders(payload, argumentHeaders) : {}),
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": mcpProtocolVersion,
    "Mcp-Method": call.method,
    "Mcp-Name": encodeMcpHeaderValue(call.method === "tools/call" ? call.name : call.uri),
  };
  Object.entries(mcpHeaders).forEach(([key, value]) => result.set(key, value));

  return result;
};

/** One message of a `text/event-stream` - only `data` matters to MCP */
const lineEnding = /\r\n|\r(?!\n)|\n/;
const messageDelimiter = /(?:\r\n|\r(?!\n)|\n){2}/g;

const getEventStreamData = (encoded: string): string | undefined => {
  let data: string | undefined;
  encoded.split(lineEnding).forEach((line) => {
    if (line === "data" || line.startsWith("data:")) {
      const value = line.slice(line.charAt(5) === " " ? 6 : 5);
      data = data === undefined ? value : `${data}\n${value}`;
    }
  });
  return data;
};

/**
 * Splits the text of a `text/event-stream` into the `data` of its messages. Chunks can end anywhere, the text after
 * the last complete message waits for the next chunk. Messages without data, like keep-alive comments, are skipped.
 */
export const createEventStreamDecoder = (onData: (data: string) => void) => {
  let pending = "";
  // A chunk that ended a message with `\r` may be followed by the `\n` of the same `\r\n`
  let discardLeadingLineFeed = false;

  return (chunk: string) => {
    pending += discardLeadingLineFeed && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
    discardLeadingLineFeed = false;

    let start = 0;
    const messages: string[] = [];
    [...pending.matchAll(messageDelimiter)].forEach((match) => {
      // `matchAll` always sets the index - older TypeScript versions type it as optional
      const { index = 0 } = match;
      messages.push(pending.slice(start, index));
      start = index + match[0].length;
    });
    if (messages.length > 0) {
      discardLeadingLineFeed = start === pending.length && pending.endsWith("\r");
    }
    pending = pending.slice(start);

    messages.forEach((message) => {
      const data = getEventStreamData(message);
      if (data !== undefined) {
        onData(data);
      }
    });
  };
};

export const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/** A JSON-RPC message the server sent: a notification, or the answer of the call */
export type McpMessageType = Record<string, unknown>;

/** The answer of a call - a message with `result` or `error` */
export const isMcpResponse = (message: unknown): message is McpMessageType => {
  return isRecord(message) && ("result" in message || "error" in message);
};

/** `notifications/progress` of the call with the given progress token */
export const getMcpProgress = (message: unknown, progressToken: string): { loaded: number; total?: number } | null => {
  if (!isRecord(message) || message.method !== "notifications/progress" || !isRecord(message.params)) {
    return null;
  }
  const { progressToken: token, progress, total } = message.params;
  if (token !== progressToken || typeof progress !== "number") {
    return null;
  }
  return { loaded: progress, total: typeof total === "number" ? total : undefined };
};

const modernErrorCodes = new Set<number>(Object.values(McpErrorCodes));

/**
 * Servers before 2026-07-28 answer a request without a session with `400`, `404` or `405`, and a body that is empty or
 * has an error code this revision doesn't use, like `-32000`.
 */
const isUnsupportedVersionAnswer = (status: number, error: Record<string, unknown> | null) => {
  if (status !== 400 && status !== 404 && status !== 405) {
    return false;
  }
  return !error || typeof error.code !== "number" || !modernErrorCodes.has(error.code);
};

export type McpOutcomeType =
  | { success: true; data: unknown; result: McpResultType }
  | { success: false; error: McpErrorType; result: McpResultType | null };

const transportFailure = (message: string, cause?: unknown): McpOutcomeType => {
  return { success: false, error: { kind: "transport", message, cause }, result: null };
};

/**
 * Maps the answer of a call to its data or error. `message` is the parsed JSON-RPC answer, or `undefined` when the
 * body was not JSON - then `text` is the body.
 */
export const getMcpOutcome = ({
  call,
  status,
  message,
  text,
}: {
  call: McpCallType;
  status: number;
  message: unknown;
  text: string;
}): McpOutcomeType => {
  const error = isMcpResponse(message) && isRecord(message.error) ? message.error : null;

  if (isUnsupportedVersionAnswer(status, error)) {
    const reason = typeof error?.message === "string" ? error.message : text;
    return {
      success: false,
      error: {
        kind: "protocol",
        code: McpErrorCodes.UnsupportedProtocolVersion,
        message: `The server does not support MCP ${mcpProtocolVersion}${reason ? `: ${reason}` : ""}`,
        data: { supported: [], requested: mcpProtocolVersion },
      },
      result: null,
    };
  }

  if (error) {
    return {
      success: false,
      error: {
        kind: "protocol",
        code: typeof error.code === "number" ? error.code : McpErrorCodes.InternalError,
        message: typeof error.message === "string" ? error.message : "",
        data: error.data,
      },
      result: null,
    };
  }

  if (!isMcpResponse(message) || !isRecord(message.result)) {
    if (status < 200 || status >= 300) {
      return transportFailure(`The server answered with HTTP ${status}`, message ?? text);
    }
    return transportFailure("The server answer is not a JSON-RPC response", message ?? text);
  }

  const result = message.result as McpResultType;
  const { resultType = "complete" } = result;

  if (resultType === "input_required") {
    return {
      success: false,
      error: {
        kind: "input_required",
        inputRequests: result.inputRequests as Record<string, McpInputRequestType> | undefined,
        requestState: result.requestState as string | undefined,
      },
      result,
    };
  }
  if (resultType !== "complete") {
    return { ...transportFailure(`Unknown resultType "${String(resultType)}"`, result), result };
  }

  if (call.method === "resources/read") {
    return { success: true, data: result.contents, result };
  }

  const content = (result.content ?? []) as McpContentBlockType[];
  if (result.isError === true) {
    return { success: false, error: { kind: "tool", content, structuredContent: result.structuredContent }, result };
  }
  return { success: true, data: result.structuredContent !== undefined ? result.structuredContent : content, result };
};
