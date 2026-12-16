import type { Document } from "../openapi/openapi.types";

/** Where a schema is read from */
export type SchemaSource = {
  /** A URL, or a path to a file relative to `cwd`. JSON or YAML. */
  source: string;
  /** The directory a path is relative to */
  cwd: string;
  /** Headers sent when the source is a URL, such as `Authorization` for a private schema */
  headers?: Record<string, string>;
  /** The `sha256-<base64>` hash the text must match. A mismatch throws before the text is parsed. */
  integrity?: string;
};

/** The formats the generator reads */
export type SchemaFormat = "openapi" | "swagger";

export type ReadDocument = {
  /** The format the schema was written in */
  format: SchemaFormat;
  /** The schema as an OpenAPI 3 document. Swagger 2.0 is converted. */
  document: Document;
};
