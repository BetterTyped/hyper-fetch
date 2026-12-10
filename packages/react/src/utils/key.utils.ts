import type { RequestInstance } from "@hyper-fetch/core";

/**
 * `JSON.stringify` replacer for the keys the hooks build from a request.
 * Adapters with their own serializers accept `BigInt` payloads, which plain JSON can't encode.
 * They are kept in the key and stay distinct from a string with the same digits.
 */
export const keyReplacer = (_key: string, value: unknown) => {
  return typeof value === "bigint" ? { "~bigint": value.toString() } : value;
};

/**
 * The replacer is there for the `BigInt` values only, and a replacer function makes the serialization several times
 * slower. Values without a `BigInt` give the same result without it, so it is used only when the plain
 * serialization refuses the value.
 */
const serialize = (value: unknown): string => {
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(value, keyReplacer);
  }
};

type UpdateKeyEntry = { key: string; isMockerEnabled: boolean; hasMock: boolean };

/**
 * Key of a request built by serializing it whole. It is kept for the instance - a request passed again (created
 * outside of the component or memoized) is not serialized with every render. Requests are immutable, apart from their
 * mock, which is set in place and so it is checked.
 */
const serializedKeys = new WeakMap<RequestInstance, UpdateKeyEntry>();
const getSerializedKey = (request: RequestInstance): string => {
  const { isMockerEnabled } = request;
  const hasMock = !!request.unstable_mock;
  const entry = serializedKeys.get(request);

  if (entry && entry.isMockerEnabled === isMockerEnabled && entry.hasMock === hasMock) {
    return entry.key;
  }

  const key = serialize(request.toJSON());
  serializedKeys.set(request, { key, isMockerEnabled, hasMock });
  return key;
};

/**
 * A key of a variant in its key. The key mappers give strings - a string with its length in front ends where it ends,
 * like a JSON text does, without serializing it with every render.
 */
const serializeKey = (value: unknown): string =>
  typeof value === "string" ? `${value.length}:${value}` : serialize(value);

/** A value of a variant in its key. A value which is not set leaves nothing, so it differs from every value */
const serializeValue = (value: unknown): string => (value === undefined ? "" : serialize(value));

/**
 * The key tells when the request of a hook has changed: requests built the same way have the same key exactly when
 * they serialize the same.
 *
 * `useFetch(getUser.setParams({ userId }))` passes a new request with every render. Such a request is a variant of
 * the one it was made from: only its params, query params and payload differ, and core remembers its origin. Its key
 * is the key of the origin - serialized once for all its variants - with those three values and the cache, query and
 * abort keys the client mapped them to, so a render does not serialize the whole request to learn that nothing
 * changed. Any other request is serialized, once per instance.
 *
 * The one thing the key of a variant does not match is the key of an equal request which is not a variant, because
 * another setter was called after the values: `setParams(...).setRetry(3)` against `setRetry(3).setParams(...)`.
 * A component builds its request the same way with every render, so the two do not meet in one hook.
 */
export const getUpdateKey = (request: RequestInstance): string => {
  const origin = request.unstable_origin;

  if (!origin) {
    return getSerializedKey(request);
  }

  // The parts are JSON texts, which end where they end, so no two sets of values give the same text
  const values = `${serializeValue(request.params)}|${serializeValue(request.queryParams)}|${serializeValue(request.payload)}`;
  // The keys come from the key mappers of the client when the variant is made, and a mapper can be replaced since
  const keys = `${serializeKey(request.cacheKey)}|${serializeKey(request.queryKey)}|${serializeKey(request.abortKey)}`;
  // The mock is set in place, on the variant as well
  const mock = `${request.isMockerEnabled ? 1 : 0}${request.unstable_mock ? 1 : 0}`;

  return `${getSerializedKey(origin)}|${values}|${keys}|${mock}`;
};
