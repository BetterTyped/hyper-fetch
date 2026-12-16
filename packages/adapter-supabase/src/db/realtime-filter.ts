import type { ComparisonNode } from "@hyper-fetch/db";

/** Realtime accepts at most 100 values in an `in` filter */
export const maxInValues = 100;

/**
 * Whether Realtime reads a value in a filter the way the client compares it. Older Realtime servers do not unquote
 * values, so a string with a comma, a parenthesis, a quote, a backslash or whitespace is never sent.
 */
const isPlain = (value: unknown): value is string | number | boolean | bigint => {
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value === "string") {
    return /^[^\s",()\\]+$/.test(value);
  }
  return typeof value === "boolean" || typeof value === "bigint";
};

/**
 * The Realtime filter for a subset: its first `eq`, or else its first `inArray`, on a stable field. Realtime checks a
 * filter against the new row only, so a filter on a field that can change would never tell the channel that a row
 * left. A stable field never changes after insert, so every row of the subset matches the filter for good, and every
 * other condition runs on the client.
 *
 * Returns `undefined` when no condition can be sent, and the subset listens to the whole table.
 */
export const getRealtimeFilter = (
  conditions: readonly ComparisonNode[],
  stable: ReadonlySet<string>,
): string | undefined => {
  const onStable = conditions.filter((condition) => stable.has(condition.field));
  const equal = onStable.find((condition) => condition.op === "eq" && isPlain(condition.value));
  if (equal) {
    return `${equal.field}=eq.${String(equal.value)}`;
  }
  const listed = onStable.find((condition) => {
    if (condition.op !== "inArray") {
      return false;
    }
    const values = condition.value as readonly unknown[];
    return values.length > 0 && values.length <= maxInValues && values.every(isPlain);
  });
  if (listed) {
    return `${listed.field}=in.(${(listed.value as readonly unknown[]).map(String).join(",")})`;
  }
  return undefined;
};
