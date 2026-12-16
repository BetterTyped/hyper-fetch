---
name: hyper-fetch-supabase
description:
  Supabase Realtime for HyperFetch (`@hyper-fetch/supabase`) - SupabaseSocketAdapter, a socket adapter that turns a
  table's `postgres_changes` (INSERT, UPDATE, DELETE) into listener events over the app's supabase-js client, and
  supabaseCollection from `@hyper-fetch/supabase/db`, a live `@hyper-fetch/db` collection for a Supabase table that
  PostgREST loads and writes and Realtime keeps current, with Realtime filters on `stable` columns. Use when the user
  imports `@hyper-fetch/supabase`, wants live lists or live queries over Supabase tables, listens to Supabase Realtime
  database changes with HyperFetch sockets, asks why a Supabase list keeps a row that no longer matches, why a filtered
  Realtime channel misses deletes, or how to make a db collection update when other users change a table.
---

# HyperFetch Supabase

`@hyper-fetch/supabase` connects HyperFetch to Supabase Realtime. It has two entries:

- `@hyper-fetch/supabase`: `SupabaseSocketAdapter(client)`, a socket adapter over a supabase-js client.
- `@hyper-fetch/supabase/db`: `supabaseCollection`, the `postgrestCollection` preset plus Realtime syncs.

For sockets and listeners read `hyper-fetch-sockets`. For the PostgREST client, queries and writes read
`hyper-fetch-postgrest`. For collections read `hyper-fetch-db`.

## Install and set up

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/supabase @supabase/supabase-js
npm install @hyper-fetch/db @hyper-fetch/postgrest # for supabaseCollection
```

```ts
import { createClient } from "@supabase/supabase-js";
import { Socket } from "@hyper-fetch/sockets";
import { SupabaseSocketAdapter } from "@hyper-fetch/supabase";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
export const socket = new Socket({ url: SUPABASE_URL, adapter: SupabaseSocketAdapter(supabase) });
```

`SupabaseSocketAdapter` is a factory: call it with the client the app creates. It accepts a `SupabaseClient`, a
`RealtimeClient`, or any object with their `channel` and `removeChannel` methods (`SupabaseRealtimeClient`). The
signed-in user, the key and the WebSocket stay the client's. Option: `adapterOptions: { autoConnect }`, default `true`.

## Listeners

```ts
import type { SupabaseChange, SupabaseChangesPayload } from "@hyper-fetch/supabase";

const onPostChange = socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload | undefined>()({
  topic: "posts",
});

const stop = onPostChange
  .setPayload({ event: "UPDATE", filter: "team_id=eq.1" })
  .listen(({ data, extra }) => console.log(data.eventType, data.new, data.old, extra.channel));
```

- The topic is the table. The payload is `{ event?, schema?, filter? }`: `event` is
  `"*" | "INSERT" | "UPDATE" | "DELETE"` (default `"*"`), `schema` defaults to `"public"`, `filter` is a Realtime filter
  such as `team_id=eq.1` or `id=in.(1,2,3)`. Put `| undefined` in the payload type to listen without a payload.
- `data` is `SupabaseChange<Row>`: `eventType`, `new`, `old`, `schema`, `table`, `commit_timestamp`, `errors`. An
  insert's `new` is the row; an update's `new` is `Partial<Row>` (unchanged large values are left out); `old` is the
  primary key unless the table has `REPLICA IDENTITY FULL`.
- Listeners with the same table, schema, event and filter share one channel. `onStart` runs when Realtime confirms the
  subscription.
- The server refusing a subscription (table not in the `supabase_realtime` publication, bad filter) ends it after about
  5 seconds: `onEnd` and `socket.onError` get a `SupabaseSubscriptionError`.
- A channel that fails, times out or closes after it started is a lost connection: the socket reconnects and every
  channel starts again. Realtime keeps no history, so reload what you show after a reconnect.
- `emit` throws: the adapter only receives. `socket.disconnect()` closes only the adapter's channels.

## supabaseCollection

```ts
import { Client } from "@hyper-fetch/core";
import { and, createDb, eq, gte } from "@hyper-fetch/db";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { supabaseCollection } from "@hyper-fetch/supabase/db";

const client = new Client({ url: `${SUPABASE_URL}/rest/v1` })
  .setAdapter(PostgrestAdapter())
  .onAuth((request) => request.setHeaders({ ...request.headers, apikey: SUPABASE_PUBLISHABLE_KEY }));

const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
export const db = createDb({ post: Post });

const query = db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 3)));
// GET /posts?team_id=eq.1&likes=gte.3, then Realtime channels on team_id=eq.1
```

Options: every `postgrestCollection` option (`client` on `PostgrestAdapter`, `table`, `key`, `version?`, `select?`,
`compare?`, `gcTime?`), plus `socket` (its adapter must be `SupabaseSocketAdapter`, or the preset throws a `TypeError`)
and `stable?`, the columns that never change after insert.

- Without a schema, use the types `supabase gen types` writes:
  `supabaseCollection(rowType<Posts["Row"], Posts["Insert"]>(), { ... })` with
  `type Posts = Database["public"]["Tables"]["posts"]`. `insert` takes `Insert`, where columns with defaults are
  optional. `Database` has no primary keys, so `key` stays in the options. Rows are not validated.
- INSERT writes the new row. UPDATE changes the fields it carries; an update of a row the collection does not hold (a
  row that moved into a list) loads that row by key. DELETE removes the row.
- A list whose query sets a `stable` column with `eq` or `inArray` (up to 100 plain values) listens through a channel
  filtered on it. Every other list listens to the whole table on one shared channel, and checks its other conditions on
  the client, so a row that stops matching leaves the list.
- Deletes come on one unfiltered DELETE channel per table: Realtime checks a delete's filter against the old row, which
  is only the primary key without `REPLICA IDENTITY FULL`.
- With `select`, or for a row over Realtime's size limit (`errors` set), inserted and updated rows are loaded by key.
- After a reconnect the lists the syncs keep live reload, because Realtime keeps no history.
- Rows read by key alone (`findOne`) stay current through the lists that hold them, not a channel of their own.
- Writes, filters, orders and embedded resources are `postgrestCollection`'s. See `hyper-fetch-postgrest`.

## Mistakes to avoid

- Declaring a column that can change as `stable`. Realtime checks a filter against the new row only, so it never tells a
  channel that a row left its filter: the row stays in lists it no longer matches until they reload.
- Forgetting `alter publication supabase_realtime add table <table>;`: the subscription is refused after a few seconds.
- Filtering a listener and expecting deletes: they reach a filtered channel only with `REPLICA IDENTITY FULL`.
- Expecting a missed change after a reconnect: Realtime does not replay. Reload, as the collection does.
- Sending the user's token only to supabase-js: PostgREST requests need it too, in `onAuth`.
