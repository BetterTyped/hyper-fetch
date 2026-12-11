import { collection, createDb, eq, rowType } from "@hyper-fetch/db";
import type { StandardSchemaV1 } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import type { TestSocket } from "../utils/fixtures";
import { createApi, createHttpClient, flush } from "../utils/fixtures";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

type Message = { id: string; roomId: string; text: string };
/** A room with the last messages of its chat, kept in the room's row */
type Room = { roomId: string; online: number; recent: Message[] };
type Counter = { id: string; value: number };

/** Only for the listener types, never called: the fake socket builds the listeners the specs use */
const describeListeners = (socket: TestSocket) => ({
  onMessage: socket.createListener<Message>()({ topic: "rooms/:roomId/messages" }),
  onDelta: socket.createListener<{ id: string; by: number }>()({ topic: "counters/deltas" }),
});
type Listeners = ReturnType<typeof describeListeners>;

const message = (id: string, roomId = "a"): Message => ({ id, roomId, text: `#${id}` });

const setup = () => {
  const client = createHttpClient();
  const getRoom = client.createRequest<{ response: Room }>()({ endpoint: "/rooms/:roomId" });
  const getCounters = client.createRequest<{ response: Counter[] }>()({ endpoint: "/counters" });
  const socket = createFakeSocket();
  const onMessage = socket.createListener<Listeners["onMessage"]>("rooms/:roomId/messages");
  const onDelta = socket.createListener<Listeners["onDelta"]>("counters/deltas");
  const api = createApi(server);
  api.get("/rooms/:roomId", ({ params }) => ({ data: { roomId: params.roomId, online: 1, recent: [] } }));
  api.get("/counters", () => ({ data: [{ id: "c", value: 10 }] }));
  return { api, socket, getRoom, getCounters, onMessage, onDelta };
};

type Context = ReturnType<typeof setup>;

const createRoomDb = ({ getRoom, onMessage }: Context, limit = 2) =>
  createDb({
    room: collection(rowType<Room>(), { key: "roomId" })
      .load(getRoom, { byKey: (roomId) => ({ params: { roomId } }) })
      .sync(onMessage, {
        type: "update",
        byKey: (roomId) => ({ params: { roomId } }),
        row: (received, { get }) => ({
          roomId: received.roomId,
          recent: [received, ...(get(received.roomId)?.recent ?? [])].slice(0, limit),
        }),
      }),
  });

describe("db [ sync row context ]", () => {
  let context: Context;

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    context = setup();
  });
  afterAll(() => stopServer());

  describe("when an update sync reads the stored row with get", () => {
    it("keeps a bounded log in one row", async () => {
      const db = createRoomDb(context);
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      context.socket.send("rooms/a/messages", message("1"));
      context.socket.send("rooms/a/messages", message("2"));
      context.socket.send("rooms/a/messages", message("3"));

      expect(query.getSnapshot().data).toStrictEqual({
        roomId: "a",
        online: 1,
        recent: [message("3"), message("2")],
      });
      db.destroy();
    });

    it("changes a counter by the deltas it receives", async () => {
      const { getCounters, onDelta, socket } = context;
      const db = createDb({
        counter: collection(rowType<Counter>(), { key: "id" })
          .load(getCounters)
          .sync(onDelta, {
            type: "update",
            row: (delta, { get }) => ({ id: delta.id, value: (get(delta.id)?.value ?? 0) + delta.by }),
          }),
      });
      const query = db.counter.where((counter) => eq(counter.id, "c"));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      socket.send("counters/deltas", { id: "c", by: 2 });
      socket.send("counters/deltas", { id: "c", by: -5 });

      expect(query.getSnapshot().data).toStrictEqual([{ id: "c", value: 7 }]);
      db.destroy();
    });

    it("sees the row of the response for the events that arrived while it loaded", async () => {
      const { api, socket } = context;
      let answer: () => void = () => {};
      api.get("/rooms/:roomId", ({ params }) => {
        return new Promise((resolve) => {
          answer = () => resolve({ data: { roomId: params.roomId, online: 3, recent: [message("0")] } });
        });
      });
      const db = createRoomDb(context, 5);
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(api.calls).toHaveLength(1));

      socket.send("rooms/a/messages", message("1"));
      answer();

      await vi.waitFor(() => expect(query.getSnapshot().data?.recent).toStrictEqual([message("1"), message("0")]));
      db.destroy();
    });

    it("reads the server row without optimistic changes, and a row the db does not hold as undefined", async () => {
      const { api, getRoom, onMessage, socket } = context;
      const updateRoom = createHttpClient().createRequest<{ response: Room; payload: Partial<Room> }>()({
        endpoint: "/rooms/:roomId",
        method: "PATCH",
      });
      let answer: () => void = () => {};
      api.patch("/rooms/:roomId", () => {
        return new Promise((resolve) => {
          answer = () => resolve({ data: null });
        });
      });
      const read: (Room | undefined)[] = [];
      const db = createDb({
        room: collection(rowType<Room>(), { key: "roomId" })
          .load(getRoom, { byKey: (roomId) => ({ params: { roomId } }) })
          .sync(onMessage, {
            type: "update",
            byKey: (roomId) => ({ params: { roomId } }),
            row: (received, { get }) => {
              read.push(get(received.roomId));
              return { roomId: received.roomId };
            },
          })
          .mutate({
            update: { request: updateRoom, map: (roomId, changes) => ({ params: { roomId }, payload: changes }) },
          }),
      });
      api.get("/rooms/:roomId", ({ params }) => ({
        data: params.roomId === "a" ? { roomId: "a", online: 1, recent: [] } : null,
      }));
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      // The server has no room b, but its topic is still listened to
      const missing = db.room.findOne("b");
      missing.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      await vi.waitFor(() => expect(missing.getSnapshot().isFetching).toBeFalse());
      const write = db.room.update("a", { online: 9 });
      expect(query.getSnapshot().data?.online).toBe(9);

      socket.send("rooms/a/messages", message("1"));
      socket.send("rooms/b/messages", message("2", "b"));

      expect(read).toStrictEqual([{ roomId: "a", online: 1, recent: [] }, undefined]);
      expect(Object.isFrozen(read[0])).toBeTrue();
      await vi.waitFor(() => expect(api.callsTo("/rooms/a", "patch")).toHaveLength(1));
      answer();
      await write;
      db.destroy();
    });
  });

  describe("when an insert sync reads the stored row with get", () => {
    it("keeps fields of the row it replaces", async () => {
      const { getRoom, onMessage, socket } = context;
      const db = createDb({
        room: collection(rowType<Room>(), { key: "roomId" })
          .load(getRoom, { byKey: (roomId) => ({ params: { roomId } }) })
          .sync(onMessage, {
            type: "insert",
            byKey: (roomId) => ({ params: { roomId } }),
            row: (received, { get }) => ({
              roomId: received.roomId,
              online: get(received.roomId)?.online ?? 0,
              recent: [received],
            }),
          }),
      });
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      socket.send("rooms/a/messages", message("1"));

      expect(query.getSnapshot().data).toStrictEqual({ roomId: "a", online: 1, recent: [message("1")] });
      db.destroy();
    });
  });

  describe("when the collection validates its rows with an async schema", () => {
    it("maps every event after the previous one is written, so none of them is lost", async () => {
      const { getRoom, onMessage, socket } = context;
      const schema: StandardSchemaV1<Room, Room> = {
        "~standard": {
          version: 1,
          vendor: "test",
          validate: async (value) => {
            await flush(1);
            return { value: value as Room };
          },
        },
      };
      const db = createDb({
        room: collection(schema, { key: "roomId", validate: "all" })
          .load(getRoom, { byKey: (roomId) => ({ params: { roomId } }) })
          .sync(onMessage, {
            type: "insert",
            byKey: (roomId) => ({ params: { roomId } }),
            row: (received, { get }) => ({
              roomId: received.roomId,
              online: 1,
              recent: [received, ...(get(received.roomId)?.recent ?? [])],
            }),
          }),
      });
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      socket.send("rooms/a/messages", message("1"));
      socket.send("rooms/a/messages", message("2"));
      socket.send("rooms/a/messages", message("3"));

      await vi.waitFor(() =>
        expect(query.getSnapshot().data?.recent).toStrictEqual([message("3"), message("2"), message("1")]),
      );
      db.destroy();
    });
  });
});
