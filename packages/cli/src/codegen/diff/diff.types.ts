/** Whether existing SDK calls keep compiling and matching the server after a change */
export type DiffSeverity = "breaking" | "non-breaking";

/** What changed, for filtering a JSON report */
export type DiffChangeKind =
  | "operation-added"
  | "operation-removed"
  | "operation-deprecated"
  | "parameter-added"
  | "parameter-removed"
  | "parameter-required"
  | "parameter-optional"
  | "parameter-deprecated"
  | "body-added"
  | "body-removed"
  | "body-required"
  | "body-optional"
  | "response-added"
  | "response-removed"
  | "field-added"
  | "field-removed"
  | "field-required"
  | "field-optional"
  | "field-deprecated"
  | "type-changed"
  | "enum-narrowed"
  | "enum-widened"
  | "variants-changed";

/** One change of one operation */
export type DiffChange = {
  severity: DiffSeverity;
  kind: DiffChangeKind;
  /** The operation as users write it: `sdk.pet.$petId.$get` */
  sdkPath: string;
  /** Uppercase HTTP method */
  method: string;
  /** The path as the schema writes it: `/pet/{petId}` */
  path: string;
  /** What changed, naming the parameter or field: ``query param `status` is required now`` */
  message: string;
};

/** The changes between two versions of an API, split by severity, each in document order */
export type DiffReport = {
  breaking: DiffChange[];
  nonBreaking: DiffChange[];
};

/** The formats `hyper-fetch diff` prints: plain text, Markdown for a pull request comment, or JSON */
export type DiffFormat = "text" | "md" | "json";
