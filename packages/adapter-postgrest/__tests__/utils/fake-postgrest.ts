import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";

/**
 * A PostgREST server in memory, for the specs that run without Docker. It serves the tables of
 * `__tests__/backend/seed.sql` and reads the parts of PostgREST's query syntax the preset sends. `pnpm test:backend`
 * runs the same specs against real PostgREST, which keeps this fake honest.
 */

type Row = Record<string, unknown>;

const seedUsers = (): Row[] => [
  { id: 1, name: "Ada" },
  { id: 2, name: "Linus" },
];

const seedPosts = (): Row[] => [
  { id: 1, team_id: 1, title: "Alpha", likes: 5, author_id: 1 },
  { id: 2, team_id: 1, title: "beta", likes: 3, author_id: 2 },
  { id: 3, team_id: 1, title: "Gamma", likes: 7, author_id: null },
  { id: 4, team_id: 2, title: 'Delta, with "quotes"', likes: 8, author_id: 1 },
  { id: 5, team_id: 2, title: "Epsilon (draft)", likes: 1, author_id: null },
];

const columns: Record<string, string[]> = {
  users: ["id", "name"],
  posts: ["id", "team_id", "title", "likes", "author_id"],
};

const tables: Record<string, Row[]> = { users: seedUsers(), posts: seedPosts() };

/** A row the fake wrote, for fakes of change streams that read its writes, such as Supabase Realtime */
export type FakeWrite = { table: string; type: "INSERT" | "UPDATE" | "DELETE"; old: Row | null; new: Row | null };

const writeListeners = new Set<(write: FakeWrite) => void>();

/** Calls `listener` with every row the fake inserts, updates or deletes, until the returned function is called */
export const onFakeWrite = (listener: (write: FakeWrite) => void) => {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
};

const notifyWrite = (write: FakeWrite) => writeListeners.forEach((listener) => listener(write));

export const resetFakePostgrest = () => {
  tables.users = seedUsers();
  tables.posts = seedPosts();
};

/** Splits on commas outside parentheses and double quotes */
const splitTopLevel = (text: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted && character === "\\") {
      current += character + text[index + 1];
      index += 1;
    } else {
      if (character === '"') {
        quoted = !quoted;
      } else if (!quoted && character === "(") {
        depth += 1;
      } else if (!quoted && character === ")") {
        depth -= 1;
      }
      if (character === "," && depth === 0 && !quoted) {
        parts.push(current);
        current = "";
      } else {
        current += character;
      }
    }
  }
  parts.push(current);
  return parts;
};

const unquote = (value: string) =>
  value.startsWith('"') ? value.slice(1, -1).replaceAll(/\\(.)/g, (_match, character: string) => character) : value;

/** Postgres compares a column with the text of a filter after casting it to the column's type */
const cast = (sample: unknown, value: string): unknown => (typeof sample === "number" ? Number(value) : value);

const compare = (left: unknown, right: unknown) => {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  const a = String(left);
  const b = String(right);
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const isNull = (value: unknown) => value === null || value === undefined;

/** One condition, such as `likes` and `gte.3`, or `not.is.null` */
const matches = (row: Row, column: string, filter: string): boolean => {
  if (filter.startsWith("not.")) {
    return !matches(row, column, filter.slice(4));
  }
  const dot = filter.indexOf(".");
  const op = filter.slice(0, dot);
  const operand = filter.slice(dot + 1);
  const value = row[column];
  if (op === "is") {
    return operand === "null" ? isNull(value) : String(value) === operand;
  }
  if (isNull(value)) {
    return false;
  }
  if (op === "in") {
    const inner = operand.slice(1, -1);
    if (!inner) {
      return false;
    }
    return splitTopLevel(inner).some((item) => compare(value, cast(value, unquote(item))) === 0);
  }
  const order = compare(value, cast(value, operand));
  switch (op) {
    case "eq": {
      return order === 0;
    }
    case "gt": {
      return order > 0;
    }
    case "gte": {
      return order >= 0;
    }
    case "lt": {
      return order < 0;
    }
    case "lte": {
      return order <= 0;
    }
    default: {
      throw new Error(`The fake PostgREST does not know the operator "${op}"`);
    }
  }
};

/** `(column.op.value,...)` of an `or` parameter */
const matchesOr = (row: Row, list: string) =>
  splitTopLevel(list.slice(1, -1)).some((item) => {
    const dot = item.indexOf(".");
    return matches(row, item.slice(0, dot), item.slice(dot + 1));
  });

const reserved = new Set(["select", "order", "limit", "offset", "or"]);

class PostgrestError extends Error {
  constructor(
    readonly status: number,
    readonly body: { code: string; message: string },
  ) {
    super(body.message);
    this.name = "PostgrestError";
  }
}

const filterRows = (table: string, url: URL) => {
  const rows = tables[table];
  const conditions: ((row: Row) => boolean)[] = [];
  url.searchParams.forEach((value, name) => {
    if (name === "or") {
      conditions.push((row) => matchesOr(row, value));
    } else if (!reserved.has(name)) {
      if (!columns[table].includes(name)) {
        throw new PostgrestError(400, { code: "42703", message: `column ${table}.${name} does not exist` });
      }
      conditions.push((row) => matches(row, name, value));
    }
  });
  return rows.filter((row) => conditions.every((condition) => condition(row)));
};

const orderRows = (rows: Row[], order: string | null) => {
  if (!order) {
    return rows;
  }
  const terms = order.split(",").map((term) => {
    const [column, direction = "asc", nulls] = term.split(".");
    const nullsFirst = nulls ? nulls === "nullsfirst" : direction === "desc";
    return { column, sign: direction === "desc" ? -1 : 1, nullsFirst };
  });
  return rows.toSorted((left, right) => {
    for (const { column, sign, nullsFirst } of terms) {
      const a = left[column];
      const b = right[column];
      if (isNull(a) || isNull(b)) {
        if (isNull(a) !== isNull(b)) {
          return isNull(a) === nullsFirst ? -1 : 1;
        }
      } else {
        const difference = compare(a, b) * sign;
        if (difference !== 0) {
          return difference;
        }
      }
    }
    return 0;
  });
};

/** `*` and embedded resources such as `author:users(*)`, read through the `<alias>_id` column */
const selectColumns = (table: string, rows: Row[], select: string | null) => {
  if (!select || select === "*") {
    return rows.map((row) => ({ ...row }));
  }
  return rows.map((row) => {
    const result: Row = {};
    splitTopLevel(select).forEach((part) => {
      const embedded = /^(\w+):(\w+)\(\*\)$/.exec(part);
      if (embedded) {
        const [, alias, target] = embedded;
        const id = row[`${alias}_id`];
        const found = tables[target].find((candidate) => candidate.id === id);
        result[alias] = found ? { ...found } : null;
      } else if (part === "*") {
        Object.assign(result, row);
      } else {
        result[part] = row[part];
      }
    });
    return result;
  });
};

type Written = { table: string; rows: Row[]; url: URL; request: Request; status: number };

const respond = ({ table, rows, url, request, status }: Written) => {
  if (!request.headers.get("prefer")?.includes("return=representation")) {
    return new HttpResponse(null, { status: 204 });
  }
  return HttpResponse.json(selectColumns(table, rows, url.searchParams.get("select")), { status });
};

const handle = async (table: string, request: Request) => {
  const url = new URL(request.url);
  try {
    if (request.method === "GET") {
      const limit = url.searchParams.get("limit");
      const ordered = orderRows(filterRows(table, url), url.searchParams.get("order"));
      const limited = limit === null ? ordered : ordered.slice(0, Number(limit));
      return HttpResponse.json(selectColumns(table, limited, url.searchParams.get("select")));
    }
    if (request.method === "POST") {
      const body = (await request.json()) as Row | Row[];
      const inserted = (Array.isArray(body) ? body : [body]).map((values) => {
        if (table === "posts" && (typeof values.title !== "string" || !values.title)) {
          throw new PostgrestError(400, { code: "23502", message: 'null value in column "title" violates not-null' });
        }
        const nextId = Math.max(0, ...tables[table].map((row) => row.id as number)) + 1;
        const row: Row = { id: nextId, likes: 0, author_id: null, ...values };
        if (tables[table].some((existing) => existing.id === row.id)) {
          throw new PostgrestError(409, { code: "23505", message: "duplicate key value violates unique constraint" });
        }
        tables[table].push(row);
        notifyWrite({ table, type: "INSERT", old: null, new: { ...row } });
        return row;
      });
      return respond({ table, rows: inserted, url, request, status: 201 });
    }
    if (request.method === "PATCH") {
      const changes = (await request.json()) as Row;
      const updated = filterRows(table, url).map((row) => {
        const old = { ...row };
        Object.assign(row, changes);
        notifyWrite({ table, type: "UPDATE", old, new: { ...row } });
        return row;
      });
      return respond({ table, rows: updated, url, request, status: 200 });
    }
    const removed = new Set(filterRows(table, url));
    tables[table] = tables[table].filter((row) => !removed.has(row));
    removed.forEach((row) => notifyWrite({ table, type: "DELETE", old: { ...row }, new: null }));
    return respond({ table, rows: [...removed], url, request, status: 200 });
  } catch (error) {
    if (error instanceof PostgrestError) {
      return HttpResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
};

export const createFakePostgrest = (url: string) => {
  const route = (table: string) => `${url}/${table}`;
  return setupServer(
    ...Object.keys(columns).flatMap((table) => [
      http.get(route(table), ({ request }) => handle(table, request)),
      http.post(route(table), ({ request }) => handle(table, request)),
      http.patch(route(table), ({ request }) => handle(table, request)),
      http.delete(route(table), ({ request }) => handle(table, request)),
    ]),
  );
};
