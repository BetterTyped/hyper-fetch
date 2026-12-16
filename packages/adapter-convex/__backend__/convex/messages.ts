import { ConvexError, v } from "convex/values";

import { action, mutation, query } from "./_generated/server";

export const list = query({
  args: { channelId: v.id("channels") },
  handler: (ctx, { channelId }) =>
    ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect(),
});

/** The same rows wrapped in an object, for collections that read them with `rows` */
export const page = query({
  args: { channelId: v.id("channels"), limit: v.optional(v.number()) },
  handler: async (ctx, { channelId, limit }) => {
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .take(limit ?? 100);
    return { messages, count: messages.length };
  },
});

/** Returns the stored message, so a db insert needs no `onSuccess` */
export const send = mutation({
  args: {
    channelId: v.id("channels"),
    body: v.string(),
    likes: v.optional(v.number()),
  },
  handler: async (ctx, { channelId, body, likes }) => {
    const id = await ctx.db.insert("messages", {
      channelId,
      body,
      likes: likes ?? 0,
    });
    return (await ctx.db.get(id))!;
  },
});

/** Returns only the new id, so a db insert confirms with the query's next result */
export const post = mutation({
  args: { channelId: v.id("channels"), body: v.string() },
  handler: (ctx, { channelId, body }) => ctx.db.insert("messages", { channelId, body, likes: 0 }),
});

export const edit = mutation({
  args: {
    id: v.id("messages"),
    body: v.optional(v.string()),
    likes: v.optional(v.number()),
  },
  handler: async (ctx, { id, ...changes }) => {
    await ctx.db.patch(id, changes);
    return (await ctx.db.get(id))!;
  },
});

export const remove = mutation({
  args: { id: v.id("messages") },
  handler: async (ctx, { id }) => {
    await ctx.db.delete(id);
  },
});

/** Fails on purpose with data the client reads from the error */
export const reject = mutation({
  args: { reason: v.string() },
  handler: (_ctx, { reason }) => {
    throw new ConvexError({ reason });
  },
});

/** A query that fails for one channel name, to end a live query with an error */
export const guarded = query({
  args: { channelId: v.id("channels") },
  handler: async (ctx, { channelId }) => {
    const channel = await ctx.db.get(channelId);
    if (channel?.name === "private") {
      throw new ConvexError({ reason: "private" });
    }
    return ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channelId", channelId))
      .collect();
  },
});

export const shout = action({
  args: { text: v.string() },
  handler: (_ctx, { text }) => Promise.resolve(text.toUpperCase()),
});
