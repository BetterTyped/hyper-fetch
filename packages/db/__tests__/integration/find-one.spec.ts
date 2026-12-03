import { collection, createDb, eq, inArray, rowType } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import type { SnapshotListeners } from "../utils/fixtures";
import { PostSchema, createApi, createHttpClient, createPost, createRequests } from "../utils/fixtures";
import type { Member, Room } from "../utils/rooms";
import { byRoom, createRoom, createRoomListeners } from "../utils/rooms";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

/** Subscribes through a structural type, the way a generic helper does, which drops the query's servable check */
const watch = <Query extends { subscribe: (listener: () => void) => () => void }>(query: Query) => {
  return query.subscribe(() => {});
};

const setup = () => {
  const client = createHttpClient();
  const requests = createRequests(client);
  const api = createApi(server);
  const socket = createFakeSocket();
  const onTeamPosts = socket.createListener<SnapshotListeners["onTeamPosts"]>("teams/:teamId/posts/snapshot");
  const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };
  const rooms = createRoomListeners(socket);
  const db = createDb({
    // A snapshot per room: its only filter is the collection's key, so it loads one row by key
    room: collection(rowType<Room>(), { key: "roomId" }).sync(rooms.onRoomState, {
      type: "snapshot",
      rows: (message) => (message ? [message] : []),
      where: byRoom,
    }),
    // One stream per room that carries the room first and its changes after it
    stream: collection(rowType<Room>(), { key: "roomId" }).syncChanges(rooms.onRoomStream, {
      snapshot: ({ data }) => (data.type === "snapshot" ? [data.room] : undefined),
      changes: ({ data }) => ({ upsert: data.type === "change" ? [data.room] : [], delete: [] }),
      where: byRoom,
    }),
    member: collection(rowType<Member>(), { key: "id" }).sync(rooms.onMembers, {
      type: "snapshot",
      rows: (message, { where }) => message.map((member) => ({ ...member, roomId: where.roomId! })),
      where: byRoom,
    }),
    // Loads by key and by team
    post: collection(PostSchema, { key: "id" })
      .load(requests.getTeamFullPosts, {
        rows: (response) => response.items,
        where: { teamId: { eq: (teamId) => ({ params: { teamId } }), required: true } },
      })
      .load(requests.getPost, { byKey: (id) => ({ params: { postId: id } }) }),
    // Reads several keys in one request, which leaves out the rows the server does not have
    batched: collection(PostSchema, { key: "id" }).load(requests.getPostsByIds, {
      byKeys: (ids) => ({ queryParams: { ids } }),
    }),
    // Loads by team only, so nothing reads one row by key
    scoped: collection(PostSchema, { key: "id" }).sync(onTeamPosts, { type: "snapshot", where: byTeam }),
    // A request loads its lists, and nothing reads one row
    listed: collection(PostSchema, { key: "id" }).load(requests.getTeamFullPosts, {
      rows: (response) => response.items,
      where: { teamId: { eq: (teamId) => ({ params: { teamId } }), required: true } },
    }),
    // A snapshot per room and number of people online: the key alone does not pick one
    wide: collection(rowType<Room>(), { key: "roomId" }).sync(rooms.onRoom, {
      type: "snapshot",
      rows: (message) => [message],
      where: { ...byRoom, online: { eq: (online: number) => ({ params: { online } }) } },
    }),
    // Nothing loads it
    draft: collection(rowType<{ id: number; title: string }>(), { key: "id" }),
  });
  return { api, db, socket };
};

type Context = ReturnType<typeof setup>;

describe("db [ findOne ]", () => {
  let context: Context;

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    context = setup();
  });
  afterEach(() => context.db.destroy());
  afterAll(() => stopServer());

  describe("when no loader reads a row by key", () => {
    it("reports an error that points to local(), like a list query no loader can serve", () => {
      const { db, socket } = context;
      const query = db.scoped.findOne(1);
      watch(query);

      const state = query.getSnapshot();
      expect(state.status).toBe("error");
      expect(state.data).toBeUndefined();
      expect(String(state.error)).toBe(
        'Error: No loader of "scoped" reads a row by key, so `findOne` cannot load it. ' +
          "Add a loader with `byKey` or `byKeys`, or read the rows the db holds with `.local()`.",
      );
      expect(query.explain()).toMatchObject({ kind: "error", answeredLocally: false });
      expect(socket.count("teams/1/posts/snapshot")).toBe(0);
    });

    it("reports the same error for a collection nothing loads", () => {
      const { db } = context;
      const query = db.draft.findOne(1);
      watch(query);

      expect(query.getSnapshot().status).toBe("error");
    });

    it("reports the same error when only list requests load the collection", () => {
      const { api, db } = context;
      const query = db.listed.findOne(1);
      watch(query);

      expect(query.getSnapshot().status).toBe("error");
      expect(api.calls).toHaveLength(0);
    });

    it("reports the same error when a snapshot sync needs more than the key", () => {
      const { db, socket } = context;
      const query = db.wide.findOne("a");
      watch(query);

      expect(query.getSnapshot().status).toBe("error");
      expect(socket.count("rooms/a")).toBe(0);
    });

    it("still reads the rows the db holds with local()", () => {
      const { db, socket } = context;
      const query = db.scoped.findOne(1).local();
      query.subscribe(() => {});
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: undefined, error: null });
      expect(query.explain()).toMatchObject({ kind: "one", answeredLocally: true });

      db.scoped.where((post) => eq(post.teamId, 1)).subscribe(() => {});
      socket.send("teams/1/posts/snapshot", [createPost(1)]);

      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: createPost(1) });
    });
  });

  describe("when a loader reads the row by key", () => {
    it("is loading before anything subscribes, so a first render never shows a missing row", async () => {
      const { api, db } = context;
      api.get("/posts/:postId", () => ({ data: createPost(1) }));
      const query = db.post.findOne(1);

      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });

      query.subscribe(() => {});
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(query.getSnapshot().data).toStrictEqual(createPost(1));
    });

    it("shows a row the db already holds before anything subscribes", async () => {
      const { api, db } = context;
      api.get("/teams/:teamId/full-posts", () => ({ data: { items: [createPost(1)] } }));
      const list = db.post.where((post) => eq(post.teamId, 1));
      list.subscribe(() => {});
      await vi.waitFor(() => expect(list.getSnapshot().status).toBe("ready"));

      expect(db.post.findOne(1).getSnapshot()).toMatchObject({ status: "ready", data: createPost(1) });
    });

    it("shows a row the server does not have as missing once its load is back, also to a later reader", async () => {
      const { api, db } = context;
      api.get("/posts-by-ids", () => ({ data: [] }));
      const query = db.batched.findOne(7);
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null }));
      expect(query.getSnapshot().data).toBeUndefined();
      unsubscribe();

      // The subset that loaded the key is still held, so a reader that has not subscribed yet knows the answer
      expect(db.batched.findOne(7).getSnapshot()).toMatchObject({ status: "ready", data: undefined });
    });
  });

  describe("when a snapshot sync is scoped by the collection's key", () => {
    it("loads the row from the snapshot of its key", () => {
      const { db, socket } = context;
      const query = db.room.findOne("a");
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });

      query.subscribe(() => {});
      expect(socket.count("rooms/a/state")).toBe(1);
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined, isFetching: true });

      socket.send("rooms/a/state", createRoom("a", 3));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: createRoom("a", 3), stale: false });

      socket.send("rooms/a/state", createRoom("a", 4));
      expect(query.getSnapshot().data).toStrictEqual(createRoom("a", 4));
    });

    it("explains the snapshot it loads from", () => {
      const { db } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});

      expect(query.explain()).toStrictEqual({
        kind: "one",
        loader: 0,
        sent: [{ op: "eq", field: "roomId", value: "a" }],
        local: [],
        answeredLocally: false,
        syncs: [{ type: "snapshot", topic: "rooms/a/state" }],
      });
    });

    it("shares the subscription with the list queries of that key", () => {
      const { db, socket } = context;
      const one = db.room.findOne("a");
      const list = db.room.where((room) => eq(room.roomId, "a"));
      const several = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      one.subscribe(() => {});
      list.subscribe(() => {});
      several.subscribe(() => {});

      expect(socket.count("rooms/a/state")).toBe(1);
      socket.send("rooms/a/state", createRoom("a"));
      expect(one.getSnapshot().data).toStrictEqual(createRoom("a"));
      expect(list.getSnapshot().data).toStrictEqual([createRoom("a")]);
    });

    it("shows a row another query loaded before anything subscribes", () => {
      const { db, socket } = context;
      db.room.where((room) => eq(room.roomId, "a")).subscribe(() => {});
      socket.send("rooms/a/state", createRoom("a"));

      expect(db.room.findOne("a").getSnapshot()).toMatchObject({ status: "ready", data: createRoom("a") });
    });

    it("shows a row the server does not have as missing, and a row that left as gone", () => {
      const { db, socket } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      socket.send("rooms/a/state", null);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: undefined, error: null });

      socket.send("rooms/a/state", createRoom("a"));
      expect(query.getSnapshot().data).toStrictEqual(createRoom("a"));

      socket.send("rooms/a/state", null);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: undefined });
    });

    it("reports the failure of its listener", () => {
      const { db, socket } = context;
      const query = db.room.findOne("a");
      query.subscribe(() => {});
      const denied = new Error("Denied");
      socket.end("rooms/a/state", denied);

      expect(query.getSnapshot()).toMatchObject({ status: "error", data: undefined, error: denied });
    });

    it("loads the row from a stream of changes that starts with a snapshot", () => {
      const { db, socket } = context;
      const query = db.stream.findOne("a");
      query.subscribe(() => {});
      expect(socket.count("rooms/a/stream")).toBe(1);

      socket.send("rooms/a/stream", { type: "snapshot", room: createRoom("a", 1) });
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: createRoom("a", 1) });

      socket.send("rooms/a/stream", { type: "change", room: createRoom("a", 2) });
      expect(query.getSnapshot().data).toStrictEqual(createRoom("a", 2));
    });

    it("loads the rows a join points to, one snapshot per key, and releases the ones no result needs", () => {
      const { db, socket } = context;
      const query = db.member
        .where((member) => eq(member.roomId, "a"))
        .join("room", db.room, { by: (member) => member.roomId });
      query.subscribe(() => {});
      expect(socket.count("rooms/a/state")).toBe(0);

      socket.send("rooms/a/members", [{ id: "m1", name: "Ada" }]);
      expect(socket.count("rooms/a/state")).toBe(1);
      expect(query.getSnapshot().data?.[0].room).toBeUndefined();

      socket.send("rooms/a/state", createRoom("a", 9));
      expect(query.getSnapshot().data).toStrictEqual([
        { id: "m1", name: "Ada", roomId: "a", room: createRoom("a", 9) },
      ]);

      socket.send("rooms/a/members", []);
      expect(query.getSnapshot().data).toStrictEqual([]);
      expect(db.inspect().collections.find((item) => item.name === "room")!.subsets[0].observers).toBe(0);
    });
  });
});
