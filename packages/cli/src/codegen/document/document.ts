import { createClient } from "@hyper-fetch/core";
import * as fs from "fs-extra";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";

import { checkIntegrity } from "../../registry/integrity";
import { convertSwagger2 } from "../openapi/swagger2";
import { isUrl } from "../openapi/utils";
import type { ReadDocument, SchemaSource } from "./document.types";

const YAML_EXTENSIONS = new Set([".yaml", ".yml"]);

/**
 * How long a schema download may take, body included. Public API documents run to megabytes, which the request
 * default of 5 seconds does not cover on a slow or busy connection.
 */
export const SCHEMA_DOWNLOAD_TIMEOUT = 120_000;

/**
 * Parses the text of a schema. Files named `.yaml` or `.yml` are YAML, anything else is JSON when it starts like JSON
 * and YAML otherwise, so a URL without an extension works in both formats.
 */
export const parseSchemaText = (text: string, source: string): unknown => {
  const pathname = isUrl(source) ? new URL(source).pathname : source;
  const isYamlFile = YAML_EXTENSIONS.has(path.extname(pathname).toLowerCase());
  const trimmed = text.trim();

  if (!isYamlFile && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
    return JSON.parse(trimmed);
  }
  return parseYaml(trimmed);
};

/** Parses the text of a schema after checking it against `integrity`, when one is given */
const parseCheckedText = (text: string, source: string, integrity: string | undefined) => {
  if (integrity) {
    checkIntegrity({ text, integrity, source });
  }
  return parseSchemaText(text, source);
};

/**
 * Reads a schema from a URL or from a path relative to `cwd`, in JSON or YAML. A server that cannot be reached, an error
 * response, an empty answer and text that does not match `integrity` throw.
 */
export const loadSchema = async ({ source, cwd, headers, integrity }: SchemaSource): Promise<unknown> => {
  if (!isUrl(source)) {
    return parseCheckedText(fs.readFileSync(path.resolve(cwd, source), "utf8"), source, integrity);
  }

  // The fetch adapter rejects with `TypeError("fetch failed")`, the network error code is on its `cause`
  const client = createClient<{ error: { message: string; cause?: { code?: string } } }>({ url: source });
  const request = client.createRequest<{ response: string }>()({
    endpoint: "",
    options: { responseType: "text", timeout: SCHEMA_DOWNLOAD_TIMEOUT },
  });
  const { data, error } = await (headers ? request.setHeaders(headers) : request).send();

  if (data) {
    return parseCheckedText(data, source, integrity);
  }
  if (error?.cause?.code === "ECONNREFUSED") {
    throw new Error(`Cannot reach the server: ${source}`);
  }
  throw error || new Error("Failed to fetch schema");
};

/**
 * Tells which format a parsed schema is in and brings it to OpenAPI 3, the one document the emitters read. Swagger 2.0
 * is converted, OpenAPI 3.x is returned as it is.
 */
export const readDocument = (schema: unknown, source: string): ReadDocument => {
  const value = typeof schema === "object" && schema !== null ? (schema as Record<string, unknown>) : {};

  if (typeof value.openapi === "string" && value.openapi.startsWith("3.")) {
    return { format: "openapi", document: value as ReadDocument["document"] };
  }
  if (value.swagger === "2.0") {
    return { format: "swagger", document: convertSwagger2(value) };
  }
  if ("asyncapi" in value) {
    throw new Error(`${source} is an AsyncAPI document, which the generator does not read yet.`);
  }
  throw new Error(`${source} is not an OpenAPI 3 or Swagger 2.0 document: it has no "openapi" or "swagger" field.`);
};

/** Loads a schema and reads it into an OpenAPI 3 document */
export const loadDocument = async (options: SchemaSource): Promise<ReadDocument> => {
  return readDocument(await loadSchema(options), options.source);
};
