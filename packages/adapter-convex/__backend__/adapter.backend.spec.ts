import { ConvexError } from "convex/values";

import { api } from "./convex/_generated/api";
import type { Id } from "./convex/_generated/dataModel";
import { createConvexApp, createWriter } from "./utils/setup";

describe("Convex adapters [ Backend ]", () => {
  let app: ReturnType<typeof createConvexApp>;
  let writer: ReturnType<typeof createWriter>;
  let channelId: Id<"channels">;

  beforeEach(async () => {
    app = createConvexApp();
    writer = createWriter();
    channelId = await writer.createChannel();
  });

  afterEach(async () => {
    await app.close();
    await writer.close();
  });

  it("calls queries, mutations and actions by their paths, also a function named send", async () => {
    const { sdk } = app;

    const sent = await sdk.messages.send.$mutation.send({
      payload: { channelId, body: "Hello" },
    });
    expect(sent).toMatchObject({
      success: true,
      error: null,
      status: "success",
    });
    expect(sent.data).toMatchObject({ channelId, body: "Hello", likes: 0 });

    const listed = await sdk.messages.list.$query.send({
      payload: { channelId },
    });
    expect(listed.data?.map((message) => message.body)).toStrictEqual(["Hello"]);

    const shouted = await sdk.messages.shout.$action.send({
      payload: { text: "hi" },
    });
    expect(shouted.data).toBe("HI");
  });

  it("resolves a mutation that returns nothing with null", async () => {
    const { sdk } = app;
    const { data } = await sdk.messages.send.$mutation.send({
      payload: { channelId, body: "Gone" },
    });

    const removed = await sdk.messages.remove.$mutation.send({
      payload: { id: data!._id },
    });

    expect(removed).toMatchObject({ success: true, data: null });
  });

  it("resolves a failed call with the ConvexError and its data", async () => {
    const { sdk } = app;

    const { data, error, success } = await sdk.messages.reject.$mutation.send({
      payload: { reason: "nope" },
    });

    expect(success).toBeFalse();
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<{ reason: string }>).data).toStrictEqual({
      reason: "nope",
    });
  });

  it("pushes a query's result and every change of it to a listener", async () => {
    const { sdk } = app;
    const results: string[][] = [];
    const onStart = vi.fn();

    const stop = sdk.messages.list.$listener
      .setPayload({ channelId })
      .listen(({ data }) => results.push(data.map((message) => message.body)), {
        onStart,
        onEnd: vi.fn(),
      });
    await vi.waitFor(() => expect(results).toStrictEqual([[]]));
    expect(onStart).toHaveBeenCalledOnce();

    await writer.convex.mutation(api.messages.send, {
      channelId,
      body: "From another app",
    });
    await vi.waitFor(() => expect(results.at(-1)).toStrictEqual(["From another app"]));
    stop();
  });

  it("ends a listener whose query function throws", async () => {
    const { sdk } = app;
    const privateChannel = await writer.createChannel("private");
    const onEnd = vi.fn();
    const onEvent = vi.fn();

    sdk.messages.guarded.$listener
      .setPayload({ channelId: privateChannel })
      .listen(onEvent, { onStart: vi.fn(), onEnd });

    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledOnce());
    const [{ error }] = onEnd.mock.calls[0] as [{ error: ConvexError<{ reason: string }> }];
    expect(error).toBeInstanceOf(ConvexError);
    expect(error.data).toStrictEqual({ reason: "private" });
    expect(onEvent).not.toHaveBeenCalled();
  });
});
