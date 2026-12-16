import { createDb, eq, rowType } from "@hyper-fetch/db";

import type { Doc, Id } from "../../../__backend__/convex/_generated/dataModel";
import { MessageSchema } from "../../../__backend__/utils/schemas";
import { convexQueryCollection } from "../../../src/db";
import { createConvexSetup, deferred } from "../../utils/setup";

type Message = {
  _id?: Id<"messages">;
  _creationTime?: number;
  channelId: Id<"channels">;
  body: string;
  likes: number;
};

const general = "general" as Id<"channels">;
const random = "random" as Id<"channels">;

const message = (
  id: string,
  body: string,
  { channelId = general, likes = 0 }: { channelId?: Id<"channels">; likes?: number } = {},
): Message => ({
  _id: id as Id<"messages">,
  _creationTime: 1,
  channelId,
  body,
  likes,
});

const bodies = (state: { data?: { body: string }[] }) => state.data?.map((row) => row.body);

describe("convexQueryCollection", () => {
  let setup: ReturnType<typeof createConvexSetup>;

  beforeEach(() => {
    setup = createConvexSetup();
  });

  afterEach(() => {
    setup.socket.adapter.dispose?.();
  });

  it("subscribes to the query function with the where values as its arguments", async () => {
    const { fake, sdk } = setup;
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, general)).orderBy((row) => row.likes, "desc");
    expect(query.explain()).toMatchObject({
      kind: "list",
      sent: [{ op: "eq", field: "channelId", value: general }],
      local: [],
    });

    const unsubscribe = query.subscribe(() => {});
    expect(fake.subscribed("messages:list")).toStrictEqual([{ channelId: general }]);

    fake.push("messages:list", [
      message("m-1", "One", { channelId: general, likes: 1 }),
      message("m-2", "Two", { channelId: general, likes: 2 }),
    ]);
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two", "One"]));

    fake.push("messages:list", [message("m-2", "Two", { channelId: general, likes: 2 })]);
    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["Two"]));

    unsubscribe();
    db.destroy();
  });

  it("declares its rows with rowType, without validating them", async () => {
    const { fake, sdk } = setup;
    const db = createDb({
      message: convexQueryCollection(rowType<Doc<"messages">>(), {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, general));
    const unsubscribe = query.subscribe(() => {});

    fake.push("messages:list", [{ ...message("m-1", "One"), likes: "many" }]);

    await vi.waitFor(() => expect(query.getSnapshot().data).toMatchObject([{ body: "One", likes: "many" }]));
    unsubscribe();
    db.destroy();
  });

  it("keeps one subscription for each set of arguments", async () => {
    const { fake, sdk } = setup;
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }),
    });
    const inGeneral = db.message.where((row) => eq(row.channelId, general));
    const inRandom = db.message.where((row) => eq(row.channelId, random));
    const stopGeneral = inGeneral.subscribe(() => {});
    const stopRandom = inRandom.subscribe(() => {});
    expect(fake.subscribed("messages:list")).toIncludeSameMembers([{ channelId: general }, { channelId: random }]);

    fake.push("messages:list", [message("m-1", "Hello")], {
      channelId: general,
    });
    fake.push("messages:list", [message("m-2", "Hi", { channelId: random })], {
      channelId: random,
    });

    await vi.waitFor(() => expect(bodies(inGeneral.getSnapshot())).toStrictEqual(["Hello"]));
    await vi.waitFor(() => expect(bodies(inRandom.getSnapshot())).toStrictEqual(["Hi"]));

    stopGeneral();
    stopRandom();
    db.destroy();
  });

  it("reads rows from a result that wraps them, with the where values of the subscription", async () => {
    const { fake, sdk } = setup;
    const rows = vi.fn((result: { messages: Message[] }, context: { where: Partial<Message> }) =>
      result.messages.map((row) => ({
        ...row,
        channelId: context.where.channelId!,
      })),
    );
    const db = createDb({
      page: convexQueryCollection(MessageSchema, {
        query: sdk.messages.page.$listener,
        where: { channelId: "channelId" },
        rows,
        key: "_id",
      }),
    });
    const query = db.page.where((row) => eq(row.channelId, general));
    const unsubscribe = query.subscribe(() => {});

    fake.push("messages:page", {
      messages: [message("m-1", "One", { channelId: random })],
      count: 1,
    });

    await vi.waitFor(() => expect(query.getSnapshot().data).toMatchObject([{ body: "One", channelId: general }]));
    expect(rows).toHaveBeenLastCalledWith(
      { messages: [message("m-1", "One", { channelId: random })], count: 1 },
      expect.objectContaining({ where: { channelId: general } }),
    );
    unsubscribe();
    db.destroy();
  });

  it("subscribes without arguments when the query function takes none", async () => {
    const { fake, socket } = setup;
    const everything = socket.createListener<Message[]>()({
      topic: "messages/everything",
    });
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: everything,
        key: "_id",
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, random));
    expect(query.explain()).toMatchObject({ kind: "list", sent: [] });
    const unsubscribe = query.subscribe(() => {});
    expect(fake.subscribed("messages:everything")).toStrictEqual([{}]);

    fake.push("messages:everything", [message("m-1", "Here"), message("m-2", "There", { channelId: random })]);

    await vi.waitFor(() => expect(bodies(query.getSnapshot())).toStrictEqual(["There"]));
    unsubscribe();
    db.destroy();
  });

  it("inserts at once and swaps in the row the mutation function returns", async () => {
    const { fake, sdk } = setup;
    const send = sdk.messages.send.$mutation.setMock(({ request }) => ({
      data: {
        _id: "m-3" as Id<"messages">,
        _creationTime: 1,
        channelId: request.payload!.channelId,
        body: request.payload!.body,
        likes: request.payload!.likes ?? 0,
      },
      status: "success",
      extra: {},
    }));
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }).mutate({
        insert: {
          request: send,
          map: ({ channelId, body, likes }) => ({
            payload: { channelId, body, likes },
          }),
        },
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, general));
    const unsubscribe = query.subscribe(() => {});
    fake.push("messages:list", [message("m-1", "One")]);
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.message.insert({
      channelId: general,
      body: "New",
      likes: 4,
    });
    expect(bodies(query.getSnapshot())).toStrictEqual(["One", "New"]);
    expect(String(query.getSnapshot().data![1]._id)).toStartWith("tmp:");

    expect(await write).toMatchObject({ success: true });
    expect(query.getSnapshot().data![1]).toStrictEqual({
      ...message("m-3", "New"),
      likes: 4,
    });
    unsubscribe();
    db.destroy();
  });

  it("confirms a write with the query's next result when the mutation function returns no row", async () => {
    const { fake, sdk } = setup;
    const posted = deferred();
    const mock = vi.fn(async () => {
      await posted.promise;
      return {
        data: "m-3" as Id<"messages">,
        status: "success" as const,
        extra: {},
      };
    });
    const post = sdk.messages.post.$mutation.setMock(mock);
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }).mutate({
        insert: {
          request: post,
          map: ({ channelId, body }) => ({ payload: { channelId, body } }),
          onSuccess: "sync",
        },
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, general));
    const unsubscribe = query.subscribe(() => {});
    fake.push("messages:list", [message("m-1", "One")]);
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.message.insert({
      channelId: general,
      body: "Posted",
      likes: 0,
    });
    await vi.waitFor(() => expect(mock).toHaveBeenCalledOnce());
    // Convex pushes the query's new result before the mutation's promise resolves
    fake.push("messages:list", [message("m-1", "One"), message("m-3", "Posted")]);
    posted.resolve();

    expect(await write).toMatchObject({ success: true });
    expect(query.getSnapshot().data!.map((row) => row._id)).toStrictEqual(["m-1", "m-3"]);
    unsubscribe();
    db.destroy();
  });

  it("rolls a write back when the mutation function fails", async () => {
    const { fake, sdk } = setup;
    const edit = sdk.messages.edit.$mutation.setMock(() => ({
      error: new Error("Message not found"),
      status: "error",
      extra: {},
    }));
    const db = createDb({
      message: convexQueryCollection(MessageSchema, {
        query: sdk.messages.list.$listener,
        where: { channelId: "channelId" },
        key: "_id",
      }).mutate({
        update: {
          request: edit,
          map: (id, { body }) => ({ payload: { id: id!, body } }),
        },
      }),
    });
    const query = db.message.where((row) => eq(row.channelId, general));
    const unsubscribe = query.subscribe(() => {});
    fake.push("messages:list", [message("m-1", "One")]);
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.message.update("m-1" as Id<"messages">, {
      body: "Renamed",
    });
    expect(bodies(query.getSnapshot())).toStrictEqual(["Renamed"]);

    const result = await write;
    expect(result.success).toBeFalse();
    expect(bodies(query.getSnapshot())).toStrictEqual(["One"]);
    unsubscribe();
    db.destroy();
  });
});
