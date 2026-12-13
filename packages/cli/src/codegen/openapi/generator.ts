import type { ExportedType } from "@anttiviljami/dtsgenerator/dist/core/dtsGenerator";
import DtsGenerator from "@anttiviljami/dtsgenerator/dist/core/dtsGenerator";
import { parseSchema } from "@anttiviljami/dtsgenerator/dist/core/type";
import RefParser from "@apidevtools/json-schema-ref-parser";
import { createClient } from "@hyper-fetch/core";
import type { Config } from "config/schema";
import * as fs from "fs-extra";
import * as lodash from "lodash";
import * as path from "node:path";
import * as prettier from "prettier";
import { getSdkFilePath } from "utils/get-sdk-file-path";

import { HttpMethod } from "./http-methods.enum";
import type { Document, Operation, GeneratedTypes } from "./openapi.types";
import { getAvailableOperations } from "./operations";
import { adjustPathParamsFormat, normalizeOperationId, createTypeBaseName, isUrl } from "./utils";

interface RefError {
  path: string;
  ref: string;
  message: string;
}

/** A key that can stay unquoted in an object type */
const identifierKey = /^[A-Za-z_$][\w$]*$/;

/**
 * Writes the SDK schema tree as an object type. Its keys come from the paths of the schema, which can hold any
 * character, so a key that is not a plain identifier is written as a string literal.
 */
const formatSchema = (obj: any, indent = 1): string => {
  const indentation = "  ".repeat(indent);
  const entries = Object.entries(obj)
    .map(([key, value]) => {
      const formattedKey = identifierKey.test(key) ? key : JSON.stringify(key);
      if (typeof value === "string") {
        return `${indentation}${formattedKey}: ${value};`;
      }
      // The schema tree holds only request model types (strings) and nested path levels (objects)
      return `${indentation}${formattedKey}: {\n${formatSchema(value, indent + 1)}\n${indentation}};`;
    })
    .join("\n");
  return entries;
};

export class OpenapiRequestGenerator {
  protected openapiDocument: Document;
  constructor(openapiDocument: any) {
    this.openapiDocument = openapiDocument as Document;
  }

  async generateFile({ config, fileName }: { config: Config; fileName: string }) {
    const { schemaTypes, generatedTypes, sdkSchema, createSdkFn } = await this.generateRequestsFromSchema();
    const contents = [
      `import { createSdk as coreCreateSdk } from "@hyper-fetch/core";`,
      "\n",
      `import type { ClientInstance, RequestModel } from "@hyper-fetch/core";`,
      "\n\n",
      schemaTypes,
      "\n\n",
      generatedTypes.join("\n\n"),
      "\n\n",
      sdkSchema,
      "\n\n",
      createSdkFn,
    ].join("");
    const prettierOpts = {
      printWidth: 120,
      tabWidth: 2,
      useTabs: false,
      semi: true,
      singleQuote: false,
      trailingComma: "all" as const,
      bracketSpacing: true,
      bracketSameLine: false,
      proseWrap: "always" as const,
      arrowParens: "always" as const,
      parser: "typescript" as const,
    };

    const generatedPath = getSdkFilePath({ config, fileName });

    const file = await prettier.format(contents, prettierOpts);
    await fs.mkdir(config.resolvedPaths.api, { recursive: true });
    await fs.writeFile(generatedPath, file, {
      flag: "w",
    });

    return generatedPath;
  }

  static getSchemaFromUrl = async ({ url, config }: { url: string; config: Config }) => {
    if (isUrl(url)) {
      // The fetch adapter rejects with `TypeError("fetch failed")`, the network error code is on its `cause`
      const client = createClient<{ error: { message: string; cause?: { code?: string } } }>({ url });
      const getSchema = client.createRequest<{ response: Document }>()({ endpoint: "" });
      const { data, error } = await getSchema.send();
      if (data) {
        return data;
      }
      if (error?.cause?.code === "ECONNREFUSED") {
        throw new Error(`Cannot reach the server: ${url}`);
      }
      throw error || new Error("Failed to fetch schema");
    }

    const schema = fs.readFileSync(path.join(config.resolvedPaths.cwd, url), "utf8");
    return JSON.parse(schema);
  };

  generateRequestsFromSchema = async () => {
    const { schemaTypes, exportedTypes } = await OpenapiRequestGenerator.prepareSchema(this.openapiDocument);

    const generatedTypes: string[] = [];
    const schemaTree: Record<string, any> = {};
    // The SDK turns camelCase keys back into kebab-case segments - the keys for which it would give another segment
    // than the one in the schema (`findByStatus`, `avatarImage`) are mapped to their segment
    const pathSegments: Record<string, string> = {};

    getAvailableOperations(this.openapiDocument).forEach((operation) => {
      const meta = OpenapiRequestGenerator.generateMethodMetadata(operation, exportedTypes);
      const operationTypes = OpenapiRequestGenerator.generateTypes(meta);
      const requestModelType = OpenapiRequestGenerator.generateRequestModelType(meta, operationTypes);

      generatedTypes.push(Object.values(operationTypes).join("\n"));

      const { path: relPath, method } = meta;
      const segments = relPath.split("/").filter(Boolean);

      let currentLevel = schemaTree;
      // eslint-disable-next-line no-restricted-syntax
      for (const segment of segments) {
        let key: string;
        if (segment.startsWith(":")) {
          // Parameter segment - keep the $ prefix
          key = `$${segment.slice(1)}`;
        } else if (segment.includes("-")) {
          // Convert kebab-case to camelCase for path segments
          key = segment.replaceAll(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        } else {
          key = segment;
        }

        const isParam = segment.startsWith(":");
        const kebabCaseSegment = key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        if (!isParam && kebabCaseSegment !== segment && !Object.prototype.hasOwnProperty.call(pathSegments, key)) {
          pathSegments[key] = segment;
        }

        if (!currentLevel[key]) {
          currentLevel[key] = {};
        }
        currentLevel = currentLevel[key];
      }
      // Prefix method names with $
      currentLevel[`$${method.toLowerCase()}`] = requestModelType;
    });

    const sdkSchema = `export type SdkSchema = {\n${formatSchema(schemaTree)}\n}`;

    const createSdkFn = `

export type { Components };

/** URL segments of the keys which the SDK would not turn into the path of the schema */
export const sdkPathSegments: Record<string, string> = ${JSON.stringify(pathSegments)};

export const createSdk = <Client extends ClientInstance>(client: Client, options?: Parameters<typeof coreCreateSdk>[1] | undefined) => {
  return coreCreateSdk<Client, SdkSchema>(client, {
    ...options,
    pathSegments: { ...sdkPathSegments, ...options?.pathSegments },
  });
};
`;

    return { schemaTypes, generatedTypes, sdkSchema, createSdkFn };
  };

  static generateRequestModelType(
    { id, path: endpoint, queryParamsRequired }: { id: string; path: string; queryParamsRequired?: boolean },
    types: Record<string, string>,
  ) {
    const Response = types[`${createTypeBaseName(id)}ResponseType`]
      ? `${createTypeBaseName(id)}ResponseType`
      : undefined;
    const Payload = types[`${createTypeBaseName(id)}RequestBody`] ? `${createTypeBaseName(id)}RequestBody` : undefined;
    const LocalError = types[`${createTypeBaseName(id)}ErrorType`] ? `${createTypeBaseName(id)}ErrorType` : undefined;
    const QueryParams = types[`${createTypeBaseName(id)}QueryParams`]
      ? `${createTypeBaseName(id)}QueryParams`
      : undefined;

    const fields: string[] = [];
    if (Response) {
      fields.push(`response: ${Response}`);
    }
    if (Payload) {
      fields.push(`payload: ${Payload}`);
    }
    if (QueryParams) {
      fields.push(`${queryParamsRequired ? "queryParams" : "queryParams?"}: ${QueryParams}`);
    }
    if (LocalError) {
      fields.push(`error: ${LocalError}`);
    }
    // The path comes from the schema: written as a string literal, quotes and line breaks in it stay part of the path
    fields.push(`endpoint: ${JSON.stringify(endpoint)}`);

    return `RequestModel<{ ${fields.join("; ")} }>`;
  }

  static generateHyperFetchRequest(
    {
      id,
      path: relPath,
      method,
      queryParamsRequired,
    }: { id: string; path: string; method: string; queryParamsRequired?: boolean },
    types: Record<string, string>,
  ) {
    const Response = types[`${createTypeBaseName(id)}ResponseType`]
      ? `${createTypeBaseName(id)}ResponseType`
      : undefined;
    const Payload = types[`${createTypeBaseName(id)}RequestBody`] ? `${createTypeBaseName(id)}RequestBody` : undefined;
    const LocalError = types[`${createTypeBaseName(id)}ErrorType`] ? `${createTypeBaseName(id)}ErrorType` : undefined;
    const QueryParams = types[`${createTypeBaseName(id)}QueryParams`]
      ? `${createTypeBaseName(id)}QueryParams`
      : undefined;
    const getVariableName = (str: string) => str.charAt(0).toLowerCase() + str.slice(1);

    let genericType = "";

    const addToGenericType = (key: string, value: string) => {
      if (genericType) {
        genericType += ",";
      }
      genericType += `${key}:${value}`;
    };

    if (Response) {
      addToGenericType("response", Response);
    }
    if (Payload) {
      addToGenericType("payload", Payload);
    }
    if (LocalError) {
      addToGenericType("error", LocalError);
    }
    if (QueryParams) {
      const key = !queryParamsRequired ? "queryParams?" : "queryParams";
      addToGenericType(key, QueryParams);
    }

    if (genericType) {
      genericType = `<{${genericType}}>`;
    }

    return `export const ${getVariableName(
      createTypeBaseName(id),
    )} = client.createRequest${genericType}()({method: ${JSON.stringify(method)}, endpoint: ${JSON.stringify(relPath)}})`;
  }

  static generateTypes({
    id,
    pathParametersType,
    queryParametersType,
    requestBodyType,
    errorType,
    responseType,
  }: {
    id: string;
    pathParametersType: string | undefined;
    queryParametersType: string | undefined;
    requestBodyType: string | undefined;
    errorType: string;
    responseType: string;
  }) {
    const typeName = createTypeBaseName(id);
    const types: GeneratedTypes<typeof typeName> = {};
    if (pathParametersType) {
      types[`${typeName}PathParams`] = `export type ${typeName}PathParams = ${pathParametersType}`;
    }
    if (queryParametersType) {
      types[`${typeName}QueryParams`] = `export type ${typeName}QueryParams = ${queryParametersType}`;
    }
    if (requestBodyType) {
      types[`${typeName}RequestBody`] = `export type ${typeName}RequestBody = ${requestBodyType}`;
    }
    if (errorType) {
      types[`${typeName}ErrorType`] = `export type ${typeName}ErrorType = ${errorType}`;
    }
    if (responseType) {
      types[`${typeName}ResponseType`] = `export type ${typeName}ResponseType = ${responseType}`;
    }
    return types;
  }

  static generateMethodMetadata(
    operation: { operationId?: string; path: string; method: string } & Partial<Operation>,
    exportTypes: ExportedType[],
  ) {
    const { operationId, method, path: relPath } = operation;
    const httpMethod = method ? method.toLowerCase() : HttpMethod.GET;
    const normalizedPath = normalizeOperationId(relPath);
    // Operations without operationId are named by dtsgenerator after their path and method
    const id = operationId ? normalizeOperationId(operationId) : `${httpMethod}_${normalizedPath}`;
    const operationRef = operationId ? `#/paths/${id}` : `#/paths/${normalizedPath}/${httpMethod}`;
    // Parameters declared on the path item are shared by all of its operations
    const pathItemRef = `#/paths/${normalizedPath}`;
    const findParametersType = (name: "pathParameters" | "queryParameters") => {
      const types = lodash
        .uniq([`${operationRef}/${name}`, `${pathItemRef}/${name}`])
        .map((schemaRef) => lodash.find(exportTypes, { schemaRef })?.path)
        .filter(Boolean);
      return types.length ? types.join(" & ") : undefined;
    };

    const pathParametersType = findParametersType("pathParameters");
    const queryParametersType = findParametersType("queryParameters");
    const requestBodyType = lodash.find(exportTypes, {
      schemaRef: `${operationRef}/requestBody`,
    })?.path;
    const responseTypePaths = lodash
      .chain(exportTypes)
      .filter(({ schemaRef }) => schemaRef.startsWith(`${operationRef}/responses/2`))
      .map(({ path: responsePath }) => responsePath)
      .value();
    const errorTypePaths = lodash
      .chain(exportTypes)
      .filter(
        ({ schemaRef }) =>
          schemaRef.startsWith(`${operationRef}/responses/4`) || schemaRef.startsWith(`${operationRef}/responses/5`),
      )
      .map(({ path: errorPath }) => errorPath)
      .value();

    const responseType = !lodash.isEmpty(responseTypePaths) ? responseTypePaths.join(" | ") : "any";
    const errorType = !lodash.isEmpty(errorTypePaths) ? errorTypePaths.join(" | ") : "undefined";
    const queryParamsRequired = Array.isArray(operation.parameters)
      ? operation.parameters.some((p) => {
          return "in" in p && p.in === "query" && p.required === true;
        })
      : false;

    return {
      id,
      pathParametersType,
      queryParametersType,
      requestBodyType,
      errorType,
      responseType,
      path: adjustPathParamsFormat(relPath),
      method: method ? method.toUpperCase() : HttpMethod.GET,
      queryParamsRequired,
    };
  }

  static validateSchema(openapiDocument: Document) {
    // Validate refs before processing
    const errors: RefError[] = [];

    function validateRefs(obj: any, refPath = "") {
      if (!obj || typeof obj !== "object") {
        return;
      }

      // Check if current object has $ref
      if (obj.$ref && typeof obj.$ref === "string" && obj.$ref.endsWith("/")) {
        errors.push({
          path: refPath,
          ref: obj.$ref,
          message: `Invalid reference "${obj.$ref}" - reference path cannot end with '/'`,
        });
      }

      // Recursively check all object properties
      Object.entries(obj).forEach(([key, value]) => {
        const newPath = refPath ? `${refPath}.${key}` : key;
        validateRefs(value, newPath);
      });
    }

    validateRefs(openapiDocument);

    // If there are validation errors, throw them with details
    if (errors.length > 0) {
      const errorMessages = errors.map((err) => `Invalid reference at ${err.path}: ${err.message}`);
      throw new Error(`Schema validation failed. The following errors were found:\n${errorMessages.join("\n")}`);
    }
  }

  static async prepareSchema(openapiDocument: Document) {
    OpenapiRequestGenerator.validateSchema(openapiDocument);

    const rootSchema = await RefParser.bundle(openapiDocument);
    const schema = parseSchema(rootSchema as any);
    const generator = new DtsGenerator([schema]);
    const schemaTypes = await generator.generate();
    const exportedTypes = generator.getExports();

    return { schemaTypes, exportedTypes };
  }
}
