import type { OpenAPIV3 } from "openapi-types";
import * as prettier from "prettier";

import type { Document } from "../../openapi/openapi.types";
import type { EmitterOperation } from "../operations";
import { getEmitterOperations, getMediaType, getSdkSchemaType } from "../operations";
import { createMockValue, createRandom } from "./mock-value";

export type EmitMocksOptions = {
  /** The document the SDK was generated from, with every `$ref` resolved */
  document: Document;
  /** The module the SDK is imported from, as in `./petstore.sdk` */
  sdkImport: string;
};

type MockResponse = {
  /** The response status the mock answers with */
  status: number;
  /** The response data or error */
  value: unknown;
  /** False for a response without a body, such as a 204, whose data is `null` */
  hasBody: boolean;
};

/** `200` for `"200"`, `400` for `"4XX"` */
const toStatus = (code: string) => Number(code.replace(/XX$/i, "00"));

/** A documented example of a response: its media type's `example`, or the first of its `examples` */
const getMediaExample = (media: OpenAPIV3.MediaTypeObject | undefined): { value: unknown } | undefined => {
  if (media?.example !== undefined) {
    return { value: media.example };
  }
  const example = Object.values(media?.examples ?? {}).find(
    (item): item is OpenAPIV3.ExampleObject => typeof item === "object" && item !== null && "value" in item,
  );
  return example ? { value: example.value } : undefined;
};

/** The value of a response: its documented example, else one generated from its schema with the seed */
const getResponseValue = (response: OpenAPIV3.ResponseObject | undefined, seed: string) => {
  const media = getMediaType(response?.content);
  const example = getMediaExample(media);
  if (example) {
    return example.value;
  }
  return media?.schema ? createMockValue(media.schema, createRandom(seed)) : null;
};

const getResponses = ({ operation }: EmitterOperation) => {
  return Object.entries(operation.responses ?? {}).filter(
    (entry): entry is [string, OpenAPIV3.ResponseObject] => typeof entry[1] === "object" && entry[1] !== null,
  );
};

const hasBody = (response: OpenAPIV3.ResponseObject | undefined) => {
  const media = getMediaType(response?.content);
  return !!media && (media.schema !== undefined || getMediaExample(media) !== undefined);
};

/**
 * The success mock of an operation: its first 2xx response with a body, else its first 2xx response, else its
 * `default` response as a 200. An operation that documents no success answers 200 with `null`.
 */
const getSuccessMock = (operation: EmitterOperation): MockResponse => {
  const responses = getResponses(operation);
  const success = responses
    .filter(([code]) => /^2(\d\d|XX)$/i.test(code))
    .toSorted(([left], [right]) => toStatus(left) - toStatus(right));
  const [code, response] = success.find(([, item]) => hasBody(item)) ??
    success[0] ??
    responses.find(([name]) => name === "default") ?? ["200", undefined];
  const status = code === "default" ? 200 : toStatus(code);

  return { status, value: getResponseValue(response, operation.id), hasBody: hasBody(response) };
};

/** One mock for each documented 4xx and 5xx status of an operation that has a schema */
const getErrorMocks = (operation: EmitterOperation): MockResponse[] => {
  return getResponses(operation)
    .filter(([code, response]) => /^[45](\d\d|XX)$/i.test(code) && getMediaType(response.content)?.schema)
    .map(([code, response]) => ({
      status: toStatus(code),
      value: getResponseValue(response, `${operation.id}:${code}`),
      hasBody: true,
    }))
    .toSorted((left, right) => left.status - right.status);
};

const PRETTIER_OPTIONS: prettier.Options = {
  printWidth: 120,
  trailingComma: "all",
  arrowParens: "always",
  parser: "typescript",
};

/** Writes a JSON value as code. Every string and key is a JSON string, so nothing from the schema becomes code. */
const printJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(printJson).join(", ")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const fields = Object.entries(value).map(([name, field]) => {
      // `__proto__: value` in an object literal sets the prototype, a computed key defines the field
      const printedName = name === "__proto__" ? `["__proto__"]` : JSON.stringify(name);
      return `${printedName}: ${printJson(field)}`;
    });
    return `{ ${fields.join(", ")} }`;
  }
  return JSON.stringify(value);
};

/**
 * A mock value as code. Values from YAML can hold dates and other objects, so the value goes through JSON first, the
 * way a server would send it.
 */
// oxlint-disable-next-line unicorn/prefer-structured-clone -- a clone would keep the dates JSON turns into strings
const literal = (value: unknown) => printJson(JSON.parse(JSON.stringify(value ?? null)));

/**
 * Writes the code of `<name>.mocks.ts`: `mockData`, `mockErrors` and `createMocks`, built on the SDK's `$configure`
 * and `setMock`, and `mocks`, the configuration map with every operation answering its success mock.
 *
 * Values are literals in the file. They come from the document's examples first, and are generated with a seed taken
 * from the operation id where there are none, so the same document always gives the same file.
 */
export const emitMocks = async ({ document, sdkImport }: EmitMocksOptions): Promise<string> => {
  const operations = getEmitterOperations(document).map((operation) => ({
    operation,
    success: getSuccessMock(operation),
    errors: getErrorMocks(operation),
  }));
  const withErrors = operations.filter(({ errors }) => errors.length);

  const key = (operation: EmitterOperation) => JSON.stringify(operation.sdkPath);
  const type = (helper: string, operation: EmitterOperation) => `${helper}<${getSdkSchemaType(operation.keys)}>`;

  const code = `// Generated by @hyper-fetch/cli from the API schema. Changes are overwritten when the SDK is generated again.
import type {
  ExtractLocalErrorType,
  ExtractResponseType,
  MockerConfigType,
  RequestInstance,
  SdkConfigurationMap,
} from "@hyper-fetch/core";

import type { SdkSchema } from ${JSON.stringify(sdkImport)};

/** The response data of each operation's success mock, by SDK path */
export type MockData = {
${operations
  .map(({ operation, success }) => {
    // The SDK types a response without a body as an empty object, its mock answers with null
    return `  ${key(operation)}: ${success.hasBody ? type("ExtractResponseType", operation) : "null"};`;
  })
  .join("\n")}
};

/** The error of each documented error status that has a schema, by SDK path and status */
export type MockErrors = {
${withErrors
  .map(
    ({ operation, errors }) =>
      `  ${key(operation)}: { ${errors
        .map(({ status }) => `${status}: ${type("ExtractLocalErrorType", operation)}`)
        .join("; ")} };`,
  )
  .join("\n")}
};

/** The operations to answer with an error, and the status of the error */
export type MockErrorStatuses = { [Path in keyof MockErrors]?: keyof MockErrors[Path] };

/** Delays of every mock, so loading states can be seen */
export type CreateMocksOptions = Pick<MockerConfigType, "requestTime" | "responseTime">;

/** The data each success mock returns, by SDK path. Specs can assert against the same objects. */
export const mockData: MockData = {
${operations.map(({ operation, success }) => `  ${key(operation)}: ${literal(success.value)},`).join("\n")}
};

/** The error each error mock returns, by SDK path and status */
export const mockErrors: MockErrors = {
${withErrors
  .map(
    ({ operation, errors }) =>
      `  ${key(operation)}: { ${errors.map(({ status, value }) => `${status}: ${literal(value)}`).join(", ")} },`,
  )
  .join("\n")}
};

/** The status each success mock answers with */
const mockStatus: Record<keyof MockData, number> = {
${operations.map(({ operation, success }) => `  ${key(operation)}: ${success.status},`).join("\n")}
};

/**
 * Creates an SDK configuration map that mocks every operation with \`setMock\`. Operations listed in \`errors\` answer
 * with that documented error status, the others with their success mock.
 *
 * @example
 * const sdk = createSdk(client).$configure(createMocks({}, { responseTime: 300 }));
 */
export const createMocks = (
  errors: MockErrorStatuses = {},
  options: CreateMocksOptions = {},
): SdkConfigurationMap<SdkSchema> => {
  const errorStatuses: Partial<Record<string, number>> = errors;
  const errorValues: Partial<Record<string, Partial<Record<number, unknown>>>> = mockErrors;
  const configuration: SdkConfigurationMap<SdkSchema> = {};

  (Object.keys(mockData) as (keyof MockData)[]).forEach((path) => {
    const status = errorStatuses[path];
    const response =
      status === undefined
        ? { data: mockData[path], status: mockStatus[path] }
        : { error: errorValues[path]?.[status], status };
    configuration[path] = (request: RequestInstance) => request.setMock(() => response, options);
  });

  return configuration;
};

/**
 * An SDK configuration map that answers every operation with its success mock.
 *
 * @example
 * const sdk = createSdk(client).$configure(mocks);
 */
export const mocks = createMocks();
`;

  return prettier.format(code, PRETTIER_OPTIONS);
};
