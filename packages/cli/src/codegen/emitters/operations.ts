import RefParser from "@apidevtools/json-schema-ref-parser";
import type { OpenAPIV3 } from "openapi-types";

import { HttpMethod } from "../openapi/http-methods.enum";
import type { Document } from "../openapi/openapi.types";
import { adjustPathParamsFormat, normalizeOperationId } from "../openapi/utils";

/** One operation of a dereferenced document, with the names the SDK gives it */
export type EmitterOperation = {
  /** The id the SDK names the operation's types after, as in `GetPetByIdResponseType` */
  id: string;
  /** Lowercase HTTP method */
  method: HttpMethod;
  /** The path as the schema writes it: `/pet/{petId}` */
  path: string;
  /** The keys of the operation in the SDK: `["pet", "$petId", "$get"]` */
  keys: string[];
  /** The keys joined with dots, the key of the operation in an SDK configuration map: `pet.$petId.$get` */
  sdkPath: string;
  /** The operation, with the parameters of its path item merged in */
  operation: OpenAPIV3.OperationObject;
  /** The path and query parameters of the operation and its path item */
  parameters: OpenAPIV3.ParameterObject[];
};

/**
 * The SDK key of one path segment, the way the SDK generator names it: `{petId}` is `$petId`, and kebab-case is
 * camelCase.
 */
const getSegmentKey = (segment: string) => {
  if (segment.startsWith(":")) {
    return `$${segment.slice(1)}`;
  }
  return segment.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
};

/** The SDK keys of an operation, the same keys the SDK schema type is written with */
export const getSdkKeys = (path: string, method: string) => {
  const segments = adjustPathParamsFormat(path).split("/").filter(Boolean);
  return [...segments.map(getSegmentKey), `$${method.toLowerCase()}`];
};

/** The type of an operation's request in the SDK schema: `SdkSchema["pet"]["$petId"]["$get"]` */
export const getSdkSchemaType = (keys: string[]) => {
  return `SdkSchema${keys.map((key) => `[${JSON.stringify(key)}]`).join("")}`;
};

/**
 * Resolves every `$ref` of a document, so the emitters read schemas without looking them up. The document is not
 * changed. Circular schemas stay circular: their objects point back at themselves.
 */
export const dereferenceDocument = async (document: Document): Promise<Document> => {
  // The parser types the document as a JSON Schema, it is still the OpenAPI document it was given
  return (await RefParser.dereference(structuredClone(document))) as Document;
};

const isParameter = (value: unknown): value is OpenAPIV3.ParameterObject => {
  return typeof value === "object" && value !== null && "in" in value && "name" in value;
};

/**
 * Lists the operations of a dereferenced document in document order. Two paths that the SDK names the same, such as
 * `/user-profiles` and `/userProfiles`, are one SDK path, and the last one wins, as it does in the SDK.
 */
export const getEmitterOperations = (document: Document): EmitterOperation[] => {
  const operations = new Map<string, EmitterOperation>();

  Object.entries(document.paths ?? {}).forEach(([path, pathItem]) => {
    if (!pathItem) {
      return;
    }
    const sharedParameters = (pathItem.parameters ?? []).filter(isParameter);

    Object.values(HttpMethod).forEach((method) => {
      const operation = pathItem[method] as OpenAPIV3.OperationObject | undefined;
      if (!operation || typeof operation !== "object") {
        return;
      }
      const ownParameters = (operation.parameters ?? []).filter(isParameter);
      // Parameters of the operation replace the shared ones with the same name and location
      const parameters = [
        ...sharedParameters.filter(
          (shared) => !ownParameters.some((own) => own.name === shared.name && own.in === shared.in),
        ),
        ...ownParameters,
      ];
      const keys = getSdkKeys(path, method);
      const sdkPath = keys.join(".");
      const id = operation.operationId
        ? normalizeOperationId(operation.operationId)
        : `${method}_${normalizeOperationId(path)}`;

      operations.delete(sdkPath);
      operations.set(sdkPath, { id, method, path, keys, sdkPath, operation: { ...operation, parameters }, parameters });
    });
  });

  return [...operations.values()];
};

/** The JSON media type of a request body or response, or the first one when none is JSON */
export const getMediaType = (content: Record<string, OpenAPIV3.MediaTypeObject> | undefined) => {
  const types = Object.keys(content ?? {});
  const type =
    types.find((name) => name === "application/json") ?? types.find((name) => name.includes("json")) ?? types[0];
  return type === undefined ? undefined : content?.[type];
};
