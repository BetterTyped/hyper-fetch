import { z } from "zod";

import type { Id, TableNames } from "../convex/_generated/dataModel";

/** A Convex document id of one table, so rows and arguments share the same `Id` type */
export const id = <Table extends TableNames>() => z.custom<Id<Table>>((value) => typeof value === "string");

/** A message as `messages.list` returns it. Convex assigns `_id` and `_creationTime`, so inserts leave them out. */
export const MessageSchema = z.object({
  _id: id<"messages">().optional(),
  _creationTime: z.number().optional(),
  channelId: id<"channels">(),
  body: z.string(),
  likes: z.number(),
});
