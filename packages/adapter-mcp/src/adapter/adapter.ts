import type { DefaultMapperType, QueryParamsType } from "@hyper-fetch/core";
import { Adapter, defaultMapper, stringifyQueryParams } from "@hyper-fetch/core";

import { defaultTimeout, McpMethods, mcpExtra } from "./adapter.constants";
import type {
  McpAdapterOptionsType,
  McpAdapterType,
  McpErrorType,
  McpExtraType,
  McpMethod,
  McpRequestOptionsType,
} from "./adapter.types";
import {
  createEventStreamDecoder,
  encodeMcpParam,
  getMcpAbortKey,
  getMcpBody,
  getMcpCall,
  getMcpHeaders,
  getMcpHttpHeaders,
  getMcpOutcome,
  getMcpProgress,
  getMcpRequestKey,
  isMcpResponse,
} from "./adapter.utils";

const transportError = (message: string, cause?: unknown): McpErrorType => ({ kind: "transport", message, cause });

/**
 * Adapter calling the tools and resources of an MCP server over Streamable HTTP, protocol revision 2026-07-28.
 * The client url is the MCP endpoint. A request endpoint `tools/<name>` calls a tool with the payload as its
 * arguments, and `resources/<uri>` reads a resource. Answers in JSON and in SSE are both read, and every failure -
 * a JSON-RPC error, a tool result with `isError`, a request for input or a network error - resolves the response
 * with an `error` whose `kind` tells them apart.
 *
 * @example
 * const client = createClient({ url: "https://mcp.example.com/mcp" }).setAdapter(
 *   McpAdapter({ clientInfo: { name: "backoffice", version: "1.0.0" } }),
 * );
 *
 * const searchDocs = client.createRequest<{ response: { results: string[] }; payload: { query: string } }>()({
 *   endpoint: "tools/search_docs",
 * });
 *
 * const { data, error } = await searchDocs.send({ payload: { query: "cache" } });
 */
export const McpAdapter = (options: McpAdapterOptionsType = {}): McpAdapterType => {
  return (
    new Adapter<
      McpRequestOptionsType,
      McpMethod,
      number,
      McpExtraType,
      QueryParamsType | string,
      QueryParamsType | string | undefined,
      string,
      DefaultMapperType,
      DefaultMapperType,
      DefaultMapperType,
      DefaultMapperType
    >({
      name: "mcp",
      defaultMethod: McpMethods.QUERY,
      defaultExtra: mcpExtra,
      systemErrorStatus: 0,
      systemErrorExtra: mcpExtra,
    })
      .onInitialize(({ client }) => {
        client.setCacheKeyMapper(getMcpRequestKey);
        client.setQueryKeyMapper(getMcpRequestKey);
        client.setAbortKeyMapper(getMcpAbortKey);
      })
      // Queries are safe reads, the same as GET in the HttpAdapter. Core passes the method resolved to the default
      .setBaseRequestDefaults((requestOptions) =>
        requestOptions.method === McpMethods.QUERY ? { deduplicate: true } : {},
      )
      .setEndpointMapper((endpoint: string) => endpoint)
      .setQueryParamsMapper(stringifyQueryParams)
      .setHeaderMapper(getMcpHeaders)
      .setParamsEncoder(encodeMcpParam)
      // The body is built by the fetcher, because it needs the request id
      .setPayloadMapper(defaultMapper)
      .setFetcher(
        async ({
          request,
          requestId,
          url,
          endpoint,
          queryParams,
          payload,
          adapterOptions,
          headers,
          onError,
          onResponseEnd,
          onTimeoutError,
          onRequestEnd,
          createAbortListener,
          getAbortController,
          onResponseProgress,
          onResponseStart,
          onBeforeRequest,
          onRequestStart,
          onSuccess,
        }) => {
          const { timeout: timeoutMs = defaultTimeout, argumentHeaders, ...restOptions } = adapterOptions ?? {};

          const call = getMcpCall(endpoint);
          if (!call) {
            onError({
              error: transportError(
                `The endpoint "${request.endpoint}" is not a tool ("tools/<name>") or a resource ("resources/<uri>")`,
              ),
              status: 0,
              extra: mcpExtra,
            });
            return;
          }

          let timedOut = false;
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          let status = 0;
          let extra = mcpExtra;

          const unmountListener = createAbortListener({ status: 0, extra: mcpExtra });

          // The listener above throws when the controller is missing
          const controller = getAbortController() as AbortController;

          if (timeoutMs > 0) {
            timeoutId = setTimeout(() => {
              timedOut = true;
              unmountListener();
              controller.abort();
            }, timeoutMs);
          }

          onBeforeRequest();
          onRequestStart();

          try {
            const response = await fetch(`${url}${queryParams}`, {
              ...restOptions,
              method: "POST",
              headers: getMcpHttpHeaders({ call, headers, payload, argumentHeaders }),
              body: JSON.stringify(getMcpBody({ call, payload, id: requestId, options })),
              signal: controller.signal,
            });

            // Fetch has no upload events. The response is the first sign that the whole body was sent.
            onRequestEnd();
            onResponseStart();

            const responseHeaders: Record<string, string> = {};
            response.headers.forEach((value, key) => {
              responseHeaders[key] = value;
            });
            status = response.status;
            extra = { headers: responseHeaders, result: null };

            let message: unknown;
            let text = "";

            if (response.headers.get("content-type")?.startsWith("text/event-stream") && response.body) {
              // The answer is a stream of JSON-RPC messages: progress notifications, then the result
              const reader = response.body.getReader();
              const decoder = new TextDecoder();
              const feed = createEventStreamDecoder((data) => {
                const parsed: unknown = JSON.parse(data);
                const progress = getMcpProgress(parsed, requestId);
                if (progress) {
                  onResponseProgress(progress);
                } else if (isMcpResponse(parsed)) {
                  message = parsed;
                }
              });

              let chunk = await reader.read();
              while (!chunk.done) {
                feed(decoder.decode(chunk.value, { stream: true }));
                if (message !== undefined) {
                  break;
                }
                // eslint-disable-next-line no-await-in-loop
                chunk = await reader.read();
              }
              // The stream should end after the result. Closing it frees the connection when the server keeps it open.
              // The result is already read, so a stream that fails to close changes nothing about the response.
              reader.cancel().catch(() => {});

              if (message === undefined) {
                throw new Error("The event stream ended before the result of the call");
              }
            } else {
              text = await response.text();
              try {
                message = JSON.parse(text);
              } catch {
                message = undefined;
              }
            }

            clearTimeout(timeoutId);
            onResponseEnd();
            unmountListener();

            const outcome = getMcpOutcome({ call, status, message, text });
            extra = { headers: responseHeaders, result: outcome.result };

            if (outcome.success) {
              onSuccess({ data: outcome.data, status, extra });
            } else {
              onError({ error: outcome.error, status, extra });
            }
          } catch (error) {
            clearTimeout(timeoutId);
            unmountListener();

            if (controller.signal.aborted) {
              if (timedOut) {
                onTimeoutError({ status: 0, extra: mcpExtra });
              }
              return;
            }

            onError({
              error: transportError(error instanceof Error ? error.message : String(error), error),
              status,
              extra,
            });
          }
        },
      )
  );
};
