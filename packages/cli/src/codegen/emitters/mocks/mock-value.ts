/**
 * Generates example values from JSON Schemas, deterministically. The same schema and seed always give the same value,
 * so regenerating an unchanged schema writes an identical mocks file.
 */

type Schema = Record<string, unknown>;

/** A seeded source of numbers. Every value the generator makes comes from it, in the order the schema is read. */
export type MockRandom = {
  /** A number in `[0, 1)` */
  next: () => number;
  /** An integer in `[min, max]` */
  int: (min: number, max: number) => number;
  /** One of the items */
  pick: <T>(items: readonly T[]) => T;
};

/* oxlint-disable unicorn/prefer-math-trunc, unicorn/numeric-separators-style, unicorn/number-literal-case --
   unsigned 32-bit arithmetic, with the constants as the algorithms publish them */

/** FNV-1a: a short, stable hash of the seed */
const hashSeed = (seed: string) => {
  let hash = 2166136261;
  for (const character of seed) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** A mulberry32 generator seeded with the hash of `seed` */
export const createRandom = (seed: string): MockRandom => {
  let state = hashSeed(seed);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { next, int, pick: (items) => items[int(0, items.length - 1)] };
};

/* oxlint-enable unicorn/prefer-math-trunc, unicorn/numeric-separators-style, unicorn/number-literal-case */

const WORDS = ["amber", "birch", "cedar", "delta", "ember", "fable", "grove", "harbor", "indigo", "juniper"] as const;
const FIRST_NAMES = ["Ada", "Bruno", "Clara", "Dmitri", "Elena", "Felix", "Grace", "Hugo", "Iris", "Jonas"] as const;
const LAST_NAMES = ["Lovelace", "Hopper", "Turing", "Liskov", "Knuth", "Ritchie", "Hamilton", "Dijkstra"] as const;

/** 2024-01-01, the earliest generated date */
const BASE_DATE = Date.UTC(2024, 0, 1);
const DAY = 86_400_000;

const isSchema = (value: unknown): value is Schema => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const asNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

/** The type a schema describes. OpenAPI 3.1 type arrays give their first type that is not `null`. */
const getType = (schema: Schema): string | undefined => {
  const { type } = schema;
  if (Array.isArray(type)) {
    const types = type.filter((item): item is string => typeof item === "string");
    return types.find((item) => item !== "null") ?? types[0];
  }
  if (typeof type === "string") {
    return type;
  }
  if (isSchema(schema.properties) || schema.additionalProperties !== undefined) {
    return "object";
  }
  if (schema.items !== undefined || Array.isArray(schema.prefixItems)) {
    return "array";
  }
  return undefined;
};

/**
 * Brings a string to the length limits of its schema, repeating it to grow and cutting it to shrink. Generated strings
 * are never empty, so repeating always grows them.
 */
const fitLength = (value: string, schema: Schema) => {
  const minLength = asNumber(schema.minLength) ?? 0;
  const maxLength = asNumber(schema.maxLength);
  let result = value;
  while (result.length < minLength) {
    result += value;
  }
  return maxLength === undefined ? result : result.slice(0, Math.max(minLength, maxLength));
};

const createUuid = (random: MockRandom) => {
  const hex = Array.from({ length: 32 }, () => random.int(0, 15).toString(16));
  hex[12] = "4";
  hex[16] = ["8", "9", "a", "b"][random.int(0, 3)];
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
};

const createDate = (random: MockRandom) => {
  return new Date(BASE_DATE + random.int(0, 730) * DAY + random.int(0, 86_399) * 1000);
};

const createEmail = (random: MockRandom) => `${random.pick(FIRST_NAMES).toLowerCase()}@example.com`;
const createUrl = (random: MockRandom) => `https://example.com/${random.pick(WORDS)}`;
const createHostname = (random: MockRandom) => `${random.pick(WORDS)}.example.com`;

/** Strings in the shape of a `format` */
const FORMATS: Record<string, (random: MockRandom) => string> = {
  email: createEmail,
  "idn-email": createEmail,
  uuid: createUuid,
  "date-time": (random) => createDate(random).toISOString(),
  date: (random) => createDate(random).toISOString().slice(0, 10),
  time: (random) => createDate(random).toISOString().slice(11, 19),
  uri: createUrl,
  url: createUrl,
  iri: createUrl,
  "uri-reference": createUrl,
  hostname: createHostname,
  "idn-hostname": createHostname,
  ipv4: (random) => `192.0.2.${random.int(1, 254)}`,
  ipv6: (random) => `2001:db8::${random.int(1, 65_535).toString(16)}`,
  byte: (random) => Buffer.from(random.pick(WORDS)).toString("base64"),
  password: (random) => `${random.pick(WORDS)}-${random.int(1000, 9999)}`,
};

/** A realistic string for a format, or for the name of the field when there is no format */
const createString = (schema: Schema, random: MockRandom, name: string) => {
  const format = typeof schema.format === "string" ? FORMATS[schema.format] : undefined;
  const field = name.toLowerCase();

  if (format) {
    return format(random);
  }
  if (field.includes("email")) {
    return createEmail(random);
  }
  if (field.endsWith("url") || field.endsWith("urls") || field.endsWith("uri") || field === "href") {
    return createUrl(random);
  }
  if (field.includes("phone")) {
    return `+1-555-01${random.int(10, 99)}`;
  }
  if (field === "lastname" || field === "surname") {
    return random.pick(LAST_NAMES);
  }
  if (field.endsWith("name") || field === "title") {
    return random.pick(FIRST_NAMES);
  }
  return random.pick(WORDS);
};

/** A number within the limits of its schema, on its `multipleOf` */
const createNumber = (schema: Schema, random: MockRandom, integer: boolean) => {
  const step = integer ? 1 : 0.01;
  // OpenAPI 3.0 marks an exclusive limit with a boolean, OpenAPI 3.1 and JSON Schema give the limit itself
  const exclusiveMinimum = asNumber(schema.exclusiveMinimum);
  const exclusiveMaximum = asNumber(schema.exclusiveMaximum);
  let minimum = asNumber(schema.minimum) ?? (exclusiveMinimum === undefined ? undefined : exclusiveMinimum + step);
  let maximum = asNumber(schema.maximum) ?? (exclusiveMaximum === undefined ? undefined : exclusiveMaximum - step);
  if (schema.exclusiveMinimum === true && minimum !== undefined) {
    minimum += step;
  }
  if (schema.exclusiveMaximum === true && maximum !== undefined) {
    maximum -= step;
  }
  const low = minimum ?? Math.min(1, maximum ?? 1);
  const high = Math.max(low, maximum ?? low + 999);

  const value = integer
    ? random.int(Math.ceil(low), Math.floor(high))
    : Math.round((low + random.next() * (high - low)) * 100) / 100;

  const multipleOf = asNumber(schema.multipleOf);
  if (!multipleOf) {
    return value;
  }
  const up = Math.ceil(value / multipleOf) * multipleOf;
  const result = up <= high ? up : Math.floor(high / multipleOf) * multipleOf;
  // Rounds away float noise such as 0.30000000000000004
  return Number(result.toFixed(10));
};

/** The value a schema states for itself: `const`, an example, a default or its first enum value */
const getStatedValue = (schema: Schema): { value: unknown } | undefined => {
  if ("const" in schema) {
    return { value: schema.const };
  }
  if (schema.example !== undefined) {
    return { value: schema.example };
  }
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    return { value: schema.examples[0] };
  }
  if (schema.default !== undefined) {
    return { value: schema.default };
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return { value: schema.enum[0] };
  }
  return undefined;
};

/** Marks a schema reached again inside itself, which has no finite value */
const CIRCULAR = Symbol("circular");

type Context = { random: MockRandom; stack: Set<Schema> };

const createValue = (schema: unknown, context: Context, name: string): unknown => {
  if (!isSchema(schema)) {
    return null;
  }
  if (context.stack.has(schema)) {
    return CIRCULAR;
  }

  const stated = getStatedValue(schema);
  if (stated) {
    return stated.value;
  }

  context.stack.add(schema);
  try {
    return createSchemaValue(schema, context, name);
  } finally {
    context.stack.delete(schema);
  }
};

const createObject = (schema: Schema, context: Context) => {
  const entries: [string, unknown][] = [];
  const required = Array.isArray(schema.required) ? schema.required : [];

  Object.entries(isSchema(schema.properties) ? schema.properties : {}).forEach(([key, property]) => {
    const value = createValue(property, context, key);
    if (value !== CIRCULAR) {
      entries.push([key, value]);
    } else if (required.includes(key)) {
      // A required field that contains itself has no finite value, null ends the cycle
      entries.push([key, null]);
    }
  });

  if (entries.length === 0 && isSchema(schema.additionalProperties)) {
    const value = createValue(schema.additionalProperties, context, "");
    if (value !== CIRCULAR) {
      entries.push(["key", value]);
    }
  }
  // Defines the fields, so a field named `__proto__` stays a field and sets no prototype
  return Object.fromEntries(entries);
};

const createArray = (schema: Schema, context: Context, name: string) => {
  const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems : [];
  const minItems = asNumber(schema.minItems) ?? 0;
  const maxItems = asNumber(schema.maxItems) ?? Number.POSITIVE_INFINITY;
  const count = Math.max(prefix.length, Math.min(Math.max(2, minItems), maxItems));
  const items: unknown[] = [];

  for (let index = 0; index < count; index += 1) {
    const itemSchema = index < prefix.length ? prefix[index] : schema.items;
    const value = createValue(itemSchema, context, name);
    if (value === CIRCULAR) {
      break;
    }
    items.push(value);
  }
  return items;
};

function createSchemaValue(schema: Schema, context: Context, name: string): unknown {
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const { allOf, ...own } = schema;
    const parts = [...allOf, own].map((part) => createValue(part, context, name));
    const objects = parts.filter((part): part is Record<string, unknown> => isSchema(part));
    return objects.length > 0
      ? objects.reduce((merged, part) => ({ ...merged, ...part }), {})
      : parts.find((part) => part !== CIRCULAR && part !== null);
  }

  const variants = [schema.oneOf, schema.anyOf].find(
    (list): list is unknown[] => Array.isArray(list) && list.length > 0,
  );
  if (variants) {
    const variant = variants.find((item) => !isSchema(item) || item.type !== "null") ?? variants[0];
    return createValue(variant, context, name);
  }

  const type = getType(schema);
  if (type === "object") {
    return createObject(schema, context);
  }
  if (type === "array") {
    return createArray(schema, context, name);
  }
  if (type === "string") {
    return fitLength(createString(schema, context.random, name), schema);
  }
  if (type === "integer" || type === "number") {
    return createNumber(schema, context.random, type === "integer");
  }
  if (type === "boolean") {
    return context.random.next() < 0.5;
  }
  return null;
}

/**
 * Generates a value for a dereferenced JSON Schema. The schema's own `const`, `example`, `examples`, `default` and
 * first `enum` value win, at every level. Other values follow the type, the format, the limits and the name of the
 * field, and arrays get two items. A schema that contains itself stops where it repeats.
 */
export const createMockValue = (schema: unknown, random: MockRandom): unknown => {
  const value = createValue(schema, { random, stack: new Set() }, "");
  return value === CIRCULAR ? null : value;
};
