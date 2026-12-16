import type { HttpMethod } from "../openapi/http-methods.enum";

/**
 * A JSON Schema of one value, with every `$ref` resolved. A circular schema stays circular: its objects point back at
 * themselves, so code that walks it has to remember what it visited.
 */
export type JsonSchema = { [keyword: string]: unknown };

/** Where a parameter is sent */
export type ApiParameterLocation = "path" | "query" | "header" | "cookie";

/** One parameter of an operation */
export type ApiParameter = {
  name: string;
  in: ApiParameterLocation;
  required: boolean;
  deprecated: boolean;
  schema: JsonSchema;
};

/** A request body or a response, in the media type the SDK reads: JSON when there is one */
export type ApiContent = {
  mediaType: string;
  schema: JsonSchema;
};

/** One HTTP operation, named the way the SDK names it */
export type ApiOperation = {
  /** The id the SDK names the operation's types after: the normalized `operationId`, else built from method and path */
  id: string;
  /** Lowercase HTTP method */
  method: HttpMethod;
  /** The path as the schema writes it: `/pet/{petId}` */
  path: string;
  /** The keys of the operation in the SDK: `["pet", "$petId", "$get"]` */
  keys: string[];
  /** The keys joined with dots, as in an SDK configuration map: `pet.$petId.$get` */
  sdkPath: string;
  /** Path, query, header and cookie parameters, with the ones of the path item merged in */
  parameters: ApiParameter[];
  /** The request body, the SDK's `payload` */
  body?: ApiContent & { required: boolean };
  /** Responses by status code as the schema writes it (`"200"`, `"4XX"`, `"default"`). Without content, no schema. */
  responses: Record<string, ApiContent | undefined>;
  tags: string[];
  deprecated: boolean;
};

/**
 * The API model: what a document describes, as plain data and JSON Schema, with the names the SDK gives it. Built from
 * the OpenAPI 3 document every reader produces. Readers of other kinds of API add their own lists next to
 * `operations`.
 */
export type ApiModel = {
  /** Operations in document order, one per SDK path */
  operations: ApiOperation[];
};
