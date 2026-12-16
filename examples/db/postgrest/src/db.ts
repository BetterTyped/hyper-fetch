import { createClient } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { postgrestCollection } from "@hyper-fetch/postgrest/db";
import { z } from "zod";

/**
 * Set `VITE_POSTGREST_URL` to use your own `tasks` table, and `VITE_POSTGREST_KEY` for Supabase. Without a URL,
 * `server.ts` answers every request in the browser.
 */
export const POSTGREST_URL: string | undefined = import.meta.env.VITE_POSTGREST_URL;
const API_KEY: string | undefined = import.meta.env.VITE_POSTGREST_KEY;

/** `PostgrestAdapter` sends query params as `[name, value]` pairs, so two filters on one column both arrive. */
export const client = createClient({ url: POSTGREST_URL ?? "https://postgrest.example" }).setAdapter(
  PostgrestAdapter(),
);

if (API_KEY) {
  // Supabase reads the project key from `apikey`, and the role from the token in `Authorization`
  client.onAuth((request) =>
    request.setHeaders({ ...request.headers, apikey: API_KEY, Authorization: `Bearer ${API_KEY}` }),
  );
}

/** The row type. `id` is optional because Postgres generates it: inserts leave it out and the response brings it. */
const TaskSchema = z.object({
  id: z.number().optional(),
  title: z.string().min(1),
  done: z.boolean(),
  priority: z.number().int().min(1).max(3),
});
export type Task = z.infer<typeof TaskSchema>;

/** One call declares the loads, the reads by key and the writes of the `tasks` table. */
const Task = postgrestCollection(TaskSchema, { client, table: "tasks", key: "id" });

export const db = createDb({ task: Task });
