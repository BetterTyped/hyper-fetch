import type { ComparisonOperator, Notation, SortDirection } from "@hyper-fetch/db";

import type { PostgrestQueryParam, PostgrestQueryParams } from "../adapter/query-params";

const isEmpty = (value: unknown) => value === null || value === undefined;

/** A value as PostgREST reads it after an operator, such as the `5` of `eq.5` */
export const formatValue = (value: unknown): string => {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
};

/** A value in a list, such as `in.(...)`. Strings are quoted, so commas, dots and parentheses stay inside them. */
const formatListValue = (value: unknown): string => {
  if (typeof value === "string" || value instanceof Date) {
    return `"${formatValue(value).replaceAll(/["\\]/g, (character) => `\\${character}`)}"`;
  }
  return formatValue(value);
};

/** `in.(...)` for a list of values, without nulls */
export const formatIn = (values: readonly unknown[]): string => `in.(${values.map(formatListValue).join(",")})`;

/**
 * The query params of one condition. They match what the db's operators match on the client: `eq` on `null` is
 * `is.null`, a list may hold `null`, and an ordered comparison matches only present values, which follow `null`.
 */
export const filterParams = (field: string, op: ComparisonOperator, value: unknown): PostgrestQueryParam[] => {
  if (op === "eq") {
    return [[field, isEmpty(value) ? "is.null" : `eq.${formatValue(value)}`]];
  }
  if (op === "inArray") {
    const values = value as readonly unknown[];
    const present = values.filter((item) => !isEmpty(item));
    if (present.length === values.length) {
      return [[field, formatIn(values)]];
    }
    if (present.length === 0) {
      return [[field, "is.null"]];
    }
    return [["or", `(${field}.is.null,${field}.${formatIn(present)})`]];
  }
  if (isEmpty(value)) {
    // Every present value follows `null`, so `gt` and `gte` match them all, and `lt` and `lte` match nothing
    return op === "gt" || op === "gte"
      ? [[field, "not.is.null"]]
      : [
          [field, "is.null"],
          [field, "not.is.null"],
        ];
  }
  return [[field, `${op}.${formatValue(value)}`]];
};

/** `nulls` sort first on the client, so they come first ascending and last descending */
export const orderParam = (field: string, direction: SortDirection): PostgrestQueryParam => [
  "order",
  `${field}.${direction}.${direction === "asc" ? "nullsfirst" : "nullslast"}`,
];

/** Splits a `select` on commas outside parentheses */
const splitSelect = (select: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of select) {
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
    }
    if (character === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current);
  return parts;
};

/**
 * The fields a `select` fills with embedded resources, such as `author` for `*,author:users(*)` or `users` for
 * `*,users!author_id(name)`. Spread embeds (`...users(name)`) add no field of their own.
 */
export const embeddedFields = (select?: string): string[] => {
  if (!select) {
    return [];
  }
  return splitSelect(select)
    .map((part) => part.trim())
    .filter((part) => part.includes("(") && !part.startsWith("..."))
    .map((part) => {
      const head = part.slice(0, part.indexOf("("));
      const alias = head.includes(":") ? head.slice(0, head.indexOf(":")) : head;
      return alias.split("!")[0].trim();
    });
};

const operators: ComparisonOperator[] = ["eq", "gt", "gte", "lt", "lte", "inArray"];

/** How a PostgREST list loader sends every operator and order */
export const postgrestNotation: Notation = {
  where: Object.fromEntries(
    operators.map((op) => [
      op,
      (field: string, value: unknown) => ({ queryParams: filterParams(field, op, value) as PostgrestQueryParams }),
    ]),
  ),
  orderBy: (field, direction) => ({ queryParams: [orderParam(field, direction)] as PostgrestQueryParams }),
};
