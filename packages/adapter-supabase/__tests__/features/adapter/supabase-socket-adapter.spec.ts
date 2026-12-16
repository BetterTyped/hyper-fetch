import { Socket } from "@hyper-fetch/sockets";

import type { SupabaseChange, SupabaseChangesPayload } from "../../../src";
import { SupabaseSocketAdapter, SupabaseSubscriptionError } from "../../../src";
import {
  SUPABASE_URL,
  createRealtimeSocket,
  eventually,
  fakeRealtime,
  getRealtimeClient,
  isRealBackend,
  recordChannels,
  resetBackend,
  startBackend,
  stopBackend,
  writeFromOutside,
} from "../../utils/backend";

/** These specs run on the fake Realtime, and the ones that need no failure on demand also on the local Supabase stack */

type Post = { id: number; team_id: number; title: string; likes: number; author_id: number | null };

const createListener = (socket: ReturnType<typeof createRealtimeSocket>["socket"], topic = "posts") =>
  socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload | undefined>()({ topic });

/** Listens until the test ends, and resolves once Realtime confirmed the subscription */
const listen = (listener: Pick<ReturnType<typeof createListener>, "listen">, received: SupabaseChange<Post>[] = []) =>
  new Promise<SupabaseChange<Post>[]>((resolve) => {
    stops.push(listener.listen(({ data }) => received.push(data), { onStart: () => resolve(received) }));
  });

let stops: (() => void)[] = [];
let sockets: Socket<any>[] = [];

const setup = () => {
  const context = createRealtimeSocket();
  sockets.push(context.socket);
  return context;
};

describe("SupabaseSocketAdapter", () => {
  beforeAll(() => startBackend());
  beforeEach(async () => {
    await resetBackend();
    stops = [];
    sockets = [];
  });
  afterEach(() => {
    stops.forEach((stop) => stop());
    sockets.forEach((socket) => socket.destroy());
    if (fakeRealtime) {
      fakeRealtime.refusals.clear();
      fakeRealtime.channels = [];
    }
  });
  afterAll(() => stopBackend());

  it("delivers the changes of its table that match its filter", async () => {
    const { socket } = setup();
    const all = await listen(createListener(socket));
    const team = await listen(createListener(socket).setPayload({ filter: "team_id=eq.2" }));
    const updates = await listen(createListener(socket).setPayload({ event: "UPDATE" }));

    await writeFromOutside("POST", "/posts", { id: 20, team_id: 1, title: "Team one" });
    await writeFromOutside("PATCH", "/posts?id=eq.4", { likes: 9 });
    await eventually(() => expect(all).toHaveLength(2));
    await eventually(() => expect(updates).toHaveLength(1));
    await eventually(() => expect(team).toHaveLength(1));

    expect(all[0]).toMatchObject({
      eventType: "INSERT",
      schema: "public",
      table: "posts",
      new: { id: 20, team_id: 1, title: "Team one", likes: 0, author_id: null },
      errors: null,
    });
    // Without `REPLICA IDENTITY FULL`, the old row is the primary key
    expect(all[1]).toMatchObject({ eventType: "UPDATE", new: { id: 4, likes: 9 }, old: { id: 4 } });
    expect(team).toStrictEqual([all[1]]);
    expect(updates).toStrictEqual([all[1]]);
  });

  it("hears a delete only on channels without a filter, as Realtime checks it against the primary key", async () => {
    const { socket } = setup();
    const all = await listen(createListener(socket));
    const team = await listen(createListener(socket).setPayload({ filter: "team_id=eq.1" }));

    await writeFromOutside("DELETE", "/posts?id=eq.1");
    await writeFromOutside("POST", "/posts", { id: 21, team_id: 1, title: "After" });
    await eventually(() => expect(team).toHaveLength(1));
    expect(team[0]).toMatchObject({ eventType: "INSERT", new: { id: 21 } });
    expect(all.map((change) => change.eventType)).toStrictEqual(["DELETE", "INSERT"]);
    expect(all[0]).toMatchObject({ old: { id: 1 }, new: {} });
  });

  it("shares one channel between listeners that hear the same changes, and leaves it after the last one", async () => {
    const { socket, opened, removed } = setup();
    const first = createListener(socket).setPayload({ filter: "team_id=eq.1" });
    const second = createListener(socket).setPayload({ filter: "team_id=eq.1", event: "*", schema: "public" });
    const firstReceived = await listen(first);
    const secondReceived = await listen(second);
    await listen(createListener(socket).setPayload({ filter: "team_id=eq.1", event: "INSERT" }));
    expect(opened.map(({ filter }) => filter)).toStrictEqual([
      { event: "*", schema: "public", table: "posts", filter: "team_id=eq.1" },
      { event: "INSERT", schema: "public", table: "posts", filter: "team_id=eq.1" },
    ]);

    await writeFromOutside("PATCH", "/posts?id=eq.2", { likes: 4 });
    await eventually(() => expect(secondReceived).toHaveLength(1));
    expect(firstReceived).toStrictEqual(secondReceived);

    stops[0]();
    expect(removed).toStrictEqual([]);
    stops[1]();
    expect(removed).toStrictEqual([opened[0].name]);
  });

  it("starts a listener that joins a channel Realtime confirmed already", async () => {
    const { socket, opened } = setup();
    await listen(createListener(socket));
    const onStart = vi.fn();
    stops.push(createListener(socket).listen(() => {}, { onStart }));
    expect(onStart).toHaveBeenCalledOnce();
    expect(opened).toHaveLength(1);
  });

  // Realtime tries the subscription for about 5 seconds before it refuses it
  it(
    "ends the listeners of a subscription the server refuses",
    { timeout: isRealBackend ? 20_000 : 5000 },
    async () => {
      // `users` is not in the `supabase_realtime` publication
      fakeRealtime?.refusals.set("users", "Unable to subscribe to changes with given parameters");
      const { socket, opened, removed } = setup();
      const errors: Error[] = [];
      socket.onError(({ error }) => errors.push(error as Error));
      const ended = new Promise<Error | null>((resolve) => {
        stops.push(createListener(socket, "users").listen(() => {}, { onEnd: ({ error }) => resolve(error) }));
      });
      const error = await ended;
      expect(error).toBeInstanceOf(SupabaseSubscriptionError);
      expect(error).toMatchObject({ table: "users" });
      expect(error?.message).toMatch(/^Realtime subscription to "users" failed: /);
      expect(errors).toStrictEqual([error]);
      expect(removed).toStrictEqual([opened[0].name]);

      // A later listener subscribes again
      fakeRealtime?.refusals.clear();
      if (fakeRealtime) {
        await listen(createListener(socket, "users"));
        expect(opened).toHaveLength(2);
      }
    },
  );

  it("closes its channels on disconnect and opens them again on connect", async () => {
    const { socket, opened, removed } = setup();
    const received = await listen(createListener(socket).setPayload({ filter: "team_id=eq.2" }));
    await socket.disconnect();
    expect(socket.adapter.connected).toBe(false);
    expect(removed).toStrictEqual([opened[0].name]);

    await socket.connect();
    await eventually(() => expect(opened).toHaveLength(2));
    // Wait for the new channel to stream before writing
    await eventually(() => expect(socket.adapter.connected).toBe(true));
    const confirmed = new Promise<void>((resolve) => {
      stops.push(
        createListener(socket)
          .setPayload({ filter: "team_id=eq.2" })
          .listen(() => {}, { onStart: () => resolve() }),
      );
    });
    await confirmed;
    await writeFromOutside("PATCH", "/posts?id=eq.5", { likes: 2 });
    await eventually(() => expect(received).toHaveLength(1));
  });

  it("does not subscribe before connect when autoConnect is off", async () => {
    const recorded = recordChannels(getRealtimeClient());
    const socket = new Socket({
      url: SUPABASE_URL,
      adapter: SupabaseSocketAdapter(recorded.client),
      adapterOptions: { autoConnect: false },
    });
    sockets.push(socket);
    const listener = socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload | undefined>()({
      topic: "posts",
    });
    const started = new Promise<void>((resolve) => {
      stops.push(listener.listen(() => {}, { onStart: () => resolve() }));
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(recorded.opened).toStrictEqual([]);
    await socket.connect();
    await started;
    expect(recorded.opened).toHaveLength(1);
  });

  it("refuses to emit", () => {
    const { socket } = setup();
    const emitter = socket.createEmitter<string>()({ topic: "posts" });
    expect(() => emitter.emit({ payload: "hello" })).toThrow("Cannot emit events with the Supabase socket adapter");
  });

  describe.skipIf(isRealBackend)("when a channel fails", () => {
    it("reconnects, so every channel starts again", async () => {
      const { socket, opened } = setup();
      const disconnected = vi.fn();
      socket.onDisconnected(disconnected);
      const received = await listen(createListener(socket).setPayload({ filter: "team_id=eq.1" }));
      const channel = fakeRealtime!.open()[0];

      channel.report("CHANNEL_ERROR", new Error("WebSocket closed"));
      await eventually(() => expect(disconnected).toHaveBeenCalledOnce());
      await eventually(() => expect(fakeRealtime!.open()).toHaveLength(1));
      expect(fakeRealtime!.open()[0]).not.toBe(channel);
      await eventually(() => expect(fakeRealtime!.open()[0].status).toBe("SUBSCRIBED"));
      expect(opened).toHaveLength(2);
      expect(socket.adapter.connected).toBe(true);

      await writeFromOutside("PATCH", "/posts?id=eq.1", { likes: 1 });
      await eventually(() => expect(received).toHaveLength(1));

      // Realtime removes a channel asynchronously, so the replaced channel can still speak: it is ignored
      channel.report("SUBSCRIBED");
      channel.deliver({ table: "posts", type: "UPDATE", old: { id: 1 }, new: { id: 1, team_id: 1, likes: 2 } });
      channel.report("CHANNEL_ERROR", new Error("Late failure"));
      expect(received).toHaveLength(1);
      expect(disconnected).toHaveBeenCalledOnce();
    });

    it("treats a channel that times out before it started as a lost connection", async () => {
      const { socket, opened } = setup();
      const listener = createListener(socket);
      const onEnd = vi.fn();
      stops.push(listener.listen(() => {}, { onEnd }));
      await eventually(() => expect(opened).toHaveLength(1));
      const channel = fakeRealtime!.channels[0];
      channel.report("TIMED_OUT");
      await eventually(() => expect(opened).toHaveLength(2));
      expect(onEnd).not.toHaveBeenCalled();
    });

    it("reports a listener callback that throws and keeps delivering to the others", async () => {
      const { socket } = setup();
      const errors: Error[] = [];
      socket.onError(({ error }) => errors.push(error as Error));
      const failing = new Promise<void>((resolve) => {
        stops.push(
          createListener(socket).listen(
            () => {
              throw new Error("Listener failed");
            },
            { onStart: () => resolve() },
          ),
        );
      });
      await failing;
      const received = await listen(createListener(socket));
      await writeFromOutside("PATCH", "/posts?id=eq.1", { likes: 1 });
      await eventually(() => expect(received).toHaveLength(1));
      expect(errors.map((error) => error.message)).toContain("Listener failed");
    });
  });
});
