/** A JSON Schema object of a dereferenced document */
export type Schema = Record<string, unknown>;

export const isSchema = (value: unknown): value is Schema => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

/** The type a schema describes. OpenAPI 3.1 type arrays give their first type that is not `null`. */
export const getType = (schema: Schema): string | undefined => {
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
