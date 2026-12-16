import { Client } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import type { DbErrorEvent } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { inject } from "vitest";
import { z } from "zod";

import { TrailBaseSocketAdapter } from "../../src";
import { trailbaseCollection } from "../../src/db";

export const url = inject("trailbaseUrl");

/** The key is optional on insert, so the server can assign it */
export const TodoSchema = z.object({
  id: z.number().optional(),
  team: z.string(),
  title: z.string().min(1),
  priority: z.number().nullable(),
  done: z.number(),
});

export type Todo = z.output<typeof TodoSchema>;

export const NoteSchema = z.object({ id: z.string().optional(), team: z.string(), body: z.string() });

let teams = 0;

/** Every spec writes rows of its own team, so specs on the shared server never see each other's rows */
export const nextTeam = () => {
  teams += 1;
  return `team-${Date.now()}-${teams}`;
};

/** Another client of the same server, writing through the record API with plain `fetch` */
export const server = {
  create: async (api: string, records: Record<string, unknown> | Record<string, unknown>[]) => {
    const response = await fetch(`${url}/api/records/v1/${api}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(records),
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { ids: string[] }).ids;
  },
  update: async (api: string, id: string | number, changes: Record<string, unknown>) => {
    const response = await fetch(`${url}/api/records/v1/${api}/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(changes),
    });
    expect(response.status).toBe(200);
  },
  remove: async (api: string, id: string | number) => {
    const response = await fetch(`${url}/api/records/v1/${api}/${encodeURIComponent(id)}`, { method: "DELETE" });
    expect(response.status).toBe(200);
  },
  list: async (team: string) => {
    const response = await fetch(`${url}/api/records/v1/todos?filter[team]=${team}&limit=1024`);
    return ((await response.json()) as { records: Todo[] }).records;
  },
  read: async (api: string, id: string | number) => {
    const response = await fetch(`${url}/api/records/v1/${api}/${encodeURIComponent(id)}`);
    return response.status === 404 ? null : ((await response.json()) as Record<string, unknown>);
  },
};

/** A db with a todo and a note collection on the server, with or without a socket */
export const setup = ({ live = true, pageSize }: { live?: boolean; pageSize?: number } = {}) => {
  const client = new Client({ url });
  const socket = live ? new Socket({ url, adapter: TrailBaseSocketAdapter(), reconnectTime: 50 }) : undefined;
  const db = createDb({
    todo: trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id", pageSize }),
    note: trailbaseCollection(NoteSchema, { client, socket, api: "notes", key: "id" }),
  });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return {
    client,
    socket,
    db,
    errors,
    destroy: () => {
      db.destroy();
      socket?.destroy();
    },
  };
};

/** Waits for an assertion on the server's answers, which take a few round trips */
export const eventually = (assertion: () => void) => vi.waitFor(assertion, { timeout: 5000, interval: 20 });
