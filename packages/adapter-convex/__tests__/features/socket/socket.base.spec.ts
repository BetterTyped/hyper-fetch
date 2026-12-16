import { ConvexError } from "convex/values";

import type { Id } from "../../../__backend__/convex/_generated/dataModel";
import { createConvexSetup } from "../../utils/setup";

const general = "general" as Id<"channels">;
const random = "random" as Id<"channels">;

describe("ConvexSocketAdapter [ Base ]", () => {
  let setup: ReturnType<typeof createConvexSetup>;

  beforeEach(() => {
    setup = createConvexSetup();
  });

  afterEach(() => {
    setup.socket.destroy();
  });

  it("subscribes a listener to its query function with its arguments", () => {
    const { fake, sdk } = setup;
    const onEvent = vi.fn();

    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(onEvent);

    expect(fake.subscribed("messages:list")).toStrictEqual([{ channelId: general }]);
  });

  it("subscribes with empty arguments when the listener has no payload", () => {
    const { fake, socket } = setup;

    socket.createListener<number>()({ topic: "messages/count" }).listen(vi.fn());

    expect(fake.subscribed("messages:count")).toStrictEqual([{}]);
  });

  it("delivers each result to the listener of its arguments only", () => {
    const { fake, sdk } = setup;
    const onGeneral = vi.fn();
    const onRandom = vi.fn();
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(onGeneral);
    sdk.messages.list.$listener.setPayload({ channelId: random }).listen(onRandom);

    fake.push("messages:list", [{ body: "First" }], { channelId: general });
    fake.push("messages:list", [{ body: "Second" }], { channelId: general });

    expect(onGeneral.mock.calls.map(([event]) => event)).toStrictEqual([
      { data: [{ body: "First" }], extra: { args: { channelId: general } } },
      { data: [{ body: "Second" }], extra: { args: { channelId: general } } },
    ]);
    expect(onRandom).not.toHaveBeenCalled();
  });

  it("starts a subscription when its first result arrives", () => {
    const { fake, sdk } = setup;
    const onStart = vi.fn();
    const onEvent = vi.fn();
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(onEvent, { onStart, onEnd: vi.fn() });
    expect(onStart).not.toHaveBeenCalled();

    fake.push("messages:list", []);
    fake.push("messages:list", []);

    expect(onStart).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it("stops the Convex subscription when the listener stops", () => {
    const { fake, sdk } = setup;
    const stop = sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());

    stop();

    expect(fake.subscribed("messages:list")).toBeEmpty();
  });

  it("ends the subscription with the error of a query function that throws", () => {
    const { fake, socket, sdk } = setup;
    const onEnd = vi.fn();
    const onError = vi.fn();
    socket.onError(onError);
    const error = new ConvexError({ reason: "private" });
    sdk.messages.guarded.$listener.setPayload({ channelId: general }).listen(vi.fn(), { onEnd });

    fake.fail("messages:guarded", error);

    expect(onEnd).toHaveBeenCalledWith({ topic: "messages/guarded", error });
    expect(onError).toHaveBeenCalledWith({ error });
    expect(fake.subscribed("messages:guarded")).toBeEmpty();
    expect(socket.adapter.listeners.get("messages/guarded")?.size ?? 0).toBe(0);
  });

  it("ends a callback registered without a lifecycle too", () => {
    const { fake, socket } = setup;
    const listener = socket.createListener<unknown[]>()({
      topic: "messages/list",
    });
    socket.adapter.listen(listener, vi.fn());

    fake.fail("messages:list", new Error("Nope"));

    expect(socket.adapter.listeners.get("messages/list")?.size ?? 0).toBe(0);
  });

  it("reports a callback that throws without stopping the subscription", () => {
    const { fake, socket, sdk } = setup;
    const onError = vi.fn();
    socket.onError(onError);
    const error = new Error("Render failed");
    const onEvent = vi.fn().mockImplementationOnce(() => {
      throw error;
    });
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(onEvent);

    fake.push("messages:list", []);
    fake.push("messages:list", []);

    expect(onError).toHaveBeenCalledWith({ error });
    expect(onEvent).toHaveBeenCalledTimes(2);
  });

  it("stops every subscription on disconnect and starts them again, unconfirmed, on connect", async () => {
    const { fake, socket, sdk } = setup;
    const onStart = vi.fn();
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn(), { onStart, onEnd: vi.fn() });
    fake.push("messages:list", []);

    await socket.disconnect();
    expect(socket.adapter.connected).toBeFalse();
    expect(fake.subscribed("messages:list")).toBeEmpty();

    await socket.connect();
    expect(socket.adapter.connected).toBeTrue();
    expect(fake.subscribed("messages:list")).toStrictEqual([{ channelId: general }]);
    fake.push("messages:list", []);
    expect(onStart).toHaveBeenCalledTimes(2);
  });

  it("starts a listener added while disconnected once the socket connects", async () => {
    const { fake, socket, sdk } = setup;
    await socket.disconnect();

    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());
    expect(fake.subscribed("messages:list")).toBeEmpty();

    await socket.connect();
    expect(fake.subscribed("messages:list")).toStrictEqual([{ channelId: general }]);
  });

  it("keeps the subscriptions when connect is called while connected", async () => {
    const { fake, socket, sdk } = setup;
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());

    await socket.connect();

    expect(fake.subscribed("messages:list")).toHaveLength(1);
  });

  it("does not subscribe twice when the socket connects without having stopped its subscriptions", async () => {
    const { fake, socket, sdk } = setup;
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());
    socket.adapter.setConnected(false);

    await socket.connect();

    expect(socket.adapter.connected).toBeTrue();
    expect(fake.subscribed("messages:list")).toHaveLength(1);
  });

  it("starts every subscription anew on reconnect", async () => {
    const { fake, socket, sdk } = setup;
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());
    const [before] = [...fake.subscriptions];

    await socket.reconnect();

    await vi.waitFor(() => expect(fake.subscribed("messages:list")).toHaveLength(1));
    expect([...fake.subscriptions][0]).not.toBe(before);
  });

  it("fails every emit, as Convex has no events to send", () => {
    const { socket } = setup;
    const onEmitError = vi.fn();
    socket.events.onEmitterError(onEmitError);
    const emitter = socket.createEmitter<{ body: string }>()({
      topic: "messages/send",
    });

    socket.adapter.emit(emitter);

    expect(onEmitError).toHaveBeenCalledWith({
      emitter,
      error: new Error("Convex has no events to send. Call a mutation with the ConvexAdapter instead."),
    });
  });

  it("stops every subscription when the socket is destroyed", () => {
    const { fake, socket, sdk } = setup;
    sdk.messages.list.$listener.setPayload({ channelId: general }).listen(vi.fn());
    sdk.messages.list.$listener.setPayload({ channelId: random }).listen(vi.fn());

    socket.destroy();

    expect(fake.subscribed("messages:list")).toBeEmpty();
  });
});
