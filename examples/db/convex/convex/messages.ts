import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

/** The messages of one channel, oldest first. The db subscribes to it once per channel. */
export const list = query({
  args: { channel: v.string() },
  handler: (ctx, { channel }) =>
    ctx.db
      .query("messages")
      .withIndex("by_channel", (q) => q.eq("channel", channel))
      .collect(),
});

/** Stores a message and returns it, so the db swaps it in for the optimistic row */
export const send = mutation({
  args: { channel: v.string(), author: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const id = await ctx.db.insert("messages", { ...args, likes: 0 });
    return (await ctx.db.get(id))!;
  },
});

/** Sets the likes of a message and returns it */
export const like = mutation({
  args: { id: v.id("messages"), likes: v.number() },
  handler: async (ctx, { id, likes }) => {
    await ctx.db.patch(id, { likes });
    return (await ctx.db.get(id))!;
  },
});

/** Deletes a message. It returns nothing, so the db confirms the delete with the query's next result. */
export const remove = mutation({
  args: { id: v.id("messages") },
  handler: async (ctx, { id }) => {
    await ctx.db.delete(id);
  },
});
