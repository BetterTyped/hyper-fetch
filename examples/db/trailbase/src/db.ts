import { createClient } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import { createSocketClient } from "@hyper-fetch/sockets";
import { TrailBaseSocketAdapter } from "@hyper-fetch/trailbase";
import { trailbaseCollection } from "@hyper-fetch/trailbase/db";
import { z } from "zod";

import { serveInBrowser, subscriptionFetch } from "./server";

/**
 * Set `VITE_TRAILBASE_URL` to use your own TrailBase with the `todos` record API from the README. Without it,
 * `server.ts` answers the requests and streams the changes in the browser.
 */
export const TRAILBASE_URL: string | undefined = import.meta.env
  .VITE_TRAILBASE_URL;
const url = TRAILBASE_URL ?? "https://trailbase.example";

/** Requests to the record API go through the default fetch adapter */
export const client = createClient({ url });

/** The subscription stream of the record API. Without a server, its `fetch` is the one of `server.ts`. */
export const socket = createSocketClient({
  url,
  adapter: TrailBaseSocketAdapter(),
  adapterOptions: TRAILBASE_URL ? {} : { fetch: subscriptionFetch },
});

if (!TRAILBASE_URL) {
  serveInBrowser(client);
}

/** The row type. `id` is optional because TrailBase assigns it, and `done` is `0` or `1`, as SQLite stores booleans. */
const TodoSchema = z.object({
  id: z.number().optional(),
  title: z.string().min(1),
  done: z.number(),
  created: z.number(),
});
export type Todo = z.infer<typeof TodoSchema>;

/** One call declares the loads, the reads by key, the writes and the live changes of the `todos` record API */
const Todo = trailbaseCollection(TodoSchema, {
  client,
  socket,
  api: "todos",
  key: "id",
});

export const db = createDb({ todo: Todo });
