import type { ExtractListenerPayloadType, ExtractListenerResponseType } from "@hyper-fetch/sockets";
import type { ConvexError } from "convex/values";
import { expectTypeOf } from "vitest";

import type { Doc, Id } from "../../../__backend__/convex/_generated/dataModel";
import { createConvexSetup } from "../../utils/setup";

const { sdk, client, socket } = createConvexSetup();
const channelId = "c1" as Id<"channels">;

describe("createConvexSdk [ Types ]", () => {
  it("types a query with its arguments and return value", () => {
    const request = sdk.messages.list.$query;

    expectTypeOf(request.send({ payload: { channelId } }))
      .resolves.toHaveProperty("data")
      .toEqualTypeOf<Doc<"messages">[] | null>();
    expectTypeOf(request.client).toEqualTypeOf(client);
    expectTypeOf(request.endpoint).toEqualTypeOf<"/messages/list">();
    // @ts-expect-error - the query requires channelId
    request.send({ payload: {} });
    // @ts-expect-error - a channel id is an Id, not a number
    request.send({ payload: { channelId: 1 } });
  });

  it("requires the arguments of a function that has required ones", () => {
    // @ts-expect-error - the payload is required
    sdk.messages.list.$query.send();
    sdk.messages.shout.$action.send({ payload: { text: "hi" } });
  });

  it("lets a function whose arguments are all optional be called without them", () => {
    expectTypeOf(socket).not.toBeAny();
    sdk.messages.page.$query.send({ payload: { channelId } });
    // @ts-expect-error - channelId is required, limit is not
    sdk.messages.page.$query.send({ payload: { limit: 1 } });
  });

  it("types the error as the Error Convex rejects with", async () => {
    const { error } = await sdk.messages.reject.$mutation.send({
      payload: { reason: "no" },
    });

    expectTypeOf(error).toEqualTypeOf<Error | null>();
    // A function that only throws has no return value to type
    expectTypeOf(sdk.messages.reject.$mutation.send).returns.resolves.toHaveProperty("data").toEqualTypeOf<unknown>();
    expectTypeOf<ConvexError<string>>().toExtend<Error>();
  });

  it("resolves a function that returns nothing with null", async () => {
    const { data } = await sdk.messages.remove.$mutation.send({
      payload: { id: "m1" as Id<"messages"> },
    });

    expectTypeOf(data).toEqualTypeOf<null>();
  });

  it("gives each kind of function only its own leaves", () => {
    expectTypeOf(sdk.messages.list).toHaveProperty("$query");
    expectTypeOf(sdk.messages.list).toHaveProperty("$listener");
    expectTypeOf(sdk.messages.send).toHaveProperty("$mutation");
    expectTypeOf(sdk.messages.shout).toHaveProperty("$action");
    // @ts-expect-error - a mutation cannot be listened to
    void sdk.messages.send.$listener;
    // @ts-expect-error - a query is not a mutation
    void sdk.messages.list.$mutation;
    // @ts-expect-error - the deployment has no such function
    void sdk.messages.missing;
  });

  it("types a listener with the query's result and arguments", () => {
    const listener = sdk.messages.list.$listener;

    expectTypeOf<ExtractListenerResponseType<typeof listener>>().toEqualTypeOf<Doc<"messages">[]>();
    expectTypeOf<ExtractListenerPayloadType<typeof listener>>().toEqualTypeOf<{
      channelId: Id<"channels">;
    }>();
    expectTypeOf(listener.topic).toEqualTypeOf<"messages/list">();
    // @ts-expect-error - the arguments are required before listening
    listener.listen(() => {});
    listener.setPayload({ channelId }).listen(({ data, extra }) => {
      expectTypeOf(data).toEqualTypeOf<Doc<"messages">[]>();
      expectTypeOf(extra.args).toEqualTypeOf<Record<string, unknown>>();
    });
  });
});
