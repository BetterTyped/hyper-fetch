import type { ComparisonOperator, SortDirection } from "@hyper-fetch/db";

/**
 * One part of a list query, as the collection's loader adds it to the request's query params. The parts of a query
 * add up, because the db joins array query params, and the request turns them into TrailBase's query string when it
 * is sent.
 */
export type TrailBaseQueryPart =
  | { where: { field: string; op: ComparisonOperator; value: unknown } }
  | { order: { field: string; direction: SortDirection } }
  /** The query's own page size, sent with `count=true`, so the response tells whether more records follow */
  | { limit: number }
  /** Loads the page after this record, in the query's order */
  | { after: Record<string, unknown> };

type Filter = { column: string; op: string; value: string } | { and: Filter[] } | { or: Filter[] };

const operators: Record<Exclude<ComparisonOperator, "inArray">, string> = {
  eq: "$eq",
  gt: "$gt",
  gte: "$gte",
  lt: "$lt",
  lte: "$lte",
};

const isEmpty = (value: unknown) => value === null || value === undefined;

/** Values travel as text. SQLite stores booleans as `1` and `0`, and a date as the ISO text it was written with. */
const toText = (value: unknown): string => {
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
};

const isNull = (column: string): Filter => ({ column, op: "$is", value: "NULL" });

const isNotNull = (column: string): Filter => ({ column, op: "$is", value: "!NULL" });

const equals = (column: string, value: unknown): Filter => {
  return isEmpty(value) ? isNull(column) : { column, op: "$eq", value: toText(value) };
};

const toFilter = ({ field, op, value }: { field: string; op: ComparisonOperator; value: unknown }, key: string) => {
  if (op === "eq") {
    return equals(field, value);
  }
  if (op === "inArray") {
    const values = value as readonly unknown[];
    // An empty list matches nothing, and no record has a missing key
    return values.length === 0 ? isNull(key) : { or: values.map((item) => equals(field, item)) };
  }
  return { column: field, op: operators[op], value: toText(value) };
};

/**
 * The records after `record` in `order`, which ends with the key so every record has its own place. A record comes
 * after when it equals `record` on the first fields and comes after it on the next one. Like the db and SQLite, a
 * missing value sorts first in ascending order and last in descending order.
 */
const toAfterFilter = (
  record: Record<string, unknown>,
  order: { field: string; direction: SortDirection }[],
  key: string,
) => {
  const ways: Filter[] = [];
  order.forEach(({ field, direction }, index) => {
    const same = order.slice(0, index).map((previous) => equals(previous.field, record[previous.field]));
    const value = record[field];
    if (direction === "asc") {
      ways.push({ and: [...same, isEmpty(value) ? isNotNull(field) : { column: field, op: "$gt", value: toText(value) }] });
    } else if (!isEmpty(value)) {
      ways.push({ and: [...same, { column: field, op: "$lt", value: toText(value) }] });
      // The key is never missing
      if (field !== key) {
        ways.push({ and: [...same, isNull(field)] });
      }
    }
  });
  return { or: ways };
};

const appendFilter = (params: URLSearchParams, path: string, filter: Filter) => {
  if ("and" in filter) {
    filter.and.forEach((item, index) => appendFilter(params, `${path}[$and][${index}]`, item));
  } else if ("or" in filter) {
    filter.or.forEach((item, index) => appendFilter(params, `${path}[$or][${index}]`, item));
  } else {
    params.append(`${path}[${filter.column}][${filter.op}]`, filter.value);
  }
};

/**
 * Turns the parts of a list query into TrailBase's query string. Conditions become `filter[...]` params, the order
 * ends with the key, and a page after a record becomes conditions on the order's fields (keyset pagination), so every
 * order pages, not only the key's. A page holds `pageSize` records, or the query's limit, which also asks for the
 * count of the records from the page on.
 */
export const toTrailBaseQuery = (
  parts: readonly TrailBaseQueryPart[],
  { key, pageSize }: { key: string; pageSize: number },
): string => {
  const conditions: Filter[] = [];
  const order: { field: string; direction: SortDirection }[] = [];
  let limit: number | undefined;
  let after: Record<string, unknown> | undefined;
  parts.forEach((part) => {
    if ("where" in part) {
      conditions.push(toFilter(part.where, key));
    } else if ("order" in part) {
      order.push(part.order);
    } else if ("limit" in part) {
      ({ limit } = part);
    } else {
      ({ after } = part);
    }
  });
  if (!order.some(({ field }) => field === key)) {
    order.push({ field: key, direction: "asc" });
  }

  const params = new URLSearchParams();
  if (conditions.length > 0) {
    appendFilter(params, "filter", { and: conditions });
  }
  if (after) {
    // A second top-level group, which TrailBase joins with the conditions by AND
    appendFilter(params, "filter", toAfterFilter(after, order, key));
  }
  params.append("order", order.map(({ field, direction }) => (direction === "desc" ? `-${field}` : field)).join(","));
  params.append("limit", String(limit ?? pageSize));
  if (limit !== undefined) {
    params.append("count", "true");
  }
  return params.toString();
};
