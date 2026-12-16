import type { ApiContent, ApiModel, ApiOperation, ApiParameter, JsonSchema } from "../model/model.types";
import type { DiffChange, DiffChangeKind, DiffReport, DiffSeverity } from "./diff.types";

/**
 * Which way a value travels. The client writes request values and reads response values, so the same change breaks
 * one side and not the other: a field that became optional is safe to send, but code that reads it may now get
 * `undefined`.
 */
type Direction = "request" | "response";

type Report = (severity: DiffSeverity, kind: DiffChangeKind, message: string) => void;

const isObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const asSchema = (value: unknown): JsonSchema => (isObject(value) ? value : {});

/** `allOf` members merged into one schema, the way the generated types intersect them */
const mergeAllOf = (schema: JsonSchema): JsonSchema => {
  if (!Array.isArray(schema.allOf)) {
    return schema;
  }
  const parts = [schema, ...schema.allOf.map((part) => mergeAllOf(asSchema(part)))];
  return {
    ...Object.assign({}, ...parts),
    properties: Object.assign({}, ...parts.map((part) => asSchema(part.properties))),
    required: parts.flatMap((part) => (Array.isArray(part.required) ? part.required : [])),
  };
};

/** The JSON types a schema allows. Empty means any value. OpenAPI 3.0 `nullable` adds `null`, like a 3.1 type array. */
const getTypes = (schema: JsonSchema): Set<string> => {
  const types = new Set<string>(
    (Array.isArray(schema.type) ? schema.type : [schema.type]).filter(
      (type): type is string => typeof type === "string",
    ),
  );
  if (types.size === 0 && isObject(schema.properties)) {
    types.add("object");
  }
  if (types.size === 0 && schema.items !== undefined) {
    types.add("array");
  }
  if (types.size > 0 && schema.nullable === true) {
    types.add("null");
  }
  return types;
};

const formatTypes = (types: Set<string>) => [...types].join(" | ");

/** Whether every value of types `a` is a value of types `b`. No types means any value. */
const allows = (a: Set<string>, b: Set<string>) => {
  if (b.size === 0) {
    return true;
  }
  return a.size > 0 && [...a].every((type) => b.has(type));
};

/** JSON of a schema that may point back at itself */
const stringify = (value: unknown) => {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== "object" || item === null) {
      return item;
    }
    if (seen.has(item)) {
      return "[Circular]";
    }
    seen.add(item);
    return item;
  });
};

const getRequired = (schema: JsonSchema) => new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);

const field = (at: string) => `field \`${at}\``;

/**
 * Compares two versions of one value's schema and reports every change. `where` names the value (`payload`,
 * `response 200`, ``query param `status` ``) and `at` the field inside it. Recursion stops at a pair of schemas it has
 * already compared, so circular schemas end.
 */
const compareSchemas = (
  before: JsonSchema,
  after: JsonSchema,
  {
    where,
    at = "",
    direction,
    report,
    visited = new WeakMap<object, WeakSet<object>>(),
  }: {
    where: string;
    at?: string;
    direction: Direction;
    report: Report;
    visited?: WeakMap<object, WeakSet<object>>;
  },
) => {
  const pairs = visited.get(before) ?? new WeakSet<object>();
  if (pairs.has(after)) {
    return;
  }
  pairs.add(after);
  visited.set(before, pairs);

  const left = mergeAllOf(before);
  const right = mergeAllOf(after);
  const subject = at ? `${where} ${field(at)}` : where;

  const leftTypes = getTypes(left);
  const rightTypes = getTypes(right);
  if (formatTypes(leftTypes) !== formatTypes(rightTypes)) {
    // A request may accept more types and a response may return fewer, anything else breaks existing calls
    const safe = direction === "request" ? allows(leftTypes, rightTypes) : allows(rightTypes, leftTypes);
    const describe = (types: Set<string>) => (types.size > 0 ? formatTypes(types) : "any");
    report(
      safe ? "non-breaking" : "breaking",
      "type-changed",
      `${subject} type changed from ${describe(leftTypes)} to ${describe(rightTypes)}`,
    );
    // Unrelated types, such as an object that became a string, have no fields left to compare
    if (!allows(leftTypes, rightTypes) && !allows(rightTypes, leftTypes)) {
      return;
    }
  }

  const leftEnum = Array.isArray(left.enum) ? left.enum.map(stringify) : undefined;
  const rightEnum = Array.isArray(right.enum) ? right.enum.map(stringify) : undefined;
  if (rightEnum && (!leftEnum || leftEnum.some((value) => !rightEnum.includes(value)))) {
    const removed = leftEnum ? leftEnum.filter((value) => !rightEnum.includes(value)) : [];
    report(
      "breaking",
      "enum-narrowed",
      leftEnum
        ? `${subject} no longer allows ${removed.join(", ")}`
        : `${subject} only allows ${rightEnum.join(", ")} now`,
    );
  }
  if (leftEnum && (!rightEnum || rightEnum.some((value) => !leftEnum.includes(value)))) {
    const added = rightEnum ? rightEnum.filter((value) => !leftEnum.includes(value)) : [];
    report(
      "non-breaking",
      "enum-widened",
      rightEnum ? `${subject} allows ${added.join(", ")} too` : `${subject} allows any value now`,
    );
  }

  ["oneOf", "anyOf"].forEach((keyword) => {
    if (stringify(left[keyword]) !== stringify(right[keyword])) {
      report("breaking", "variants-changed", `${subject} \`${keyword}\` variants changed`);
    }
  });

  const leftProperties = asSchema(left.properties);
  const rightProperties = asSchema(right.properties);
  const leftRequired = getRequired(left);
  const rightRequired = getRequired(right);
  const path = (name: string) => (at ? `${at}.${name}` : name);

  Object.keys(leftProperties)
    .filter((name) => !(name in rightProperties))
    .forEach((name) => report("breaking", "field-removed", `${where} ${field(path(name))} was removed`));

  Object.keys(rightProperties)
    .filter((name) => !(name in leftProperties))
    .forEach((name) => {
      const required = rightRequired.has(name);
      if (direction === "request" && required) {
        report("breaking", "field-added", `${where} ${field(path(name))} was added and is required`);
      } else {
        report("non-breaking", "field-added", `${where} ${field(path(name))} was added${required ? "" : ", optional"}`);
      }
    });

  Object.keys(leftProperties)
    .filter((name) => name in rightProperties)
    .forEach((name) => {
      const wasRequired = leftRequired.has(name);
      const isRequired = rightRequired.has(name);
      if (wasRequired !== isRequired) {
        // Requests break when a field must be sent now, responses when a field may be missing now
        const breaks = direction === "request" ? isRequired : !isRequired;
        report(
          breaks ? "breaking" : "non-breaking",
          isRequired ? "field-required" : "field-optional",
          `${where} ${field(path(name))} is ${isRequired ? "required" : "optional"} now`,
        );
      }
      const property = asSchema(rightProperties[name]);
      if (!asSchema(leftProperties[name]).deprecated && property.deprecated) {
        report("non-breaking", "field-deprecated", `${where} ${field(path(name))} is deprecated`);
      }
      compareSchemas(asSchema(leftProperties[name]), property, {
        where,
        at: path(name),
        direction,
        report,
        visited,
      });
    });

  if (isObject(left.items) && isObject(right.items)) {
    compareSchemas(left.items, right.items, { where, at: `${at}[]`, direction, report, visited });
  }
  if (isObject(left.additionalProperties) && isObject(right.additionalProperties)) {
    compareSchemas(left.additionalProperties, right.additionalProperties, {
      where,
      at: `${at}{}`,
      direction,
      report,
      visited,
    });
  }
};

const parameterName = (parameter: ApiParameter) => `${parameter.in} param \`${parameter.name}\``;

const compareParameters = (before: ApiOperation, after: ApiOperation, report: Report) => {
  const find = (list: ApiParameter[], parameter: ApiParameter) =>
    list.find((item) => item.name === parameter.name && item.in === parameter.in);

  before.parameters.forEach((parameter) => {
    const next = find(after.parameters, parameter);
    if (!next) {
      report("breaking", "parameter-removed", `${parameterName(parameter)} was removed`);
      return;
    }
    if (parameter.required !== next.required) {
      report(
        next.required ? "breaking" : "non-breaking",
        next.required ? "parameter-required" : "parameter-optional",
        `${parameterName(parameter)} is ${next.required ? "required" : "optional"} now`,
      );
    }
    if (!parameter.deprecated && next.deprecated) {
      report("non-breaking", "parameter-deprecated", `${parameterName(parameter)} is deprecated`);
    }
    compareSchemas(parameter.schema, next.schema, { where: parameterName(parameter), direction: "request", report });
  });

  after.parameters
    .filter((parameter) => !find(before.parameters, parameter))
    .forEach((parameter) => {
      report(
        parameter.required ? "breaking" : "non-breaking",
        "parameter-added",
        `${parameterName(parameter)} was added${parameter.required ? " and is required" : ", optional"}`,
      );
    });
};

const compareBodies = (before: ApiOperation, after: ApiOperation, report: Report) => {
  const { body: left } = before;
  const { body: right } = after;
  if (!left && right) {
    report(
      right.required ? "breaking" : "non-breaking",
      "body-added",
      `payload was added${right.required ? " and is required" : ", optional"}`,
    );
    return;
  }
  if (left && !right) {
    report("breaking", "body-removed", "payload was removed");
    return;
  }
  if (!left || !right) {
    return;
  }
  if (left.required !== right.required) {
    report(
      right.required ? "breaking" : "non-breaking",
      right.required ? "body-required" : "body-optional",
      `payload is ${right.required ? "required" : "optional"} now`,
    );
  }
  compareSchemas(left.schema, right.schema, { where: "payload", direction: "request", report });
};

/** Success responses are what the SDK types `data` with. `default` counts, since it may be the only response. */
const isSuccess = (status: string) => status.startsWith("2") || status === "default";

const compareResponses = (before: ApiOperation, after: ApiOperation, report: Report) => {
  Object.entries(before.responses).forEach(([status, left]) => {
    if (!(status in after.responses)) {
      report(isSuccess(status) ? "breaking" : "non-breaking", "response-removed", `response ${status} was removed`);
      return;
    }
    const right: ApiContent | undefined = after.responses[status];
    if (left && !right) {
      report(isSuccess(status) ? "breaking" : "non-breaking", "field-removed", `response ${status} has no body now`);
    } else if (left && right) {
      compareSchemas(left.schema, right.schema, { where: `response ${status}`, direction: "response", report });
    }
  });

  Object.keys(after.responses)
    .filter((status) => !(status in before.responses))
    .forEach((status) => report("non-breaking", "response-added", `response ${status} was added`));
};

/**
 * Compares two versions of an API by SDK path and sorts every change into breaking and non-breaking. A change is
 * breaking when SDK calls written for the old version stop compiling or stop matching the server: a removed
 * operation, a new required param or field, a removed or retyped field, a narrowed enum. Additions, newly optional
 * request fields and deprecations are not.
 *
 * A renamed path param changes the SDK path (`$petId` to `$id`), so it is reported as a removed and an added operation.
 */
export const diffApiModels = (before: ApiModel, after: ApiModel): DiffReport => {
  const result: DiffReport = { breaking: [], nonBreaking: [] };
  const reporter =
    (operation: ApiOperation): Report =>
    (severity, kind, message) => {
      const change: DiffChange = {
        severity,
        kind,
        sdkPath: `sdk.${operation.sdkPath}`,
        method: operation.method.toUpperCase(),
        path: operation.path,
        message,
      };
      (severity === "breaking" ? result.breaking : result.nonBreaking).push(change);
    };
  const afterByPath = new Map(after.operations.map((operation) => [operation.sdkPath, operation]));
  const beforePaths = new Set(before.operations.map((operation) => operation.sdkPath));

  before.operations.forEach((operation) => {
    const report = reporter(operation);
    const next = afterByPath.get(operation.sdkPath);
    if (!next) {
      report("breaking", "operation-removed", "the operation was removed");
      return;
    }
    if (!operation.deprecated && next.deprecated) {
      report("non-breaking", "operation-deprecated", "the operation is deprecated");
    }
    compareParameters(operation, next, report);
    compareBodies(operation, next, report);
    compareResponses(operation, next, report);
  });

  after.operations
    .filter((operation) => !beforePaths.has(operation.sdkPath))
    .forEach((operation) => reporter(operation)("non-breaking", "operation-added", "the operation was added"));

  return result;
};
