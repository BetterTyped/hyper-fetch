import type { OpenAPIV3 } from "openapi-types";
import * as prettier from "prettier";

import type { Document } from "../../openapi/openapi.types";
import { createTypeBaseName } from "../../openapi/utils";
import type { Schema } from "../json-schema";
import { getType, isSchema } from "../json-schema";
import type { EmitterOperation } from "../operations";
import { getEmitterOperations, getMediaType } from "../operations";
import { emitSchemas } from "../schema/schema";

/** What the config sets for one generated collection. Explicit values win over everything the emitter reads. */
export type CollectionOverrides = {
  /** The row field that is the key */
  key?: string;
  /** The row field that grows with every change on the server, the collection's `version` */
  version?: string;
  /** The list loader, or `false` to leave it out */
  list?:
    | false
    | {
        /** Where the rows are in the list response, as a dot path such as `data.items` */
        rows?: string;
        /** Where the next page's cursor is in the list response, as a dot path such as `meta.next` */
        cursor?: string;
        /** The query param the cursor is sent in */
        cursorParam?: string;
        /** Query params sent as `eq` filters, instead of the ones read from the document */
        where?: string[];
      };
};

/** The `collections` config of an SDK entry */
export type ResourceCollectionsConfig = {
  /**
   * Validates rows with generated schemas, written to `<name>.schemas.ts`. `false` types them with `rowType<T>()`
   * instead: no runtime checks and a smaller output.
   * @default true
   */
  validate?: boolean;
  /** What the schema does not tell about each collection, by collection name */
  resources?: Record<string, CollectionOverrides>;
};

export type EmitCollectionsOptions = {
  /** The document the SDK was generated from, with every `$ref` resolved */
  document: Document;
  /** The module the SDK is imported from, as in `./petstore.sdk` */
  sdkImport: string;
  /** The module the generated schemas are imported from, as in `./petstore.schemas` */
  schemasImport: string;
  collections?: ResourceCollectionsConfig;
};

export type EmitCollectionsResult = {
  /** The code of `<name>.db.ts` */
  code: string;
  /** The code of `<name>.schemas.ts`, when the collections validate rows and there is at least one */
  schemas?: string;
  /** Why a resource got no collection, or a part of one, one line each */
  skipped: string[];
};

/** A resource found in the document: a path whose `GET P/{param}` returns an object */
type Resource = {
  name: string;
  /** The SDK keys of `P`, as in `["store", "order"]` */
  keys: string[];
  /** `$petId` */
  item: string;
  /** `GET P/{param}` */
  read: EmitterOperation;
  row: Schema;
};

const PRETTIER_OPTIONS: prettier.Options = {
  printWidth: 120,
  trailingComma: "all",
  arrowParens: "always",
  parser: "typescript",
};

/** The schema of an operation's first 2xx response that has one */
const getSuccessSchema = ({ operation }: EmitterOperation): Schema | undefined => {
  return Object.entries(operation.responses ?? {})
    .filter(([code]) => /^2(\d\d|XX)$/i.test(code))
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([, response]) => getMediaType((response as OpenAPIV3.ResponseObject).content)?.schema)
    .find(isSchema);
};

/** The fields of an object schema, with the fields of its `allOf` parts */
const getFields = (schema: Schema): { properties: Record<string, Schema>; required: string[] } => {
  const parts = Array.isArray(schema.allOf) ? schema.allOf.filter(isSchema).map(getFields) : [];
  const own = isSchema(schema.properties) ? schema.properties : {};
  return {
    properties: Object.assign(
      {},
      ...parts.map((part) => part.properties),
      Object.fromEntries(Object.entries(own).filter((entry): entry is [string, Schema] => isSchema(entry[1]))),
    ),
    required: [...parts.flatMap((part) => part.required), ...(Array.isArray(schema.required) ? schema.required : [])],
  };
};

const isObject = (schema: Schema): boolean => {
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return schema.allOf.every((part) => isSchema(part) && isObject(part));
  }
  return getType(schema) === "object";
};

/** Whether two dereferenced schemas are the same: one object, or equal in every part but their `$id` */
const isSameSchema = (left: unknown, right: unknown, seen = new Set<unknown>()): boolean => {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => isSameSchema(item, right[index], seen));
  }
  if (!isSchema(left) || !isSchema(right)) {
    return false;
  }
  // A schema that contains itself is compared once, its repeats are the same as far as they go
  if (seen.has(left)) {
    return true;
  }
  seen.add(left);
  // The SDK generator names response schemas with `$id`, which says where a schema is, not what it is
  const keys = Object.keys(left).filter((key) => key !== "$id");
  return (
    keys.length === Object.keys(right).filter((key) => key !== "$id").length &&
    keys.every((key) => key in right && isSameSchema(left[key], right[key], seen))
  );
};

/** `{` param `}` of the last segment of a path, or undefined when it is not a param */
const getLastParam = (path: string) => /\/\{([^/{}]+)\}$/.exec(path)?.[1];

/** Code that reads a dot path from `response`: `response.meta?.next` */
const readPath = (dotPath: string, optional: boolean) => {
  return dotPath
    .split(".")
    .map((segment, index) => {
      const access = /^[A-Za-z_$][\w$]*$/.test(segment) ? `.${segment}` : `[${JSON.stringify(segment)}]`;
      if (!optional || index === 0) {
        return access;
      }
      return access.startsWith(".") ? `?${access}` : `?.${access}`;
    })
    .reduce((code, access) => `${code}${access}`, "response");
};

const STRING_OR_NUMBER = new Set(["string", "integer", "number"]);

/**
 * The row field that is the key: the config's, the `x-hyperfetch-key` of the operation or the row schema, the field
 * named like the path param, or `id` when the param names an id (`petId`, `id`). Only string and number fields can be
 * keys.
 */
const findKey = (resource: Resource, override: string | undefined): { key?: string; reason?: string } => {
  const { properties } = getFields(resource.row);
  const isKeyField = (name: string) => {
    const type = properties[name] ? getType(properties[name]) : undefined;
    return type !== undefined && STRING_OR_NUMBER.has(type);
  };
  const operation: Record<string, unknown> = resource.read.operation;
  const extension = operation["x-hyperfetch-key"] ?? resource.row["x-hyperfetch-key"];
  const explicit = override ?? (typeof extension === "string" ? extension : undefined);

  if (explicit !== undefined) {
    return isKeyField(explicit)
      ? { key: explicit }
      : { reason: `"${explicit}" is not a string or number field of the row` };
  }

  const param = resource.item.slice(1);
  const candidates = [param, ...(/id$/i.test(param) && param !== "id" ? ["id"] : [])];
  const key = candidates.find(isKeyField);
  return key ? { key } : { reason: `no key, the row has no string or number field "${candidates.join('" or "')}"` };
};

/** Lists every resource of the document, named after the last static segment of its path */
const findResources = (operations: EmitterOperation[], skipped: string[]) => {
  const resources: Resource[] = [];
  const names = new Set<string>();

  operations
    .filter(({ method, path }) => method === "get" && getLastParam(path))
    .forEach((read) => {
      const row = getSuccessSchema(read);
      const keys = read.keys.slice(0, -2);
      if (!row || !isObject(row)) {
        skipped.push(`GET ${read.path}: ${row ? "the response is not an object" : "the response has no schema"}`);
        return;
      }
      const staticKeys = keys.filter((key) => !key.startsWith("$"));
      if (staticKeys.length === 0) {
        skipped.push(`GET ${read.path}: the resource has no path segment to name it after`);
        return;
      }
      const short = staticKeys.at(-1)!;
      const long = staticKeys.map((key, index) => (index ? key[0].toUpperCase() + key.slice(1) : key)).join("");
      const name = [short, long].find((candidate) => !names.has(candidate));
      if (!name) {
        skipped.push(`GET ${read.path}: another resource has the name "${long}"`);
        return;
      }
      names.add(name);
      resources.push({ name, keys, item: read.keys.at(-2)!, read, row });
    });

  return resources;
};

/** The `list` option of a resource, from its `GET P` and the config */
const getList = ({
  resource,
  list,
  override,
  skipped,
}: {
  resource: Resource;
  list: EmitterOperation | undefined;
  override: CollectionOverrides["list"];
  skipped: string[];
}): string => {
  if (override === false || !list) {
    return "false";
  }
  const listSchema = getSuccessSchema(list);
  const { properties } = getFields(resource.row);
  const options: string[] = [];

  if (override?.rows) {
    options.push(`rows: (response) => ${readPath(override.rows, false)}`);
  } else if (listSchema && getType(listSchema) === "array" && isSameSchema(listSchema.items, resource.row)) {
    // The response is the list of rows, `.resource()` reads it as it is
  } else {
    const wrapped = listSchema
      ? Object.entries(getFields(listSchema).properties).filter(
          ([, field]) => getType(field) === "array" && isSameSchema(field.items, resource.row),
        )
      : [];
    if (wrapped.length !== 1) {
      skipped.push(
        `${resource.name}: no list, GET ${list.path} does not return rows of GET ${resource.read.path}. ` +
          `Declare the collection of its rows by hand, or set collections.resources.${resource.name}.list.rows`,
      );
      return "false";
    }
    options.push(`rows: (response) => ${readPath(wrapped[0][0], false)}`);
  }

  const where =
    override?.where ??
    list.parameters
      .filter(({ in: location, name }) => location === "query" && properties[name])
      .filter(({ name, schema }) => isSchema(schema) && getType(schema) === getType(properties[name]))
      .map(({ name }) => name);
  if (where.length > 0) {
    options.push(`where: ${JSON.stringify(where)}`);
  }
  if (override?.cursor) {
    options.push(`cursor: (response) => ${readPath(override.cursor, true)}`);
  }
  if (override?.cursorParam) {
    options.push(`page: (cursor) => ({ queryParams: { ${JSON.stringify(override.cursorParam)}: cursor } })`);
  }
  // A list without options is the default `.resource()` derives, so it is left out
  return options.length > 0 ? `{ ${options.join(", ")} }` : "";
};

/** `posts` to `postsSchema`, an identifier no other schema of the file has */
const getSchemaName = (collectionName: string, taken: Set<string>) => {
  const base = `${collectionName.replaceAll(/[^\w$]/g, "_").replace(/^(?=\d)/, "_")}Schema`;
  let name = base;
  for (let index = 2; taken.has(name); index += 1) {
    name = `${base}${index}`;
  }
  return name;
};

/**
 * Writes the code of `<name>.db.ts`: `createCollections(sdk)`, a collection for every resource of the document, built
 * with `.resource()`. Rows are checked by the generated schemas of `<name>.schemas.ts`, or typed with `rowType<T>()`
 * when `validate` is false. A resource is a path whose `GET P/{param}` returns an object. Its
 * `GET P` becomes the list when it returns the same rows, `POST P` inserts, `PATCH` or `PUT P/{param}` updates and
 * `DELETE P/{param}` deletes. What cannot be read from the document comes from `collections`, and every resource or
 * list left out is listed in `skipped` with the reason.
 */
export const emitCollections = async ({
  document,
  sdkImport,
  schemasImport,
  collections: { validate = true, resources = {} } = {},
}: EmitCollectionsOptions): Promise<EmitCollectionsResult> => {
  const skipped: string[] = [];
  const operations = getEmitterOperations(document);
  const find = (keys: string[]) => operations.find((operation) => operation.sdkPath === keys.join("."));
  const rowTypes: string[] = [];
  const schemas: { name: string; schema: Schema; type: string }[] = [];

  const entries = findResources(operations, skipped).flatMap((resource) => {
    const override = resources[resource.name] ?? {};
    const { key, reason } = findKey(resource, override.key);
    if (!key) {
      skipped.push(`${resource.name}: ${reason}. Set collections.resources.${resource.name}.key`);
      return [];
    }

    const itemKeys = [...resource.keys, resource.item];
    const insert = find([...resource.keys, "$post"]);
    const update = find([...itemKeys, "$patch"]) ?? find([...itemKeys, "$put"]);
    const { required } = getFields(resource.row);
    const list = getList({ resource, list: find([...resource.keys, "$get"]), override: override.list, skipped });
    const options = [`item: ${JSON.stringify(resource.item)}`, ...(list ? [`list: ${list}`] : [])];

    // A write whose response is not the row is confirmed by loading the row again
    const insertSchema = insert && getSuccessSchema(insert);
    if (insert && !isSameSchema(insertSchema, resource.row)) {
      options.push(`insert: { onSuccess: "refetch" }`);
    }
    if (update) {
      const updateSchema = getSuccessSchema(update);
      const fits = isSameSchema(updateSchema, resource.row) && required.includes(key);
      const method = update.method === "put" ? `method: "$put"` : undefined;
      const onSuccess = fits ? undefined : `onSuccess: "refetch"`;
      if (method || onSuccess) {
        options.push(`update: { ${[method, onSuccess].filter(Boolean).join(", ")} }`);
      }
    }

    const rowType = `${createTypeBaseName(resource.read.id)}ResponseType`;
    rowTypes.push(rowType);
    let rows = `rowType<${rowType}>()`;
    if (validate) {
      rows = getSchemaName(resource.name, new Set(schemas.map(({ name }) => name)));
      schemas.push({ name: rows, schema: resource.row, type: rowType });
    }
    const collectionOptions = [`key: ${JSON.stringify(key)}`];
    if (override.version) {
      collectionOptions.push(`version: ${JSON.stringify(override.version)}`);
    }
    const node = `sdk${resource.keys.map((name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`)).join("")}`;

    return [
      `  ${JSON.stringify(resource.name)}: collection(${rows}, { ${collectionOptions.join(", ")} }).resource(${node}, {
    ${options.join(",\n    ")},
  }),`,
    ];
  });

  const typeImports = validate ? ["SdkSchema"] : [...new Set(rowTypes), "SdkSchema"];
  const schemaImport =
    schemas.length > 0
      ? `import { ${schemas.map(({ name }) => name).join(", ")} } from ${JSON.stringify(schemasImport)};`
      : "";
  const code = `// Generated by @hyper-fetch/cli from the API schema. Changes are overwritten when the SDK is generated again.
import type { SdkInstance } from "@hyper-fetch/core";
import { ${validate ? "collection" : "collection, rowType"} } from "@hyper-fetch/db";

import type { ${typeImports.join(", ")} } from ${JSON.stringify(sdkImport)};
${schemaImport}

/**
 * Creates a collection for every resource of the API, built with \`.resource()\` on the SDK. Pass them to \`createDb\`.
 *
 * @example
 * const db = createDb(createCollections(sdk));
 */
export const createCollections = (sdk: SdkInstance<SdkSchema>) => ({
${entries.join("\n")}
});
`;

  const result: EmitCollectionsResult = { code: await prettier.format(code, PRETTIER_OPTIONS), skipped };
  if (schemas.length > 0) {
    // The input is the row: `.resource()` inserts complete rows, so the insert type is the row type
    result.schemas = await emitSchemas({
      imports: [
        `import type { ${[...new Set(schemas.map(({ type }) => type))].join(", ")} } from ${JSON.stringify(sdkImport)};`,
      ],
      schemas: schemas.map(({ name, schema, type }) => ({ name, schema, input: type, output: type })),
    });
  }
  return result;
};
