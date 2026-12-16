import RefParser from "@apidevtools/json-schema-ref-parser";
import type { OpenAPIV3, OpenAPIV3_1 } from "openapi-types";

import { loadDocument } from "../document/document";
import type { SchemaSource } from "../document/document.types";
import { HttpMethod } from "../openapi/http-methods.enum";
import type { Document } from "../openapi/openapi.types";
import { adjustPathParamsFormat, normalizeOperationId } from "../openapi/utils";
import type { ApiContent, ApiModel, ApiOperation, ApiParameter, JsonSchema } from "./model.types";

type ParameterObject = OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
type ContentMap = Record<string, OpenAPIV3.MediaTypeObject | OpenAPIV3_1.MediaTypeObject>;

/**
 * The SDK keys of an operation, the keys the SDK schema type is written with: `{petId}` is `$petId`, kebab-case is
 * camelCase, and the method is `$get`.
 */
export const getSdkKeys = (path: string, method: string): string[] => {
  const segments = adjustPathParamsFormat(path).split("/").filter(Boolean);
  const keys = segments.map((segment) => {
    if (segment.startsWith(":")) {
      return `$${segment.slice(1)}`;
    }
    return segment.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
  });
  return [...keys, `$${method.toLowerCase()}`];
};

const isObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

const isParameter = (value: unknown): value is ParameterObject => {
  return isObject(value) && typeof value.name === "string" && typeof value.in === "string";
};

/** The JSON media type of a body or response, or the first one when none is JSON */
const getContent = (content: ContentMap | undefined): ApiContent | undefined => {
  const types = Object.keys(content ?? {});
  const mediaType =
    types.find((name) => name === "application/json") ?? types.find((name) => name.includes("json")) ?? types[0];
  if (mediaType === undefined) {
    return undefined;
  }
  return { mediaType, schema: (content?.[mediaType]?.schema ?? {}) as JsonSchema };
};

const toParameter = (parameter: ParameterObject): ApiParameter => ({
  name: parameter.name,
  in: parameter.in as ApiParameter["in"],
  // Path parameters are always required, whatever the document says
  required: parameter.in === "path" || Boolean(parameter.required),
  deprecated: Boolean(parameter.deprecated),
  schema: (parameter.schema ?? {}) as JsonSchema,
});

/**
 * Builds the API model of an OpenAPI 3 document. `$ref`s are resolved first, on a copy, so the document is not
 * changed. Two paths that the SDK names the same, such as `/user-profiles` and `/userProfiles`, are one SDK path, and
 * the last one wins, as it does in the SDK.
 */
export const createApiModel = async (document: Document): Promise<ApiModel> => {
  // The parser types the document as a JSON Schema, it is still the OpenAPI document it was given
  const resolved = (await RefParser.dereference(structuredClone(document))) as Document;
  const operations = new Map<string, ApiOperation>();

  Object.entries(resolved.paths ?? {}).forEach(([path, pathItem]) => {
    if (!pathItem) {
      return;
    }
    const shared = (pathItem.parameters ?? []).filter(isParameter);

    Object.values(HttpMethod).forEach((method) => {
      const operation = pathItem[method];
      if (!isObject(operation)) {
        return;
      }
      const own = (operation.parameters ?? []).filter(isParameter);
      // Parameters of the operation replace the shared ones with the same name and location
      const parameters = [
        ...shared.filter((parameter) => !own.some((item) => item.name === parameter.name && item.in === parameter.in)),
        ...own,
      ].map(toParameter);

      const requestBody = isObject(operation.requestBody) ? operation.requestBody : undefined;
      const bodyContent = getContent(requestBody?.content as ContentMap | undefined);
      const responses: ApiOperation["responses"] = {};
      Object.entries(operation.responses ?? {}).forEach(([status, response]) => {
        responses[status] = isObject(response) ? getContent(response.content as ContentMap | undefined) : undefined;
      });

      const keys = getSdkKeys(path, method);
      const sdkPath = keys.join(".");
      operations.delete(sdkPath);
      operations.set(sdkPath, {
        id: operation.operationId
          ? normalizeOperationId(operation.operationId)
          : `${method}_${normalizeOperationId(path)}`,
        method,
        path,
        keys,
        sdkPath,
        parameters,
        ...(bodyContent && { body: { ...bodyContent, required: Boolean(requestBody?.required) } }),
        responses,
        tags: operation.tags ?? [],
        deprecated: Boolean(operation.deprecated),
      });
    });
  });

  return { operations: [...operations.values()] };
};

/** Reads a schema from a URL or a path, in any format the readers know, and builds its API model */
export const loadApiModel = async (source: SchemaSource): Promise<ApiModel> => {
  const { document } = await loadDocument(source);
  return createApiModel(document);
};
