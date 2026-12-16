import type { Collection, OptionsMismatch, RowMismatch } from "@hyper-fetch/db";
import { createDb, eq, rowType } from "@hyper-fetch/db";
import type { WithoutSystemFields } from "convex/server";
import { z } from "zod";

import type { Doc, Id } from "../../../__backend__/convex/_generated/dataModel";
import { MessageSchema, id } from "../../../__backend__/utils/schemas";
import { convexQueryCollection } from "../../../src/db";
import { createConvexSetup } from "../../utils/setup";

describe("Types [ convexQueryCollection ]", () => {
  const { sdk } = createConvexSetup();

  it("types the rows by the schema when they match the query function's result", () => {
    const Message = convexQueryCollection(MessageSchema, {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    });
    expectTypeOf(Message).toExtend<Collection<z.output<typeof MessageSchema>, any, "_id", any, {}>>();

    const db = createDb({ message: Message });
    const channelId = "general" as Id<"channels">;
    const { data } = db.message.where((message) => eq(message.channelId, channelId)).getSnapshot();
    expectTypeOf(data).toEqualTypeOf<z.output<typeof MessageSchema>[] | undefined>();
  });

  it("takes rowType for rows declared by type alone", () => {
    const Message = convexQueryCollection(rowType<Doc<"messages">>(), {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    });
    expectTypeOf(Message).toExtend<Collection<Doc<"messages">, Doc<"messages">, "_id", any, {}>>();

    const Wrong = convexQueryCollection(rowType<{ _id: Id<"messages">; channelId: Id<"channels">; title: string }>(), {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    });
    expectTypeOf(Wrong).toExtend<RowMismatch<any, any>>();
  });

  it("types inserts with the insert type of rowType, and rows with its row type", () => {
    type NewMessage = Omit<Doc<"messages">, "_id" | "_creationTime" | "likes"> & {
      _id?: Id<"messages">;
      likes?: number;
    };
    const Message = convexQueryCollection(rowType<Doc<"messages">, NewMessage>(), {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    }).mutate({
      insert: {
        request: sdk.messages.send.$mutation,
        map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
      },
    });
    expectTypeOf(Message).toExtend<Collection<Doc<"messages">, NewMessage, "_id", any, any>>();

    const db = createDb({ message: Message });
    expectTypeOf(db.message.insert).parameter(0).toEqualTypeOf<NewMessage>();
    const channelId = "general" as Id<"channels">;
    const { data } = db.message.where((message) => eq(message.channelId, channelId)).getSnapshot();
    expectTypeOf(data).toEqualTypeOf<Doc<"messages">[] | undefined>();
    db.message.insert({ channelId, body: "Hi" });
    // @ts-expect-error `body` is required on insert
    db.message.insert({ channelId });
  });

  it("takes the insert type Convex's WithoutSystemFields gives", () => {
    const Message = convexQueryCollection(rowType<Doc<"messages">, WithoutSystemFields<Doc<"messages">>>(), {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    }).mutate({
      insert: {
        request: sdk.messages.send.$mutation,
        map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
      },
    });
    const db = createDb({ message: Message });
    db.message.insert({ channelId: "general" as Id<"channels">, body: "Hi", likes: 0 });
    // @ts-expect-error Convex assigns `_creationTime`
    db.message.insert({ channelId: "general" as Id<"channels">, body: "Hi", likes: 0, _creationTime: 1 });
  });

  it("needs a where field for every argument the query function requires", () => {
    const Message = convexQueryCollection(MessageSchema, {
      query: sdk.messages.list.$listener,
      key: "_id",
    });
    expectTypeOf(Message).toEqualTypeOf<
      OptionsMismatch<'The query function requires the argument "channelId", so map a row field to it in `where`'>
    >();
  });

  it("leaves out arguments the query function can do without", () => {
    const Page = convexQueryCollection(MessageSchema, {
      query: sdk.messages.page.$listener,
      where: { channelId: "channelId" },
      rows: (result) => result.messages,
      key: "_id",
    });
    expectTypeOf(Page).toExtend<Collection<z.output<typeof MessageSchema>, any, "_id", any, {}>>();
  });

  it("maps where fields only to arguments of the same values", () => {
    convexQueryCollection(MessageSchema, {
      query: sdk.messages.list.$listener,
      // @ts-expect-error the query function has no "channel" argument
      where: { channelId: "channel" },
      key: "_id",
    });
    convexQueryCollection(MessageSchema, {
      query: sdk.messages.list.$listener,
      // @ts-expect-error a message body is not a channel id
      where: { body: "channelId" },
      key: "_id",
    });
    const LooseIds = MessageSchema.extend({ channelId: z.string() });
    convexQueryCollection(LooseIds, {
      query: sdk.messages.list.$listener,
      // @ts-expect-error any string is not a channel id, so the schema needs the Id type
      where: { channelId: "channelId" },
      key: "_id",
    });
  });

  it("reports rows that do not match the schema", () => {
    const Wrong = z.object({
      _id: id<"messages">(),
      channelId: id<"channels">(),
      title: z.string(),
    });
    const Message = convexQueryCollection(Wrong, {
      query: sdk.messages.list.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    });
    expectTypeOf(Message).toExtend<RowMismatch<any, any>>();
  });

  it("reads the rows with rows when the result wraps them", () => {
    const Page = convexQueryCollection(MessageSchema, {
      query: sdk.messages.page.$listener,
      where: { channelId: "channelId" },
      rows: (result, context) => {
        expectTypeOf(result.count).toEqualTypeOf<number>();
        expectTypeOf(context.where.channelId).toEqualTypeOf<Id<"channels"> | undefined>();
        return result.messages;
      },
      key: "_id",
    });
    expectTypeOf(Page).not.toExtend<RowMismatch<any, any>>();

    const Unmapped = convexQueryCollection(MessageSchema, {
      query: sdk.messages.page.$listener,
      where: { channelId: "channelId" },
      key: "_id",
    });
    expectTypeOf(Unmapped).toExtend<RowMismatch<any, any>>();
  });
});
