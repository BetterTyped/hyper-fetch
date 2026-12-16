import type { RequestInstance } from "@hyper-fetch/core";
import type { FunctionReference, FunctionType } from "convex/server";

/**
 * Turns a request endpoint or listener topic into a Convex function name: `/messages/list` and `messages/list` become
 * `messages:list`, and `/folder/file/fn` becomes `folder/file:fn`. The last segment is the exported function, the
 * ones before it the module path, as in Convex's generated `api` object. A function name stays as it is, as core maps
 * an endpoint when the request is created and again when it is sent.
 */
export const getConvexFunctionName = (path: string): string => {
  const trimmed = path.replace(/^\/+/, "");
  if (trimmed.includes(":")) {
    return trimmed;
  }
  const segments = trimmed.split("/").filter(Boolean);
  const name = segments.pop() ?? "";
  return segments.length > 0 ? `${segments.join("/")}:${name}` : name;
};

/**
 * A function reference for a function name. `ConvexClient` reads the name from a reference with `getFunctionName`,
 * which takes a plain name as well, so the adapters need no runtime import of `convex`.
 */
export const toFunctionReference = <Type extends FunctionType>(name: string) =>
  name as unknown as FunctionReference<Type>;

/** Convex values JSON cannot hold, turned into objects that keep them apart from every other value */
const toKeyValue = (value: unknown): unknown => {
  if (typeof value === "bigint") {
    return { $bigint: value.toString() };
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return { $number: String(value) };
  }
  if (value instanceof ArrayBuffer) {
    return { $bytes: [...new Uint8Array(value)] };
  }
  if (Array.isArray(value)) {
    return value.map(toKeyValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    // Sorted, so the same arguments written in another order share a cache entry
    return Object.fromEntries(
      Object.keys(record)
        .toSorted()
        .map((field) => [field, toKeyValue(record[field])]),
    );
  }
  return value;
};

/** A key for the arguments of a call. `undefined` and `{}` are the same call, as Convex sends `{}` for both. */
export const getConvexArgsKey = (args?: unknown): string => JSON.stringify(toKeyValue(args ?? {}));

/** Cache and query key of a request: the same function called with other arguments is another resource */
export const getConvexRequestKey = (request: RequestInstance): string =>
  `${request.method}_${getConvexFunctionName(request.endpoint)}_${getConvexArgsKey(request.payload)}`;

/** Convex rejects with `Error` instances, `ConvexError` for errors the function throws on purpose */
export const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));
