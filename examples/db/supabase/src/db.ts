import { createClient } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { createSocketClient } from "@hyper-fetch/sockets";
import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";
import type { SupabaseChange, SupabaseChangesPayload } from "@hyper-fetch/supabase";
import { supabaseCollection } from "@hyper-fetch/supabase/db";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { fakeRealtime } from "./fake-realtime";

/**
 * Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` to use your project's `tasks` table. Without them, `server.ts` and
 * `fake-realtime.ts` stand in for PostgREST and Realtime in the browser.
 */
export const SUPABASE_URL: string | undefined = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_KEY ?? "";

/** Reads and writes go through PostgREST, the project's REST API, with the project key in `apikey` */
export const client = createClient({ url: `${SUPABASE_URL ?? "https://project.supabase.example"}/rest/v1` })
  .setAdapter(PostgrestAdapter())
  .onAuth((request) => request.setHeaders({ ...request.headers, apikey: SUPABASE_KEY }));

/** Changes come from Realtime, over the supabase-js client the app already has */
const realtime = SUPABASE_URL ? createSupabaseClient(SUPABASE_URL, SUPABASE_KEY) : fakeRealtime;
export const socket = createSocketClient({ url: SUPABASE_URL ?? "fake", adapter: SupabaseSocketAdapter(realtime) });

/** The row type. `id` is optional because Postgres generates it: inserts leave it out and the response brings it. */
const TaskSchema = z.object({
  id: z.number().optional(),
  project: z.enum(["web", "mobile"]),
  title: z.string().min(1),
  done: z.boolean(),
});
export type Task = z.infer<typeof TaskSchema>;

/**
 * One call declares the loads, reads by key and writes of `tasks`, and keeps the loaded rows live with Realtime.
 * `project` never changes on a task, so a list of one project listens to `project=eq.<name>` only.
 */
const Task = supabaseCollection(TaskSchema, { client, socket, table: "tasks", key: "id", stable: ["project"] });

export const db = createDb({ task: Task });

/** Every change of the table, for the log on the page */
export const onTaskChange = socket.createListener<SupabaseChange<Task>, SupabaseChangesPayload | undefined>()({
  topic: "tasks",
});
