import * as prettier from "prettier";

import type { Schema } from "../json-schema";
import { getTypes, isSchema } from "../json-schema";

/** One schema to write */
export type SchemaDefinition = {
  /** The name of the exported schema, as in `petSchema` */
  name: string;
  /** The JSON Schema of the values, with every `$ref` resolved. Circular schemas may point back at themselves. */
  schema: unknown;
  /** The type the schema accepts, as TypeScript: the insert type of a collection */
  input: string;
  /** The type the schema gives, as TypeScript: the row type of a collection */
  output: string;
};

export type EmitSchemasOptions = {
  /** The schemas to write, in order */
  schemas: SchemaDefinition[];
  /** Lines written after the header, such as the imports of the types `input` and `output` name */
  imports?: string[];
};

const PRETTIER_OPTIONS: prettier.Options = {
  printWidth: 120,
  trailingComma: "all",
  arrowParens: "always",
  parser: "typescript",
};

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** The check of each JSON Schema type: a condition that holds for a matching value, and the issue when it does not */
const TYPES: Record<string, { test: string; message: string }> = {
  string: { test: 'typeof value === "string"', message: "Expected a string" },
  number: { test: 'typeof value === "number"', message: "Expected a number" },
  integer: { test: "Number.isInteger(value)", message: "Expected an integer" },
  boolean: { test: 'typeof value === "boolean"', message: "Expected a boolean" },
  array: { test: "Array.isArray(value)", message: "Expected an array" },
  object: { test: "isRecord(value)", message: "Expected an object" },
  null: { test: "value === null", message: "Expected null" },
};

/**
 * The string formats checked, each with a pattern that runs in linear time. Other formats are not checked, so a value
 * the server accepts is never rejected for a format the patterns cannot tell.
 */
const FORMATS: Record<string, { name: string; pattern: RegExp; message: string }> = {
  email: { name: "emailFormat", pattern: /^[^\s@]+@[^\s@]+$/, message: "Expected an email address" },
  "idn-email": { name: "emailFormat", pattern: /^[^\s@]+@[^\s@]+$/, message: "Expected an email address" },
  uuid: {
    name: "uuidFormat",
    pattern: /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i,
    message: "Expected a UUID",
  },
  date: { name: "dateFormat", pattern: /^\d{4}-\d{2}-\d{2}$/, message: "Expected a date" },
  "date-time": {
    name: "dateTimeFormat",
    pattern: /^\d{4}-\d{2}-\d{2}[ Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/,
    message: "Expected a date-time",
  },
  time: {
    name: "timeFormat",
    pattern: /^\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?$/,
    message: "Expected a time",
  },
  uri: { name: "uriFormat", pattern: /^[a-z][\d+.a-z-]*:\S*$/i, message: "Expected a URI" },
  url: { name: "uriFormat", pattern: /^[a-z][\d+.a-z-]*:\S*$/i, message: "Expected a URI" },
  ipv4: {
    name: "ipv4Format",
    pattern: /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/,
    message: "Expected an IPv4 address",
  },
};

/** What is printed while the schemas of one file are written */
type Printer = {
  /** The `check` function of each schema, printed once even when several schemas share it */
  names: Map<Schema, string>;
  functions: string[];
  /** Helpers the checks use: `isRecord` and the format patterns, printed only when used */
  helpers: Map<string, string>;
};

/** `first-name` to `FirstName`, for readable function names */
const toPascalCase = (text: string) => {
  return text
    .split(/[^\dA-Za-z]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
};

const isNullSchema = (schema: unknown) => {
  const types = isSchema(schema) ? getTypes(schema) : [];
  return types.length > 0 && types.every((type) => type === "null");
};

const isPrimitive = (value: unknown) => value === null || typeof value !== "object";

/** Adds an issue at `path` and stops the check of this value */
const fail = (condition: string, message: string) => {
  return `if (${condition}) {\n  issues.push({ message: ${JSON.stringify(message)}, path });\n  return;\n}`;
};

/** The variants of `oneOf` or `anyOf`: one must match. Null variants make the value nullable instead. */
const printVariants = (printer: Printer, variants: unknown[], base: string): string[] => {
  const checks = variants
    .filter((variant) => !isNullSchema(variant))
    .map((variant, index) => compile(printer, variant, `${base}Variant${index + 1}`));
  // A variant without checks accepts every value, and so does the list
  if (checks.length === 0 || checks.includes(undefined)) {
    return [];
  }
  if (checks.length === 1) {
    return [`${checks[0]}(value, path, issues);`];
  }
  return [
    `if ([${checks.join(", ")}].every((check) => {
      const found: Issue[] = [];
      check(value, path, found);
      return found.length > 0;
    })) {
      issues.push({ message: "Expected a value that matches one of the variants", path });
    }`,
  ];
};

const printObject = (printer: Printer, schema: Schema, base: string): string[] => {
  const lines: string[] = [];
  const required = Array.isArray(schema.required)
    ? schema.required.filter((key): key is string => typeof key === "string")
    : [];
  if (required.length > 0) {
    lines.push(`for (const key of ${JSON.stringify(required)}) {
      if (value[key] === undefined) {
        issues.push({ message: "Required", path: [...path, key] });
      }
    }`);
  }
  const properties = isSchema(schema.properties) ? Object.entries(schema.properties) : [];
  properties.forEach(([key, property]) => {
    const check = compile(printer, property, `${base}${toPascalCase(key)}`);
    if (check) {
      const field = `value[${JSON.stringify(key)}]`;
      lines.push(`if (${field} !== undefined) {
        ${check}(${field}, [...path, ${JSON.stringify(key)}], issues);
      }`);
    }
  });
  const rest = compile(printer, schema.additionalProperties, `${base}Value`);
  if (rest) {
    const known = JSON.stringify(properties.map(([key]) => key));
    lines.push(`for (const [key, item] of Object.entries(value)) {
      if (!(${known} as string[]).includes(key)) {
        ${rest}(item, [...path, key], issues);
      }
    }`);
  }
  return lines;
};

/** The checks of one schema, in the body of its `check` function */
const printChecks = (printer: Printer, schema: Schema, base: string): string[] => {
  const types = getTypes(schema).filter((type) => type in TYPES);
  const valueTypes = types.filter((type) => type !== "null");
  const enumValues = Array.isArray(schema.enum) ? schema.enum : [];
  const allowed = enumValues.filter((item) => item !== null);
  // `type: "null"`, `const: null` and `enum: [null]` allow null alone
  if (
    (types.length > 0 && valueTypes.length === 0) ||
    schema.const === null ||
    (enumValues.length > 0 && allowed.length === 0)
  ) {
    return [fail("value !== null", TYPES.null.message)];
  }

  const variants = [schema.oneOf, schema.anyOf].filter((list): list is unknown[] => Array.isArray(list));
  const nullable =
    schema.nullable === true ||
    types.includes("null") ||
    enumValues.includes(null) ||
    variants.some((list) => list.some(isNullSchema));

  const lines: string[] = [];
  if (nullable) {
    lines.push("if (value === null) {\n  return;\n}");
  }
  if (schema.const !== undefined) {
    const { const: expected } = schema;
    lines.push(
      fail(
        isPrimitive(expected)
          ? `value !== ${JSON.stringify(expected)}`
          : `JSON.stringify(value) !== ${JSON.stringify(JSON.stringify(expected))}`,
        `Expected ${JSON.stringify(expected)}`,
      ),
    );
  }
  if (allowed.length > 0) {
    lines.push(
      fail(
        allowed.every(isPrimitive)
          ? `!(${JSON.stringify(allowed)} as unknown[]).includes(value)`
          : `!${JSON.stringify(allowed.map((item) => JSON.stringify(item)))}.includes(JSON.stringify(value))`,
        `Expected one of ${allowed.map((item) => JSON.stringify(item)).join(", ")}`,
      ),
    );
  }

  if (valueTypes.includes("object")) {
    printer.helpers.set(
      "isRecord",
      `const isRecord = (value: unknown): value is Record<string, unknown> => {
        return typeof value === "object" && value !== null && !Array.isArray(value);
      };`,
    );
  }
  if (valueTypes.length > 1) {
    const test = valueTypes.map((type) => TYPES[type].test).join(" || ");
    lines.push(fail(`!(${test})`, `Expected ${valueTypes.join(" or ")}`));
  }
  if (valueTypes.length === 1) {
    const [type] = valueTypes;
    lines.push(fail(`!(${TYPES[type].test})`, TYPES[type].message));
    const format = type === "string" && typeof schema.format === "string" ? FORMATS[schema.format] : undefined;
    if (format) {
      printer.helpers.set(format.name, `const ${format.name} = ${String(format.pattern)};`);
      lines.push(`if (!${format.name}.test(value)) {
        issues.push({ message: ${JSON.stringify(format.message)}, path });
      }`);
    }
    const items = type === "array" ? compile(printer, schema.items, `${base}Item`) : undefined;
    if (items) {
      lines.push(`value.forEach((item, index) => {
        ${items}(item, [...path, index], issues);
      });`);
    }
    if (type === "object") {
      lines.push(...printObject(printer, schema, base));
    }
  }

  const parts = Array.isArray(schema.allOf) ? schema.allOf : [];
  parts.forEach((part, index) => {
    const check = compile(printer, part, `${base}Part${index + 1}`);
    if (check) {
      lines.push(`${check}(value, path, issues);`);
    }
  });
  variants.forEach((list) => lines.push(...printVariants(printer, list, base)));
  return lines;
};

/**
 * Prints the `check` function of a schema and gives its name, or undefined when the schema accepts every value. A
 * schema reached again, inside itself or from another schema, reuses its function.
 */
function compile(printer: Printer, schema: unknown, base: string): string | undefined {
  if (!isSchema(schema)) {
    return undefined;
  }
  const known = printer.names.get(schema);
  if (known) {
    return known;
  }
  const taken = new Set(printer.names.values());
  let name = base;
  for (let index = 2; taken.has(name); index += 1) {
    name = `${base}${index}`;
  }
  printer.names.set(schema, name);
  const lines = printChecks(printer, schema, base);
  if (lines.length === 0) {
    printer.names.delete(schema);
    return undefined;
  }
  printer.functions.push(
    `function ${name}(value: unknown, path: readonly PropertyKey[], issues: Issue[]): void {\n${lines.join("\n")}\n}`,
  );
  return name;
}

/**
 * Writes Standard Schema objects for JSON Schemas, with no dependency: each `validate` is printed code that checks
 * types, nullability, `enum`, `const`, arrays, nested objects, required fields and the string formats a linear pattern
 * can check, and reports every issue with its path. Values are not transformed: a valid value is returned as it is.
 *
 * @example
 * emitSchemas({
 *   imports: ['import type { Pet } from "./petstore.sdk";'],
 *   schemas: [{ name: "petSchema", schema: petJsonSchema, input: "Pet", output: "Pet" }],
 * });
 */
export const emitSchemas = async ({ schemas, imports = [] }: EmitSchemasOptions): Promise<string> => {
  const printer: Printer = { names: new Map(), functions: [], helpers: new Map() };

  const exports = schemas.map(({ name, schema, input, output }) => {
    if (!IDENTIFIER.test(name)) {
      throw new Error(`"${name}" cannot name a schema, it is not an identifier`);
    }
    const check = compile(printer, schema, `check${toPascalCase(name)}`);
    const validate = check
      ? `(value) => {
          const issues: Issue[] = [];
          ${check}(value, [], issues);
          return issues.length > 0 ? { issues } : { value: value as ${output} };
        }`
      : `(value) => ({ value: value as ${output} })`;
    return `/** Checks values against the schema and returns them unchanged, or the issues with their paths */
export const ${name}: StandardSchemaV1<${input}, ${output}> = {
  "~standard": { version: 1, vendor: "hyper-fetch", validate: ${validate} },
};`;
  });

  const code = `// Generated by @hyper-fetch/cli. Changes are overwritten when the code is generated again.
${imports.join("\n")}

/** The [Standard Schema](https://standardschema.dev) interface, written out so this file needs no dependency */
type StandardSchemaV1<Input, Output> = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => { readonly value: Output; readonly issues?: undefined } | { readonly issues: readonly Issue[] };
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
};

type Issue = { readonly message: string; readonly path: readonly PropertyKey[] };

${[...printer.helpers.values()].join("\n\n")}

${printer.functions.join("\n\n")}

${exports.join("\n\n")}
`;
  return prettier.format(code, PRETTIER_OPTIONS);
};
