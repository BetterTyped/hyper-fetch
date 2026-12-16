/** The part of JSON Schema TrailBase's record API schemas use */
export type JsonSchema = {
  type?: string | string[];
  $ref?: string;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  description?: string;
  title?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  $defs?: Record<string, JsonSchema>;
};

/** A record API listed in the server's config */
export type RecordApi = {
  name: string;
  /** `enable_subscriptions` is set, so the API pushes changes over its subscription stream */
  live: boolean;
};

export type ReadTrailbaseOptions = {
  /** The server's URL */
  url: string;
  /** The text of `traildepot/config.textproto` */
  config: string;
  /** Where the config was read from, for error messages */
  configPath: string;
  /** Headers sent with every schema request */
  headers?: Record<string, string>;
};

/** A record API whose schema the server did not hand out, and why */
export type UnreadApi = { table: string; reason: string };
