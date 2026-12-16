import { createDb, eq } from "@hyper-fetch/db";

import { convexQueryCollection } from "../src/db";
import { api } from "./convex/_generated/api";
import type { Id } from "./convex/_generated/dataModel";
import { MessageSchema } from "./utils/schemas";
import { createConvexApp, createWriter } from "./utils/setup";

const setup = () => {
  const app = createConvexApp();
  const { sdk } = app;
  const base = convexQueryCollection(MessageSchema, {
    query: sdk.messages.list.$listener,
    where: { channelId: "channelId" },
    key: "_id",
  });
  const update = {
    request: sdk.messages.edit.$mutation,
    map: (messageId: Id<"messages">, { body, likes }: { body?: string; likes?: number }) => ({
      payload: { id: messageId, body, likes },
    }),
  };
  const remove = {
    request: sdk.messages.remove.$mutation,
    map: (messageId: Id<"messages">) => ({ payload: { id: messageId } }),
  };
  const db = createDb({
    // `send` returns the stored message, so the write confirms with it
    message: base.mutate({
      insert: {
        request: sdk.messages.send.$mutation,
        map: ({ channelId, body, likes }) => ({
          payload: { channelId, body, likes },
        }),
      },
      update,
      delete: remove,
    }),
    // `post` returns only the id, so the write confirms with the query's next result
    posted: base.mutate({
      insert: {
        request: sdk.messages.post.$mutation,
        map: ({ channelId, body }) => ({ payload: { channelId, body } }),
        onSuccess: "sync",
      },
    }),
    page: convexQueryCollection(MessageSchema, {
      query: sdk.messages.page.$listener,
      where: { channelId: "channelId" },
      rows: (result) => result.messages,
      key: "_id",
    }),
  });
  return { app, db };
};

const bodies = (state: { data?: { body: string }[] }) => state.data?.map((message) => message.body);

describe("convexQueryCollection [ Backend ]", () => {
  let context: ReturnType<typeof setup>;
  let writer: ReturnType<typeof createWriter>;
  let channelId: Id<"channels">;

  beforeEach(async () => {
    context = setup();
    writer = createWriter();
    channelId = await writer.createChannel();
    await writer.convex.mutation(api.messages.send, {
      channelId,
      body: "One",
      likes: 1,
    });
    await writer.convex.mutation(api.messages.send, {
      channelId,
      body: "Two",
      likes: 2,
    });
  });

  afterEach(async () => {
    context.db.destroy();
    await context.app.close();
    await writer.close();
  });

  it("loads the query function's rows by its arguments and keeps them live", async () => {
    const { db } = context;
    const otherChannel = await writer.createChannel();
    await writer.convex.mutation(api.messages.send, {
      channelId: otherChannel,
      body: "Elsewhere",
      likes: 9,
    });
    const query = db.message
      .where((message) => eq(message.channelId, channelId))
      .orderBy((message) => message.likes, "desc");
    expect(query.explain()).toMatchObject({
      kind: "list",
      sent: [{ op: "eq", field: "channelId", value: channelId }],
      local: [],
    });

    const unsubscribe = query.subscribe(() => {});
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two", "One"]));

    const three = await writer.convex.mutation(api.messages.send, {
      channelId,
      body: "Three",
      likes: 3,
    });
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Three", "Two", "One"]));

    await writer.convex.mutation(api.messages.edit, {
      id: three._id,
      likes: 0,
    });
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two", "One", "Three"]));

    await writer.convex.mutation(api.messages.remove, { id: three._id });
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two", "One"]));
    unsubscribe();
  });

  it("inserts at once and swaps in the stored message the mutation returns", async () => {
    const { db } = context;
    const query = db.message.where((message) => eq(message.channelId, channelId));
    const unsubscribe = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.message.insert({ channelId, body: "New", likes: 0 });
    expect(bodies(query.getSnapshot())).toStrictEqual(["One", "Two", "New"]);
    expect(String(query.getSnapshot().data![2]._id)).toStartWith("tmp:");

    expect(await write).toMatchObject({ success: true });
    const inserted = query.getSnapshot().data![2];
    expect(inserted).toMatchObject({ channelId, body: "New", likes: 0 });
    expect(String(inserted._id)).not.toStartWith("tmp:");
    expect(inserted._creationTime).toBeNumber();
    const stored = await writer.convex.query(api.messages.list, { channelId });
    expect(stored.map((message) => message._id)).toContain(inserted._id);
    unsubscribe();
  });

  it("confirms an insert whose mutation returns only the id with the query's next result", async () => {
    const { db } = context;
    const query = db.posted.where((message) => eq(message.channelId, channelId));
    const unsubscribe = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    expect(await db.posted.insert({ channelId, body: "Posted", likes: 0 })).toMatchObject({ success: true });

    expect(bodies(query.getSnapshot())).toStrictEqual(["One", "Two", "Posted"]);
    expect(query.getSnapshot().data!.every((message) => !String(message._id).startsWith("tmp:"))).toBeTrue();
    unsubscribe();
  });

  it("updates and deletes through mutation functions", async () => {
    const { db } = context;
    const query = db.message.where((message) => eq(message.channelId, channelId));
    const unsubscribe = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
    const [one, two] = query.getSnapshot().data!;

    const update = db.message.update(one._id!, { body: "Renamed" });
    expect(bodies(query.getSnapshot())).toStrictEqual(["Renamed", "Two"]);
    expect(await update).toMatchObject({ success: true });
    const [stored] = await writer.convex.query(api.messages.list, {
      channelId,
    });
    expect(stored.body).toBe("Renamed");

    const remove = db.message.delete(two._id!);
    expect(bodies(query.getSnapshot())).toStrictEqual(["Renamed"]);
    expect(await remove).toMatchObject({ success: true });
    await vi.waitFor(async () => {
      const left = await writer.convex.query(api.messages.list, { channelId });
      expect(left.map((message) => message.body)).toStrictEqual(["Renamed"]);
    });
    expect(bodies(query.getSnapshot())).toStrictEqual(["Renamed"]);
    unsubscribe();
  });

  it("rolls a write back when the mutation function fails", async () => {
    const { db } = context;
    const query = db.message.where((message) => eq(message.channelId, channelId));
    const unsubscribe = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
    const [one] = query.getSnapshot().data!;
    await writer.convex.mutation(api.messages.remove, { id: one._id! });
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two"]));

    const result = await db.message.update(one._id!, { body: "Too late" });

    expect(result.success).toBeFalse();
    expect(bodies(query.getSnapshot())).toStrictEqual(["Two"]);
    unsubscribe();
  });

  it("reads rows from a result that wraps them", async () => {
    const { db } = context;
    const query = db.page.where((message) => eq(message.channelId, channelId));
    const unsubscribe = query.subscribe(() => {});

    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["One", "Two"]));
    unsubscribe();
  });
});
