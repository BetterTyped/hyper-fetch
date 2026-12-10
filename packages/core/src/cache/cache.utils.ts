import type { ResponseDetailsType } from "managers";
import type { RequestInstance } from "request";
import type { ExtractAdapterResolvedType } from "types";

/**
 * @internal The data a response leaves in the cache: its own, or - for a failed response without data - the data
 * cached before it. Only missing data falls back to the previous one - falsy responses like `0`, `false` or `""` are
 * valid data.
 */
export const getCacheDataValue = <Data>(
  previousResponse: { data: Data | null } | null | undefined,
  response: { data: Data | null; success: boolean },
): Data | null => {
  const { data, success } = response;
  const previousData = !success && previousResponse ? previousResponse.data : null;
  return data ?? previousData;
};

export const getCacheData = <T extends RequestInstance>(
  previousResponse: ExtractAdapterResolvedType<T> | undefined,
  response: ExtractAdapterResolvedType<T> & ResponseDetailsType,
): ExtractAdapterResolvedType<T> & ResponseDetailsType => {
  return { ...response, data: getCacheDataValue(previousResponse, response) };
};

export const getInvalidateKey = (): string => {
  return `invalidate`;
};
export const getInvalidateByKey = (key: string): string => {
  return `${key}_invalidate`;
};
export const getDeleteKey = (): string => {
  return `delete`;
};
export const getDeleteByKey = (key: string): string => {
  return `${key}_delete`;
};
export const getCacheByKey = (key: string): string => {
  return `${key}_cache`;
};
export const getCacheKey = (): string => {
  return `cache`;
};

/**
 * Check if value is a plain object (object literal or `Object.create(null)`).
 * Class instances, Dates, Maps, Blobs etc. are not plain objects.
 */
export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Object.prototype.toString.call(value) !== "[object Object]") {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

/**
 * Structures nested deeper than this are not compared - it keeps extremely deep data from overflowing the call stack.
 */
const STRUCTURAL_SHARING_MAX_DEPTH = 500;

// eslint-disable-next-line prefer-object-has-own -- Object.hasOwn is not available in older runtimes
const hasOwnKey = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** New container of the kind of `source`, with its first `count` keys of `keys` */
const copyKeys = (keys: string[], count: number, source: Record<string, unknown>) => {
  const copy: Record<string, unknown> = Array.isArray(source) ? ([] as unknown as Record<string, unknown>) : {};
  for (let index = 0; index < count; index += 1) {
    copy[keys[index]] = source[keys[index]];
  }
  return copy;
};

/**
 * @param ancestors containers of `next` that are being compared right now - their number is the current depth
 * and meeting one of them again means a cycle
 */
const shareEqualParts = <T>(prev: unknown, next: T, ancestors: unknown[]): T => {
  if (Object.is(prev, next)) {
    return prev as T;
  }

  const isArray = Array.isArray(next);
  if (isArray ? !Array.isArray(prev) : !(isPlainObject(prev) && isPlainObject(next))) {
    return next;
  }

  const prevItems = prev as Record<string, unknown>;
  const nextItems = next as Record<string, unknown>;
  const prevKeys = Object.keys(prevItems);
  const nextKeys = Object.keys(nextItems);

  // Arrays with holes or extra properties are not plain - they are taken as they are
  if (isArray && (prevKeys.length !== (prev as unknown[]).length || nextKeys.length !== (next as unknown[]).length)) {
    return next;
  }

  // Circular and extremely deep structures are not traversed further
  if (ancestors.length > STRUCTURAL_SHARING_MAX_DEPTH || ancestors.includes(next)) {
    return next;
  }
  ancestors.push(next);

  // The copy is made only once a part turns out to differ - deeply equal data is walked without allocating
  let copy: Record<string, unknown> | null = null;
  let equalItems = 0;
  for (let index = 0; index < nextKeys.length; index += 1) {
    const key = nextKeys[index];
    const prevValue = prevItems[key];
    const value = shareEqualParts(prevValue, nextItems[key], ancestors);
    // undefined values are equal only when the key existed before
    if (Object.is(value, prevValue) && (value !== undefined || hasOwnKey(prevItems, key))) {
      equalItems += 1;
    } else if (!copy) {
      // The parts before this one are equal - they are the ones of `prev`
      copy = copyKeys(nextKeys, index, prevItems);
    }
    if (copy) {
      copy[key] = value;
    }
  }

  ancestors.pop();

  if (prevKeys.length === nextKeys.length && equalItems === prevKeys.length) {
    return prev as T;
  }
  // Every part of `next` is equal, but `prev` has more of them
  return (copy ?? copyKeys(nextKeys, nextKeys.length, prevItems)) as T;
};

/**
 * Structural sharing - returns `next` with every part that is deeply equal to `prev` replaced by the `prev` reference.
 * When both values are deeply equal the `prev` reference is returned, so consumers can rely on `===` checks.
 * Only plain objects and arrays are traversed, other values are compared with `Object.is`.
 * Circular references and extremely deep structures are not traversed - such parts are taken from `next` as they are.
 * @param prev previous value
 * @param next incoming value
 * @returns `next` sharing unchanged references with `prev`
 */
export const replaceEqualDeep = <T>(prev: unknown, next: T): T => {
  return shareEqualParts(prev, next, []);
};
