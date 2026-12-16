import { postgrestQueryParams, type PostgrestQueryParams } from "@hyper-fetch/postgrest";

import { client, POSTGREST_URL, type Task } from "./db";

/**
 * Logs every request the db sends, and without `VITE_POSTGREST_URL` answers it like PostgREST over this table, with
 * `setMock`. It knows the filters this page sends: `eq`, `in`, `order` and `limit`.
 */
type Row = Required<Task>;

let rows: Row[] = [
  { id: 1, title: "Write the migration", done: true, priority: 1 },
  { id: 2, title: "Review row level security", done: false, priority: 1 },
  { id: 3, title: "Add the tasks page", done: false, priority: 2 },
  { id: 4, title: "Tidy the seed data", done: false, priority: 3 },
];
let nextId = rows.length + 1;

const listeners = new Set<(line: string) => void>();

/** Calls `listener` with each request as PostgREST receives it, such as `GET /tasks?done=eq.false` */
export const onRequestSent = (listener: (line: string) => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const valueOf = (filter: string) => filter.slice(filter.indexOf(".") + 1);

const matches = (row: Row, [field, filter]: readonly [string, string]) => {
  const cell = String(row[field as keyof Row]);
  if (filter.startsWith("eq.")) return cell === valueOf(filter);
  if (filter.startsWith("in.")) {
    const list = valueOf(filter).slice(1, -1).split(",");
    return list.map((item) => item.replace(/^"|"$/g, "")).includes(cell);
  }
  return true;
};

const answer = (method: string, params: PostgrestQueryParams, payload: unknown) => {
  const filters = params.filter(([name]) => !["select", "order", "limit"].includes(name));
  const selected = rows.filter((row) => filters.every((filter) => matches(row, filter)));

  if (method === "GET") {
    const orders = params.filter(([name]) => name === "order").map(([, value]) => value.split("."));
    const sorted = [...selected].sort((a, b) => {
      for (const [field, direction] of orders) {
        const [x, y] = [a[field as keyof Row], b[field as keyof Row]];
        if (x !== y) return (x < y ? -1 : 1) * (direction === "desc" ? -1 : 1);
      }
      return 0;
    });
    const limit = params.find(([name]) => name === "limit");
    return { data: limit ? sorted.slice(0, Number(limit[1])) : sorted, status: 200 };
  }
  if (method === "POST") {
    const input = payload as Partial<Row>;
    // Titles are unique, as a unique index makes them in the SQL in the README
    if (rows.some((row) => row.title === input.title)) {
      const message = `duplicate key value violates unique constraint "tasks_title_key"`;
      return { error: { code: "23505", message }, status: 409 };
    }
    const row: Row = { done: false, priority: 2, title: "", ...input, id: nextId++ };
    rows = [...rows, row];
    return { data: [row], status: 201 };
  }
  if (method === "PATCH") {
    const changes = payload as Partial<Row>;
    const updated = selected.map((row) => ({ ...row, ...changes }));
    rows = rows.map((row) => updated.find((item) => item.id === row.id) ?? row);
    return { data: updated, status: 200 };
  }
  rows = rows.filter((row) => !selected.includes(row));
  return { data: null, status: 204 };
};

client.onRequest((request) => {
  const params: PostgrestQueryParams = request.queryParams ?? [];
  const line = `${request.method} ${request.endpoint}${decodeURIComponent(postgrestQueryParams(params))}`;
  listeners.forEach((listener) => listener(line));

  if (POSTGREST_URL) return request;
  // Slow enough to see a write on screen before the answer arrives
  return request.setMock(({ request: sent }) => answer(sent.method, sent.queryParams ?? [], sent.payload), {
    responseTime: 600,
  });
});
