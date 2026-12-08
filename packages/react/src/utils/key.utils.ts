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
 * slower. Requests without a `BigInt` give the same result without it, so it is used only when the plain
 * serialization refuses the value.
 */
const serializeRequest = (request: RequestInstance): string => {
  const json = request.toJSON();
  try {
    return JSON.stringify(json);
  } catch {
    return JSON.stringify(json, keyReplacer);
  }
};

type UpdateKeyEntry = { key: string; isMockerEnabled: boolean; hasMock: boolean };

/**
 * The key tells when the request of a hook has changed. Building it means serializing the whole request, so it is
 * kept for the instance - a request passed again (created outside of the component or memoized) is not serialized
 * with every render. Requests are immutable, apart from their mock, which is set in place and so it is checked.
 * Other instances are still compared by their values, as their keys are built from them.
 */
const updateKeys = new WeakMap<RequestInstance, UpdateKeyEntry>();
export const getUpdateKey = (request: RequestInstance): string => {
  const { isMockerEnabled } = request;
  const hasMock = !!request.unstable_mock;
  const entry = updateKeys.get(request);

  if (entry && entry.isMockerEnabled === isMockerEnabled && entry.hasMock === hasMock) {
    return entry.key;
  }

  const key = serializeRequest(request);
  updateKeys.set(request, { key, isMockerEnabled, hasMock });
  return key;
};
