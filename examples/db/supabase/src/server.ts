import type { PostgrestQueryParams } from "@hyper-fetch/postgrest";

import { client, SUPABASE_URL, type Task } from "./db";
import { publish } from "./fake-realtime";

/**
 * Without `VITE_SUPABASE_URL`, answers every request like PostgREST over the `tasks` table, with `setMock`, and
 * publishes each write to the fake Realtime. The rows live in localStorage, so every open tab shares them like a
 * database. It knows the filters the db sends here: `eq`, `in`, `order` and `limit`.
 */
type Row = Required<Task>;

const storageKey = "hyper-fetch-db-supabase";
const seed: Row[] = [
  { id: 1, project: "web", title: "Ship the sign-in page", done: true },
  { id: 2, project: "web", title: "Review row level security", done: false },
  { id: 3, project: "mobile", title: "Add push notifications", done: false },
  { id: 4, project: "mobile", title: "Fix the offline banner", done: false },
];

const read = (): Row[] => JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? seed;
const save = (rows: Row[]) => localStorage.setItem(storageKey, JSON.stringify(rows));

/** Realtime's message for a write. Without `REPLICA IDENTITY FULL`, the old row holds only the primary key. */
const change = (eventType: "INSERT" | "UPDATE" | "DELETE", row: Row) => {
  const commit = { schema: "public", table: "tasks", commit_timestamp: new Date().toISOString(), errors: null };
  if (eventType === "INSERT") publish({ ...commit, eventType, new: row, old: {} });
  else if (eventType === "UPDATE") publish({ ...commit, eventType, new: row, old: { id: row.id } });
  else publish({ ...commit, eventType, new: {}, old: { id: row.id } });
};

const matches = (row: Row, [field, filter]: readonly [string, string]) => {
  const cell = String(row[field as keyof Row]);
  const value = filter.slice(filter.indexOf(".") + 1);
  if (filter.startsWith("eq.")) return cell === value;
  if (filter.startsWith("in.")) return value.slice(1, -1).split(",").includes(cell);
  return true;
};

const answer = (method: string, params: PostgrestQueryParams, payload: unknown) => {
  const rows = read();
  const filters = params.filter(([name]) => !["select", "order", "limit"].includes(name));
  const selected = rows.filter((row) => filters.every((filter) => matches(row, filter)));

  if (method === "GET") {
    const limit = params.find(([name]) => name === "limit");
    const sorted = [...selected].sort((a, b) => a.id - b.id);
    return { data: limit ? sorted.slice(0, Number(limit[1])) : sorted, status: 200 };
  }
  if (method === "POST") {
    const row: Row = { done: false, project: "web", title: "", ...(payload as Partial<Row>), id: Date.now() };
    save([...rows, row]);
    change("INSERT", row);
    return { data: [row], status: 201 };
  }
  if (method === "PATCH") {
    const updated = selected.map((row) => ({ ...row, ...(payload as Partial<Row>) }));
    save(rows.map((row) => updated.find((item) => item.id === row.id) ?? row));
    updated.forEach((row) => change("UPDATE", row));
    return { data: updated, status: 200 };
  }
  save(rows.filter((row) => !selected.includes(row)));
  selected.forEach((row) => change("DELETE", row));
  return { data: null, status: 204 };
};

client.onRequest((request) => {
  if (SUPABASE_URL) return request;
  return request.setMock(({ request: sent }) => answer(sent.method, sent.queryParams ?? [], sent.payload), {
    responseTime: 300,
  });
});
