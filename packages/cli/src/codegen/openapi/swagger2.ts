import type { OpenAPIV3 } from "openapi-types";

import { HttpMethod } from "./http-methods.enum";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const asObject = (value: unknown): Json => (isObject(value) ? value : {});

const asStrings = (value: unknown): string[] | undefined => {
  return Array.isArray(value) && value.length > 0
    ? value.filter((item): item is string => typeof item === "string")
    : undefined;
};

const REF_PREFIXES: [from: string, to: string][] = [
  ["#/definitions/", "#/components/schemas/"],
  ["#/parameters/", "#/components/parameters/"],
  ["#/responses/", "#/components/responses/"],
];

const convertRef = (ref: string) => {
  const prefix = REF_PREFIXES.find(([from]) => ref.startsWith(from));
  return prefix ? `${prefix[1]}${ref.slice(prefix[0].length)}` : ref;
};

const extensions = (value: Json, except: string[] = []): Json => {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key.startsWith("x-") && !except.includes(key)));
};

/** Swagger's `type: file` is a binary string in OpenAPI 3 */
const convertFileType = (schema: Json): Json => {
  return schema.type === "file" ? { ...schema, type: "string", format: "binary" } : schema;
};

/**
 * Converts a schema tree: `$ref`s move to `#/components`, `x-nullable` becomes `nullable`, a string `discriminator`
 * becomes `{ propertyName }` and `type: file` a binary string.
 */
const convertSchema = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(convertSchema);
  }
  if (!isObject(schema)) {
    return schema;
  }

  const result: Json = {};
  Object.entries(schema).forEach(([key, value]) => {
    if (key === "$ref" && typeof value === "string") {
      result.$ref = convertRef(value);
    } else if (key === "x-nullable") {
      if (value === true) {
        result.nullable = true;
      }
    } else if (key === "discriminator" && typeof value === "string") {
      result.discriminator = { propertyName: value };
    } else if (key === "properties" && isObject(value)) {
      // Property names are names, not keywords, so only their schemas are converted
      result.properties = Object.fromEntries(Object.entries(value).map(([name, item]) => [name, convertSchema(item)]));
    } else {
      result[key] = convertSchema(value);
    }
  });
  return convertFileType(result);
};

const SIMPLE_SCHEMA_KEYS = [
  "type",
  "format",
  "enum",
  "default",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "maxItems",
  "minItems",
  "uniqueItems",
  "multipleOf",
];

/** The schema of a non-body parameter, header or array item, which Swagger writes on the object itself */
const convertSimpleSchema = (value: Json): Json => {
  const schema: Json = Object.fromEntries(
    SIMPLE_SCHEMA_KEYS.filter((key) => key in value).map((key) => [key, value[key]]),
  );
  if (isObject(value.items)) {
    schema.items = convertSimpleSchema(value.items);
  }
  if (value["x-nullable"] === true) {
    schema.nullable = true;
  }
  return convertFileType(schema);
};

/** `collectionFormat` as OpenAPI 3 `style` and `explode`, for the locations where they differ from the default */
const convertCollectionFormat = (parameter: Json): Json => {
  if (parameter.type !== "array") {
    return {};
  }
  switch (parameter.collectionFormat) {
    case "multi": {
      return { style: "form", explode: true };
    }
    case "ssv": {
      return { style: "spaceDelimited", explode: false };
    }
    case "pipes": {
      return { style: "pipeDelimited", explode: false };
    }
    default: {
      // `csv`, the Swagger default. Form fields become the request body, so they never get here
      return parameter.in === "query" ? { style: "form", explode: false } : {};
    }
  }
};

const convertParameter = (parameter: Json): Json => {
  if (typeof parameter.$ref === "string") {
    return { $ref: convertRef(parameter.$ref) };
  }
  const converted: Json = {
    name: parameter.name,
    in: parameter.in,
    ...(parameter.description !== undefined && { description: parameter.description }),
    ...(parameter.required !== undefined && { required: parameter.required }),
    ...(parameter.allowEmptyValue !== undefined && { allowEmptyValue: parameter.allowEmptyValue }),
    ...convertCollectionFormat(parameter),
    schema: convertSimpleSchema(parameter),
    // `x-nullable` describes the value, so it moves to the schema as `nullable`
    ...extensions(parameter, ["x-nullable"]),
  };
  return converted;
};

/** The body of an operation, from its `in: body` parameter or its `in: formData` parameters */
const convertRequestBody = (parameters: Json[], consumes: string[]): Json | undefined => {
  const body = parameters.find((parameter) => parameter.in === "body");
  if (body) {
    return {
      ...(body.description !== undefined && { description: body.description }),
      ...(body.required !== undefined && { required: body.required }),
      content: Object.fromEntries(consumes.map((type) => [type, { schema: convertSchema(body.schema) }])),
    };
  }

  const fields = parameters.filter((parameter) => parameter.in === "formData");
  if (fields.length === 0) {
    return undefined;
  }
  const hasFile = fields.some((field) => field.type === "file");
  const type =
    hasFile || consumes.includes("multipart/form-data") ? "multipart/form-data" : "application/x-www-form-urlencoded";
  const required = fields.filter((field) => field.required === true).map((field) => String(field.name));
  const schema: Json = {
    type: "object",
    properties: Object.fromEntries(
      fields.map((field) => [
        String(field.name),
        {
          ...convertSimpleSchema(field),
          ...(field.description !== undefined && { description: field.description }),
        },
      ]),
    ),
    ...(required.length > 0 ? { required } : {}),
  };
  return { ...(required.length > 0 ? { required: true } : {}), content: { [type]: { schema } } };
};

const convertResponse = (response: unknown, produces: string[]): Json => {
  const value = asObject(response);
  if (typeof value.$ref === "string") {
    return { $ref: convertRef(value.$ref) };
  }

  const examples = asObject(value.examples);
  const headers = Object.entries(asObject(value.headers));
  return {
    description: value.description ?? "",
    ...(headers.length > 0
      ? {
          headers: Object.fromEntries(
            headers.map(([name, header]) => {
              const item = asObject(header);
              return [
                name,
                {
                  ...(item.description !== undefined && { description: item.description }),
                  schema: convertSimpleSchema(item),
                },
              ];
            }),
          ),
        }
      : {}),
    ...(value.schema !== undefined && {
      content: Object.fromEntries(
        produces.map((type) => [
          type,
          { schema: convertSchema(value.schema), ...(type in examples && { example: examples[type] }) },
        ]),
      ),
    }),
    ...extensions(value),
  };
};

const OAUTH_FLOWS: Record<string, string> = {
  implicit: "implicit",
  password: "password",
  application: "clientCredentials",
  accessCode: "authorizationCode",
};

const convertSecurityScheme = (scheme: unknown): Json => {
  const value = asObject(scheme);
  const description = value.description !== undefined ? { description: value.description } : {};
  switch (value.type) {
    case "basic": {
      return { type: "http", scheme: "basic", ...description };
    }
    case "apiKey": {
      return { type: "apiKey", name: value.name, in: value.in, ...description };
    }
    case "oauth2": {
      const flow = OAUTH_FLOWS[String(value.flow)] ?? "implicit";
      return {
        type: "oauth2",
        flows: {
          [flow]: {
            ...(value.authorizationUrl !== undefined && { authorizationUrl: value.authorizationUrl }),
            ...(value.tokenUrl !== undefined && { tokenUrl: value.tokenUrl }),
            scopes: value.scopes ?? {},
          },
        },
        ...description,
      };
    }
    default: {
      return value;
    }
  }
};

const OPERATION_KEYS = ["tags", "summary", "description", "externalDocs", "operationId", "deprecated", "security"];

const mapValues = (value: unknown, map: (item: unknown) => unknown) => {
  return Object.fromEntries(Object.entries(asObject(value)).map(([key, item]) => [key, map(item)]));
};

/**
 * Converts a Swagger 2.0 document to OpenAPI 3.0, so it goes through the same generator as an OpenAPI document.
 *
 * - `definitions`, `parameters`, `responses` and `securityDefinitions` move to `components`, and every `$ref` follows.
 * - An `in: body` parameter becomes the request body, in every media type of `consumes`. `in: formData` parameters
 *   become one object schema, sent as `multipart/form-data` when one of them is a file or `consumes` lists it.
 * - Response schemas are written for every media type of `produces`. Both default to `application/json`.
 * - `host`, `basePath` and `schemes` become `servers`.
 * - `x-nullable` becomes `nullable`, and `type: file` a binary string.
 */
export const convertSwagger2 = (swagger: Json): OpenAPIV3.Document => {
  const consumes = asStrings(swagger.consumes) ?? ["application/json"];
  const produces = asStrings(swagger.produces) ?? ["application/json"];
  const sharedParameters = asObject(swagger.parameters);

  // Shared parameters are resolved to read where they go, a body cannot stay a parameter in OpenAPI 3
  const resolveParameter = (parameter: unknown): Json => {
    const value = asObject(parameter);
    if (typeof value.$ref === "string" && value.$ref.startsWith("#/parameters/")) {
      return asObject(sharedParameters[value.$ref.slice("#/parameters/".length)]);
    }
    return value;
  };
  const isBodyParameter = (parameter: unknown) => {
    const { in: location } = resolveParameter(parameter);
    return location === "body" || location === "formData";
  };
  const parameterId = (parameter: unknown) => {
    const value = resolveParameter(parameter);
    return `${String(value.in)}:${String(value.name)}`;
  };

  const paths = mapValues(swagger.paths, (pathItem) => {
    const item = asObject(pathItem);
    const pathParameters = Array.isArray(item.parameters) ? item.parameters : [];
    const converted: Json = {
      ...(item.summary !== undefined && { summary: item.summary }),
      ...(item.description !== undefined && { description: item.description }),
      ...extensions(item),
    };

    const sharedNonBody = pathParameters.filter((parameter) => !isBodyParameter(parameter));
    if (sharedNonBody.length > 0) {
      converted.parameters = sharedNonBody.map((parameter) => convertParameter(asObject(parameter)));
    }

    Object.values(HttpMethod).forEach((method) => {
      const operation = item[method];
      if (!isObject(operation)) {
        return;
      }
      const operationParameters = Array.isArray(operation.parameters) ? operation.parameters : [];
      const operationIds = new Set(operationParameters.map(parameterId));
      // Body parameters of the path item apply to every operation that does not declare its own
      const bodyParameters = [
        ...pathParameters.filter(
          (parameter) => isBodyParameter(parameter) && !operationIds.has(parameterId(parameter)),
        ),
        ...operationParameters.filter(isBodyParameter),
      ].map(resolveParameter);
      const parameters = operationParameters.filter((parameter) => !isBodyParameter(parameter));
      const requestBody = convertRequestBody(bodyParameters, asStrings(operation.consumes) ?? consumes);
      const operationProduces = asStrings(operation.produces) ?? produces;

      converted[method] = {
        ...Object.fromEntries(OPERATION_KEYS.filter((key) => key in operation).map((key) => [key, operation[key]])),
        ...(parameters.length > 0
          ? { parameters: parameters.map((parameter) => convertParameter(asObject(parameter))) }
          : {}),
        ...(requestBody && { requestBody }),
        responses: mapValues(operation.responses, (response) => convertResponse(response, operationProduces)),
        ...extensions(operation),
      };
    });
    return converted;
  });

  const host = typeof swagger.host === "string" ? swagger.host : undefined;
  const basePath = typeof swagger.basePath === "string" ? swagger.basePath : "";
  const schemes = asStrings(swagger.schemes) ?? ["https"];
  let servers: { url: string }[] | undefined;
  if (host) {
    servers = schemes.map((scheme) => ({ url: `${scheme}://${host}${basePath}` }));
  } else if (basePath) {
    servers = [{ url: basePath }];
  }

  const components: Json = {
    schemas: mapValues(swagger.definitions, convertSchema),
    parameters: Object.fromEntries(
      Object.entries(sharedParameters)
        .filter(([, parameter]) => !isBodyParameter(parameter))
        .map(([name, parameter]) => [name, convertParameter(asObject(parameter))]),
    ),
    responses: mapValues(swagger.responses, (response) => convertResponse(response, produces)),
    securitySchemes: mapValues(swagger.securityDefinitions, convertSecurityScheme),
  };

  const document: Json = {
    openapi: "3.0.3",
    info: swagger.info,
    ...(servers && { servers }),
    ...(swagger.tags !== undefined && { tags: swagger.tags }),
    ...(swagger.security !== undefined && { security: swagger.security }),
    ...(swagger.externalDocs !== undefined && { externalDocs: swagger.externalDocs }),
    paths,
    components: Object.fromEntries(
      Object.entries(components).filter(([, value]) => Object.keys(asObject(value)).length),
    ),
    ...extensions(swagger),
  };
  // Built from a Swagger 2.0 document key by key, in the shape of OpenAPI 3.0
  return document as unknown as OpenAPIV3.Document;
};
