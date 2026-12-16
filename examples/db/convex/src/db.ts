import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "@hyper-fetch/convex";
import { convexQueryCollection } from "@hyper-fetch/convex/db";
import { createClient } from "@hyper-fetch/core";
import { createDb } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { ConvexClient } from "convex/browser";
import { z } from "zod";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

/** `npx convex dev` writes the deployment's URL to `.env.local` */
export const convexUrl: string | undefined = import.meta.env.VITE_CONVEX_URL;

const url = convexUrl ?? "https://example.convex.cloud";

/** One Convex connection for both: functions run as requests, queries stay live as listeners */
const convex = new ConvexClient(url);
const client = createClient({ url }).setAdapter(ConvexAdapter(convex));
const socket = new Socket({ url, adapter: ConvexSocketAdapter(convex) });

/** Requests and listeners typed from Convex's generated `api`, at the same paths */
export const sdk = createConvexSdk(api, { client, socket });

/**
 * A message as `messages.list` returns it. Convex assigns `_id` and `_creationTime`, so they are optional: an insert
 * leaves them out, and the db holds the row under a temporary key until `send` returns the stored message.
 */
const MessageSchema = z.object({
  _id: z.custom<Id<"messages">>((value) => typeof value === "string").optional(),
  _creationTime: z.number().optional(),
  channel: z.string(),
  author: z.string(),
  body: z.string(),
  likes: z.number(),
});
export type Message = z.infer<typeof MessageSchema>;

/**
 * Rows come from one query function. Its `channel` argument is a `where` field, so each channel is its own live
 * subscription. Writes go through mutation functions and show at once.
 */
const Message = convexQueryCollection(MessageSchema, {
  query: sdk.messages.list.$listener,
  where: { channel: "channel" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.messages.send.$mutation,
    map: ({ channel, author, body }) => ({ payload: { channel, author, body } }),
  },
  update: {
    request: sdk.messages.like.$mutation,
    map: (id, { likes = 0 }) => ({ payload: { id, likes } }),
  },
  delete: {
    request: sdk.messages.remove.$mutation,
    map: (id) => ({ payload: { id } }),
    onSuccess: "sync",
  },
});

export const db = createDb({ message: Message });
