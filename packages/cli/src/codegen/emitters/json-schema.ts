/** A JSON Schema object of a dereferenced document */
export type Schema = Record<string, unknown>;

export const isSchema = (value: unknown): value is Schema => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/**
 * The types a schema allows, `null` included: its `type` as a list, or `object` or `array` when it has properties or
 * items but no `type`. Empty when the schema does not say.
 */
export const getTypes = (schema: Schema): string[] => {
  const { type } = schema;
  if (Array.isArray(type)) {
    return type.filter((item): item is string => typeof item === "string");
  }
  if (typeof type === "string") {
    return [type];
  }
  if (isSchema(schema.properties) || schema.additionalProperties !== undefined) {
    return ["object"];
  }
  if (schema.items !== undefined || Array.isArray(schema.prefixItems)) {
    return ["array"];
  }
  return [];
};

/** The type a schema describes: its first type that is not `null`, or `null` when that is all it allows */
export const getType = (schema: Schema): string | undefined => {
  const types = getTypes(schema);
  return types.find((type) => type !== "null") ?? types[0];
};
