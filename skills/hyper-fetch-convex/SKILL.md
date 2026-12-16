---
name: hyper-fetch-convex
description:
  Convex adapters for HyperFetch (@hyper-fetch/convex) - ConvexAdapter runs Convex query, mutation and action functions
  as requests (methods QUERY, MUTATION, ACTION from ConvexMethods), ConvexSocketAdapter keeps query results live as
  @hyper-fetch/sockets listeners over ConvexClient.onUpdate, createConvexSdk(api, { client, socket }) types both from
  Convex's generated api ($query, $mutation, $action, $listener leaves), and convexQueryCollection from
  @hyper-fetch/convex/db makes one query function a live @hyper-fetch/db collection with optimistic writes through
  mutation functions. Use when code imports @hyper-fetch/convex or convex/browser together with HyperFetch, calls
  ConvexAdapter, ConvexSocketAdapter, createConvexSdk or convexQueryCollection, or the task is calling Convex functions
  with useFetch, useSubmit or useListener, live Convex queries in React, ConvexError handling, or Convex data in db
  collections and useLiveQuery.
---

# HyperFetch Convex

`@hyper-fetch/convex` runs the functions of a Convex deployment through HyperFetch. `ConvexAdapter(convex)` is a core
**Adapter**: a request's endpoint is the function's path, its method the function's kind and its payload the function's
arguments. `ConvexSocketAdapter(convex)` is a **SocketAdapter**: each listener is a `ConvexClient.onUpdate` subscription
to a query function. Both run on the `ConvexClient` the app creates. `createConvexSdk` types requests and listeners from
`convex/_generated/api`.

## Install and setup

```bash
npm install @hyper-fetch/core @hyper-fetch/sockets @hyper-fetch/convex convex
```

```ts
// api.ts
import { createClient } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";
import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "@hyper-fetch/convex";
import { ConvexClient } from "convex/browser";

import { api } from "../convex/_generated/api";

const url = import.meta.env.VITE_CONVEX_URL; // `npx convex dev` writes it to .env.local
const convex = new ConvexClient(url);

const client = createClient({ url }).setAdapter(ConvexAdapter(convex));
const socket = new Socket({ url, adapter: ConvexSocketAdapter(convex) });

export const sdk = createConvexSdk(api, { client, socket });
```

- Pass the same `ConvexClient` to both adapters. It keeps the connection and the auth (`convex.setAuth(...)`).
- `socket` is optional in `createConvexSdk`. Without it the SDK has no `$listener` leaves.
- The client `url` is only a label for HyperFetch: calls go through the `ConvexClient`.

## The SDK

Every function is a node at its path in `api`, with one leaf by its kind:

| Function kind | Leaf        | What it is                                  |
| ------------- | ----------- | ------------------------------------------- |
| query         | `$query`    | request, method `QUERY`, read once          |
| query         | `$listener` | listener, live results (only with `socket`) |
| mutation      | `$mutation` | request, method `MUTATION`                  |
| action        | `$action`   | request, method `ACTION`                    |

```ts
const { data, error } = await sdk.messages.list.$query.send({ payload: { channel: "general" } });

await sdk.messages.send.$mutation.send({ payload: { channel: "general", author: "Ada", body: "Hi" } });

const stop = sdk.messages.list.$listener.setPayload({ channel: "general" }).listen(({ data }) => render(data));
```

- The payload is the function's arguments, typed from the validator. A function whose arguments are all optional takes
  no payload.
- `data` is the function's return value. A function that returns nothing gives `null`.
- Each access builds a new request, so chain `.setPayload()` and other setters on it, or keep it in a variable.
- Functions in folders follow the folders: `api.folder.file.fn` is `sdk.folder.file.fn`.
- The SDK reaches functions named like request members, such as `send`, because the leaves start with `$`.

## Requests without the SDK

```ts
import { ConvexMethods } from "@hyper-fetch/convex";

const sendMessage = client.createRequest<{
  response: Message;
  payload: { channel: string; author: string; body: string };
}>()({ endpoint: "/messages/send", method: ConvexMethods.MUTATION });

const onMessages = socket.createListener<Message[]>()({ topic: "messages/list" });
```

- Endpoint `/messages/list` and topic `messages/list` call `messages:list`. `/folder/file/fn` calls `folder/file:fn`. A
  Convex function name such as `messages:list` works too.
- The default method is `QUERY`. Any method other than `QUERY`, `MUTATION` or `ACTION` resolves with an error.

## Caching and deduplication

- The cache key and query key hold the method, the function name and the arguments, with object keys sorted.
  `{ channel: "a" }` and `{ channel: "b" }` are separate entries.
- Queries are deduplicated by default. Mutations and actions are not.

## Errors

```ts
import { ConvexError } from "convex/values";

const { error, status } = await sdk.messages.send.$mutation.send({ payload });
if (error instanceof ConvexError) {
  console.log(error.data); // what the function threw with ConvexError
}
```

- `send()` never rejects. A function that throws resolves with `error` set and `status` `"error"`.
- `extra` is an empty object. Statuses are `"success"` and `"error"`.
- `request.abort()` resolves with an abort error, but Convex cannot cancel a sent call: an aborted mutation can still be
  applied. Make mutations idempotent with an id argument of your own.

## Live queries

```tsx
import { useListener } from "@hyper-fetch/react";

const { data } = useListener(sdk.messages.list.$listener.setPayload({ channel }));
```

- A listener receives the whole result first, and again whenever it changes. Listener `extra` is `{ args }`.
- The socket counts as connected from the start, like `ConvexClient`. Convex reconnects and catches queries up on its
  own, so a dropped connection does not end listeners.
- A query function that throws ends its listener with the error. Listening again starts a new subscription.
- `socket.disconnect()` stops every subscription and `socket.connect()` starts them again.
- `emit` fails: writes are mutation requests.

## React

```tsx
import { useFetch, useListener, useSubmit } from "@hyper-fetch/react";

const { data, loading } = useFetch(sdk.messages.list.$query.setPayload({ channel }));
const { submit, submitting } = useSubmit(sdk.messages.send.$mutation);
submit({ payload: { channel, author: "Ada", body: "Hi" } });
```

## DB collections

`convexQueryCollection` from `@hyper-fetch/convex/db` (needs `@hyper-fetch/db`) makes one query function a live
collection. See `hyper-fetch-db` for queries and writes in general.

```ts
import { createDb, eq } from "@hyper-fetch/db";
import { convexQueryCollection } from "@hyper-fetch/convex/db";
import { z } from "zod";

import type { Id } from "../convex/_generated/dataModel";

const MessageSchema = z.object({
  _id: z.custom<Id<"messages">>((value) => typeof value === "string").optional(),
  _creationTime: z.number().optional(),
  channel: z.string(),
  author: z.string(),
  body: z.string(),
  likes: z.number(),
});

const Message = convexQueryCollection(MessageSchema, {
  query: sdk.messages.list.$listener,
  where: { channel: "channel" }, // row field: argument name
  key: "_id",
}).mutate({
  insert: {
    request: sdk.messages.send.$mutation, // returns the stored document
    map: ({ channel, author, body }) => ({ payload: { channel, author, body } }),
  },
  delete: {
    request: sdk.messages.remove.$mutation, // returns nothing
    map: (id) => ({ payload: { id } }),
    onSuccess: "sync",
  },
});

const db = createDb({ message: Message });
const query = db.message.where((message) => eq(message.channel, "general"));
```

- The collection is a snapshot sync: each result the function pushes replaces the rows of its arguments. There is no
  loader and no `findOne` by key.
- `where` maps row fields to the function's arguments. Every required argument must be mapped, or the return type is an
  `OptionsMismatch` naming the argument. A field maps only to an argument that takes all its values: type id fields as
  `Id<"table">`, not `string`.
- Queries must set every `where` field with `eq`. Other conditions and orders run on the rows the db holds.
- `rows: (result, { where }) => ...` reads rows from a function that returns more than an array.
- The schema's output must match the function's rows, or the return type is a `RowMismatch`. `rowType` from
  `@hyper-fetch/db` works in place of a schema and reuses Convex's types:
  `rowType<Doc<"messages">, WithoutSystemFields<Doc<"messages">>>()` with `key: "_id"` (`WithoutSystemFields` from
  `convex/server`). The second type is what `insert` takes (default: the whole `Doc`). Rows are not validated.
- Convex assigns `_id` and `_creationTime`: mark them optional so inserts can leave them out. The db holds such an
  insert under a temporary key until the mutation returns the document. Use `db.message.renderKey(id)` for React keys.
  Keyless inserts need a connection; for offline inserts use a client-generated key field as `key`.
- Writes use the db's optimistic layer and outbox. A mutation that returns the written document needs nothing else; one
  that returns an id or nothing needs `onSuccess: "sync"`.
- Paginated queries are not supported.

## Testing

Mock Convex calls like any request with `request.setMock()`:

```ts
const send = sdk.messages.send.$mutation.setMock(({ request }) => ({
  data: { ...request.payload!, _id: "m1" as Id<"messages">, _creationTime: 0, likes: 0 },
  status: "success",
  extra: {},
}));
```

Related skills: `hyper-fetch-core`, `hyper-fetch-sockets`, `hyper-fetch-react`, `hyper-fetch-db`.
