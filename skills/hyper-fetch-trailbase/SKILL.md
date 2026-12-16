---
name: hyper-fetch-trailbase
description: TrailBase for HyperFetch (`@hyper-fetch/trailbase`) - TrailBaseSocketAdapter, a @hyper-fetch/sockets adapter for the
  record API subscriptions (`/api/records/v1/<api>/subscribe/*`) with change events and sequence numbers, and
  trailbaseCollection from `@hyper-fetch/trailbase/db`, a live `@hyper-fetch/db` collection for a TrailBase record API.
  Use when the user talks to TrailBase, imports `@hyper-fetch/trailbase`, wants TrailBase realtime changes in
  listeners or React, a db collection, live queries, keyset pages or optimistic writes over a TrailBase record API, or
  asks how db filters map to TrailBase's `filter[...]` params.
---

# HyperFetch TrailBase

`@hyper-fetch/trailbase` connects HyperFetch to [TrailBase](https://trailbase.io) 0.37+, a server on SQLite whose record
APIs list, read, write and stream changes of a table. It has two entries:

- `@hyper-fetch/trailbase`: `TrailBaseSocketAdapter()`, the socket adapter for record API subscriptions.
- `@hyper-fetch/trailbase/db`: `trailbaseCollection`, a whole `@hyper-fetch/db` collection for one record API.

Requests to the record API use the core client's default fetch adapter. For requests read the `hyper-fetch-core`
skill, for listeners `hyper-fetch-sockets`, and for collections, queries and writes `hyper-fetch-db`.

## Install and set up

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/trailbase
npm install @hyper-fetch/db # for trailbaseCollection
```

```ts
import { createClient } from "@hyper-fetch/core";
import { createSocketClient } from "@hyper-fetch/sockets";
import { TrailBaseSocketAdapter } from "@hyper-fetch/trailbase";

export const client = createClient({ url: "http://localhost:4000" }).onAuth((request) => request.setHeaders({ ...request.headers, Authorization: `Bearer ${getToken()}` }));
export const socket = createSocketClient({
  url: "http://localhost:4000",
  adapter: TrailBaseSocketAdapter(),
  adapterOptions: { headers: { Authorization: `Bearer ${getToken()}` } },
});
```

- `TrailBaseSocketAdapter` is a factory: call it. Both URLs are the server's origin, without `/api/records/v1`.
- `adapterOptions`: `headers` (sent with every subscription), `fetch` (the `fetch` for the streams, default the global
  one), `fetchOptions` (such as `credentials: "include"` for the auth cookie on another origin), `autoConnect` (default
  `true`).
- The record API needs `enable_subscriptions: true` in TrailBase's config for the socket, and ACLs that let the user
  read.

## Listeners without the db

```ts
import type { TrailBaseChangeEvent } from "@hyper-fetch/trailbase";

const onTodo = socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" });

const stop = onTodo.listen(({ data, extra }) => {
  if ("Insert" in data) addTodo(data.Insert);
  if ("Update" in data) replaceTodo(data.Update);
  if ("Delete" in data) removeTodo(data.Delete.id);
  console.log(extra.seq); // 1, 2, 3... per subscription
});
```

- Topic `"todos"` subscribes to the whole record API, `"todos/12"` to one record. The API name is the record API's
  name in the config, not the table's.
- Listener `queryParams` are TrailBase filters, such as `{ "filter[done][$eq]": 0 }`. TrailBase checks them against
  the new record only, so a record that stops matching sends nothing to that listener.
- Each event carries the whole record: the new one for `Insert` and `Update`, the removed one for `Delete`.
- Listeners with the same topic and query params share one stream. The subscription starts (`onStart`) when the server
  answers, and a refusal (`403`, or a forbidden error event) ends it (`onEnd`) with a `TrailBaseSubscriptionError`.
- TrailBase keeps no history. A gap in `seq`, a loss reported by the server, or a broken stream makes the adapter
  reconnect the socket with its reconnection settings. Events in between are gone: load the data again on
  `socket.onConnected`.
- The adapter only receives: `emit` throws.

## trailbaseCollection

```ts
import { and, createDb, eq, inArray } from "@hyper-fetch/db";
import { trailbaseCollection } from "@hyper-fetch/trailbase/db";

const Todo = trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id" });
export const db = createDb({ todo: Todo });

const query = db.todo.where((todo) => and(eq(todo.done, 0), inArray(todo.priority, [1, 2]))).orderBy((todo) => todo.priority, "desc");
```

Options: `client`, `socket?` (with `TrailBaseSocketAdapter`), `api` (record API name), `key` (primary key column, an
`INTEGER` or a UUID), `version?` (a field that grows with every change), `pageSize?` (records per page, default 50,
TrailBase sends at most 1024). `rowType<Row, Insert>()` from `@hyper-fetch/db` works in place of the schema: `insert`
takes `Insert`, so the key and columns with defaults can be optional, and records are not validated.

| db                       | Sent to TrailBase                                    |
| ------------------------ | ---------------------------------------------------- |
| `eq(field, value)`       | `filter[field][$eq]=value`; null is `[$is]=NULL`     |
| `gt`, `gte`, `lt`, `lte` | `[$gt]`, `[$gte]`, `[$lt]`, `[$lte]`                 |
| `inArray(field, values)` | `$or` of `$eq` (TrailBase has no `in`)               |
| `orderBy(field, "desc")` | `order=-field`, with the key added last              |
| pages, `fetchNextPage`   | conditions for the records after the last one        |
| `limit(n)`               | `limit=n&count=true`                                 |
| `findOne(key)`           | `GET /api/records/v1/<api>/<key>`; 404 finds nothing |

- Top-level `and` conditions go to the server. `or` and `not` run on the rows the db holds, and since every list is
  paginated, the types refuse them in `where` of a list query: filter with `and`, or `.local()`.
- Booleans are sent as `1` and `0` and dates as ISO text, as SQLite stores them. Store booleans as numbers in the
  schema (`done: z.number()`), since TrailBase returns them that way.
- Pages are keyset pages in the query's order, so any order pages. A page shorter than `pageSize` is the last. A query
  with `limit` pages by `limit` and asks for `count=true`, a `COUNT` on the server per page.
- With `socket`, one unfiltered subscription to the record API keeps every loaded list and record live, including
  records that leave a filter. A gap in the sequence reconnects and every live query loads again. A refused
  subscription shows up in `db.onError` as a `sync` error.
- Writes: insert `POST /api/records/v1/<api>`, update `PATCH .../<key>`, delete `DELETE .../<key>`. They are optimistic,
  wait in the outbox while offline, and are confirmed by the record's change event (`onSuccess: "sync"`), or without a
  socket by reading the record again.
- TrailBase answers an insert with the new id only. An insert without the key gets a temporary key, and the db loads
  the lists the row belongs to again to find it. Give the key to insert offline: an integer, or for a UUID key the
  URL-safe base64 of its 16 bytes, which is how TrailBase writes UUIDs in JSON.
- A write TrailBase rejects (ACL, constraint) rolls back and resolves with `{ success: false, error }`.

## Mistakes to avoid

- Using the table name for `api` or the topic: TrailBase routes by the record API name.
- Forgetting `enable_subscriptions` on the record API: every subscription is refused and the collection is not live.
- Subscribing with a filter and expecting records to leave it: TrailBase only checks the new record. The collection
  subscribes unfiltered for this reason.
- A schema with `z.boolean()` for a SQLite boolean column: TrailBase returns `0` and `1`, so validation fails.
