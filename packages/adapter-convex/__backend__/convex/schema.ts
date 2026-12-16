import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// oxlint-disable-next-line import/no-default-export -- Convex reads the schema from the default export
export default defineSchema({
  channels: defineTable({ name: v.string() }),
  messages: defineTable({
    channelId: v.id("channels"),
    body: v.string(),
    likes: v.number(),
  }).index("by_channel", ["channelId"]),
});
