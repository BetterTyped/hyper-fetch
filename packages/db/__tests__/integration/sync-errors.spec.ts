import { collection, createDb, eq, rowType } from "@hyper-fetch/db";
import type { DbErrorEvent } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import { createApi, createHttpClient } from "../utils/fixtures";
import type { Room } from "../utils/rooms";
import { byRoom, createRoom, createRoomListeners } from "../utils/rooms";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

const setup = () => {
  const client = createHttpClient();
  const getRoom = client.createRequest<{ response: Room }>()({ endpoint: "/rooms/:roomId" });
  const getRooms = client.createRequest<{ response: Room[] }>()({ endpoint: "/rooms/:roomId/list" });
  const socket = createFakeSocket();
  const listeners = createRoomListeners(socket);
  const api = createApi(server);
  api.get("/rooms/:roomId", ({ params }) => ({ data: createRoom(params.roomId) }));
  api.get("/rooms/:roomId/list", ({ params }) => ({ data: [createRoom(params.roomId)] }));
  const db = createDb({
    // A row read by key, kept live by a topic of its own
    room: collection(rowType<Room>(), { key: "roomId" })
      .load(getRoom, { byKey: (roomId) => ({ params: { roomId } }) })
      .sync(listeners.onRoom, { type: "update", byKey: (roomId) => ({ params: { roomId } }) }),
    // A list loaded by request, kept live by a topic per filter value
    listed: collection(rowType<Room>(), { key: "roomId" })
      .load(getRooms, { where: { roomId: { eq: (roomId) => ({ params: { roomId } }), required: true } } })
      .sync(listeners.onRoom, { type: "insert", where: byRoom }),
    // A list loaded from the socket alone
    snapshot: collection(rowType<Room>(), { key: "roomId" }).sync(listeners.onRoom, {
      type: "snapshot",
      rows: (message) => [message],
      where: byRoom,
    }),
  });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { api, socket, db, errors };
};

type Context = ReturnType<typeof setup>;

describe("db [ Sync errors ]", () => {
  let context: Context;

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    context = setup();
  });
  afterEach(() => context.db.destroy());
  afterAll(() => stopServer());

  describe("when the server ends the subscription of an update sync with an error", () => {
    it("keeps the rows, marks them stale, and shows the error next to them", async () => {
      const { db, socket, errors } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      const denied = new Error("not allowed");

      socket.end("rooms/a", denied);

      expect(query.getSnapshot()).toMatchObject({
        status: "ready",
        data: createRoom("a"),
        stale: true,
        error: denied,
      });
      expect(errors).toStrictEqual([{ type: "sync", error: denied, collection: "room" }]);
    });

    it("listens again on refetch, and clears the error once the server starts the subscription", async () => {
      const { db, socket } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      socket.end("rooms/a", new Error("not allowed"));
      expect(socket.count("rooms/a")).toBe(0);

      await query.refetch();

      expect(socket.count("rooms/a")).toBe(1);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false, error: null });
      socket.send("rooms/a", { roomId: "a", online: 5 });
      expect(query.getSnapshot().data).toStrictEqual(createRoom("a", 5));
    });

    it("reports nothing when the server ends the subscription without an error", async () => {
      const { db, socket, errors } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      socket.end("rooms/a");

      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true, error: null });
      expect(errors).toStrictEqual([]);
    });

    it("tells a refused stream apart from a socket that reconnects", async () => {
      const { db, socket } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      socket.disconnect();

      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true, error: null });
    });
  });

  describe("when the server ends the subscription of an insert sync with an error", () => {
    it("shows the error next to the rows of the list", async () => {
      const { db, socket, errors } = context;
      const query = db.listed.where((room) => eq(room.roomId, "a"));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      const denied = new Error("not allowed");

      socket.end("rooms/a", denied);

      expect(query.getSnapshot()).toMatchObject({
        status: "ready",
        data: [createRoom("a")],
        stale: true,
        error: denied,
      });
      expect(errors).toMatchObject([{ type: "sync", error: denied, collection: "listed" }]);
    });

    it("shows the error of the load first, when the load failed too", async () => {
      const { api, db, socket } = context;
      api.get("/rooms/:roomId/list", () => ({ status: 500, data: { message: "down" } }));
      const query = db.listed.where((room) => eq(room.roomId, "a"));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("error"));
      const loadError = query.getSnapshot().error;

      socket.end("rooms/a", new Error("not allowed"));

      expect(query.getSnapshot()).toMatchObject({ status: "error", error: loadError });
    });
  });

  describe("when the server ends the subscription of a snapshot sync with an error", () => {
    it("shows the error next to the rows after the first snapshot", () => {
      const { db, socket, errors } = context;
      const query = db.snapshot.where((room) => eq(room.roomId, "a"));
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      const denied = new Error("not allowed");

      socket.end("rooms/a", denied);

      expect(query.getSnapshot()).toMatchObject({
        status: "ready",
        data: [createRoom("a")],
        stale: true,
        error: denied,
      });
      expect(errors).toMatchObject([{ type: "sync", error: denied, collection: "snapshot" }]);
    });

    it("fails the query that still waits for its first snapshot", () => {
      const { db, socket } = context;
      const query = db.snapshot.where((room) => eq(room.roomId, "a"));
      query.subscribe(() => {});
      const denied = new Error("not allowed");

      socket.end("rooms/a", denied);

      expect(query.getSnapshot()).toMatchObject({ status: "error", data: undefined, error: denied });
    });
  });
});
