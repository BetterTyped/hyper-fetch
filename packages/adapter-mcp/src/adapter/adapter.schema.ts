import type { ClientInstance, CreateSdkOptions, RecursiveSchemaType, Request } from "@hyper-fetch/core";

import { McpMethods } from "./adapter.constants";
import type { McpContentBlockType, McpErrorType, McpResourceContentsType } from "./adapter.types";

/** A tool of an MCP server */
export type McpToolDefinitionType = {
  /** The tool name on the server, when the SDK key differs from it, for example `"list_issues"` for `listIssues` */
  name?: string;
  /** The arguments, typed from the `inputSchema` of the tool. Leave it out for a tool without arguments. */
  arguments?: Record<string, unknown>;
  /**
   * The structured output, typed from the `outputSchema` of the tool. Leave it out for a tool without an
   * `outputSchema`, then the data is its content blocks.
   */
  output?: unknown;
};

/** A resource or a resource template of an MCP server */
export type McpResourceDefinitionType = {
  /**
   * The URI, for a template with each `{name}` written as `:name`, for example `"github://repos/:owner/:repo"`.
   * The `:name` parts become the params of the request.
   */
  uri: string;
};

/** The tools and resources of an MCP server, the input of {@link McpSchema} */
export type McpServerDefinitionType = {
  tools?: Record<string, McpToolDefinitionType>;
  resources?: Record<string, McpResourceDefinitionType>;
};

type McpToolName<Key extends string, Tool> = Tool extends { name: infer Name extends string } ? Name : Key;

type McpToolPayload<Tool> = Tool extends { arguments: infer Arguments } ? Arguments : undefined;

type McpToolResponse<Tool> = Tool extends { output: infer Output } ? Output : McpContentBlockType[];

type McpToolRequest<Key extends string, Tool> = Request<
  McpToolResponse<Tool>,
  McpToolPayload<Tool>,
  undefined,
  McpErrorType,
  `/tools/${McpToolName<Key, Tool>}`,
  ClientInstance,
  false,
  false,
  false,
  undefined
>;

type McpResourceRequest<Resource> = Request<
  McpResourceContentsType[],
  undefined,
  undefined,
  McpErrorType,
  `/resources/${Resource extends { uri: infer Uri extends string } ? Uri : string}`,
  ClientInstance,
  false,
  false,
  false,
  undefined
>;

/**
 * Maps the tools and resources of an MCP server to the schema understood by `createSdk`. Every tool has `$query`,
 * which goes through the fetch dispatcher, so it is deduplicated and cached, and `$mutation`, which goes through the
 * submit dispatcher. Every resource has `$read`. Create the SDK with {@link mcpSdkOptions}, which maps the keys to the
 * tool names and resource URIs.
 *
 * @example
 * type Docs = McpSchema<{
 *   tools: {
 *     searchDocs: { name: "search_docs"; arguments: { query: string }; output: { results: string[] } };
 *   };
 *   resources: {
 *     page: { uri: "docs://pages/:slug" };
 *   };
 * }>;
 *
 * const sdk = createSdk<typeof client, Docs>(
 *   client,
 *   mcpSdkOptions({ pathSegments: { searchDocs: "search_docs", page: "docs://pages/:slug" } }),
 * );
 *
 * const { data } = await sdk.tools.searchDocs.$query.send({ payload: { query: "cache" } });
 * const { data: contents } = await sdk.resources.page.$read.send({ params: { slug: "intro" } });
 */
export type McpSchema<Server extends McpServerDefinitionType> = {
  tools: {
    [Key in keyof NonNullable<Server["tools"]> & string]: {
      $query: McpToolRequest<Key, NonNullable<Server["tools"]>[Key]>;
      $mutation: McpToolRequest<Key, NonNullable<Server["tools"]>[Key]>;
    };
  };
  resources: {
    [Key in keyof NonNullable<Server["resources"]> & string]: {
      $read: McpResourceRequest<NonNullable<Server["resources"]>[Key]>;
    };
  };
};

/**
 * Options of `createSdk` for an MCP server. Keys are used as they are, `$read` is a `QUERY` that goes through the fetch
 * dispatcher, and `pathSegments` maps a key to the tool name or the resource URI when they differ.
 *
 * @example
 * const sdk = createSdk<typeof client, Docs>(client, mcpSdkOptions({ pathSegments: { page: "docs://pages/:slug" } }));
 */
export const mcpSdkOptions = <Schema extends RecursiveSchemaType>(
  options: CreateSdkOptions<Schema> = {},
): CreateSdkOptions<Schema> => {
  return {
    camelCaseToKebabCase: false,
    methodTransform: (method) => (method === "read" ? McpMethods.QUERY : method.toUpperCase()),
    ...options,
  };
};
