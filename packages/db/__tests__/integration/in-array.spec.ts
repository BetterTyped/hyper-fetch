import { and, collection, createDb, eq, gt, inArray, op, rowType } from "@hyper-fetch/db";
import type { DehydratedDb } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import type { Post, TestSocket } from "../utils/fixtures";
import {
  PostSchema,
  PostSummarySchema,
  createApi,
  createHttpClient,
  createPost,
  createRequests,
  deferred,
  flush,
} from "../utils/fixtures";
import type { Member, Room } from "../utils/rooms";
import { byRoom, createRoom, createRoomListeners } from "../utils/rooms";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

/** Only for the listener type, never called: one stream per member of a room */
const describeMemberListener = (socket: TestSocket) =>
  socket.createListener<Member>()({ topic: "rooms/:roomId/members/:id" });
type MemberListener = ReturnType<typeof describeMemberListener>;

const setup = () => {
  const client = createHttpClient();
  const requests = createRequests(client);
  const getPostsOfTeams = client.createRequest<{ response: Post[]; queryParams?: { teamIds?: number[] } }>()({
    endpoint: "/posts-of-teams",
  });
  const api = createApi(server);
  const socket = createFakeSocket();
  const listeners = createRoomListeners(socket);
  const byTeam = { eq: (teamId: number) => ({ params: { teamId } }), required: true as const };
  const collections = {
    // Every message of a room's topic is the whole state of that room
    room: collection(rowType<Room>(), { key: "roomId" }).sync(listeners.onRoom, {
      type: "snapshot",
      rows: (message) => [message],
      where: byRoom,
    }),
    // The members of a room come without the room
    member: collection(rowType<Member>(), { key: "id" }).sync(listeners.onMembers, {
      type: "snapshot",
      rows: (message, { where }) => message.map((member) => ({ ...member, roomId: where.roomId! })),
      where: byRoom,
    }),
    // One team per request
    post: collection(PostSchema, { key: "id" }).load(requests.getTeamFullPosts, {
      rows: (response) => response.items,
      where: { teamId: byTeam, likes: { gt: (likes) => ({ queryParams: { likes_gt: likes } }) } },
    }),
    // One team per request, in pages
    paged: collection(PostSchema, { key: "id" }).load(requests.getTeamFullPosts, {
      rows: (response) => response.items,
      where: { teamId: byTeam },
      limit: (limit) => ({ queryParams: { limit } }),
    }),
    // One team per request, and an endpoint that takes the list of teams
    listed: collection(PostSchema, { key: "id" })
      .load(requests.getTeamFullPosts, { rows: (response) => response.items, where: { teamId: byTeam } })
      .load(getPostsOfTeams, {
        where: { teamId: { inArray: (teamIds) => ({ queryParams: { teamIds } }), required: true } },
      }),
    // Two endpoints that take one team at a time. The second one also filters by likes.
    summary: collection(PostSummarySchema, { key: "id" })
      .load(requests.getTeamPosts, { where: { teamId: byTeam } })
      .load(requests.getTeamPosts, {
        where: { teamId: byTeam, likes: { gt: (likes) => ({ queryParams: { likes_gt: likes } }) } },
      }),
  };
  return { api, socket, collections, db: createDb(collections) };
};

type Context = ReturnType<typeof setup>;

// oxlint-disable-next-line unicorn/prefer-structured-clone -- the point is a JSON round trip, which structuredClone is not
const overTheWire = (state: DehydratedDb) => JSON.parse(JSON.stringify(state)) as DehydratedDb;

/** Answers each team with two posts of its own: team 1 holds posts 11 and 12 */
const answerTeams = ({ api }: Context) => {
  api.get("/teams/:teamId/full-posts", ({ params }) => {
    const teamId = Number(params.teamId);
    return { data: { items: [1, 2].map((index) => createPost(teamId * 10 + index, { teamId, likes: index })) } };
  });
};

const teamsCalled = ({ api }: Context) => {
  return api.calls.map((call) => call.path.match(/^\/teams\/(\d+)\/full-posts$/)?.[1]).filter(Boolean);
};

describe("db [ inArray on a required filter ]", () => {
  let context: Context;

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    context = setup();
  });
  afterEach(() => context.db.destroy());
  afterAll(() => stopServer());

  describe("when a snapshot sync takes one value at a time", () => {
    it("subscribes one topic per value and is ready once every value has its snapshot", () => {
      const { db, socket } = context;
      const query = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      const listener = vi.fn();
      query.subscribe(listener);

      expect(socket.count("rooms/a")).toBe(1);
      expect(socket.count("rooms/b")).toBe(1);
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });

      // The rooms arrive out of order, and one room alone is not the answer
      socket.send("rooms/b", createRoom("b", 2));
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });

      socket.send("rooms/a", createRoom("a", 1));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null, stale: false });
      // Without an order, the rows follow the order of the values
      expect(query.getSnapshot().data).toStrictEqual([createRoom("a", 1), createRoom("b", 2)]);

      socket.send("rooms/b", createRoom("b", 7));
      expect(query.getSnapshot().data).toStrictEqual([createRoom("a", 1), createRoom("b", 7)]);
    });

    it("follows the order of the values the query lists", () => {
      const { db, socket } = context;
      const query = db.room.where((room) => inArray(room.roomId, ["b", "a"]));
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      socket.send("rooms/b", createRoom("b"));

      expect(query.getSnapshot().data?.map((room) => room.roomId)).toStrictEqual(["b", "a"]);
    });

    it("shares each value's subscription with the queries that ask for that value alone", () => {
      const { db, socket } = context;
      const single = db.room.where((room) => eq(room.roomId, "a"));
      single.subscribe(() => {});
      socket.send("rooms/a", createRoom("a", 4));

      const query = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      query.subscribe(() => {});
      expect(socket.count("rooms/a")).toBe(1);
      expect(socket.count("rooms/b")).toBe(1);

      socket.send("rooms/b", createRoom("b", 5));
      expect(query.getSnapshot().data).toStrictEqual([createRoom("a", 4), createRoom("b", 5)]);
      expect(db.inspect().collections.find((item) => item.name === "room")!.subsets).toHaveLength(2);
    });

    it("subscribes only the new value when the list grows, and keeps the others' listeners", () => {
      const { db, socket } = context;
      const before = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      const leave = before.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      socket.send("rooms/b", createRoom("b"));

      // A component whose list changed leaves the old query and mounts the new one
      leave();
      const after = db.room.where((room) => inArray(room.roomId, ["a", "b", "c"]));
      after.subscribe(() => {});

      expect([socket.count("rooms/a"), socket.count("rooms/b"), socket.count("rooms/c")]).toStrictEqual([1, 1, 1]);
      expect(after.getSnapshot().status).toBe("loading");
      socket.send("rooms/c", createRoom("c"));
      expect(after.getSnapshot().data?.map((room) => room.roomId)).toStrictEqual(["a", "b", "c"]);
    });

    it("loads a repeated value once and an empty list as an empty result", () => {
      const { db, socket } = context;
      const repeated = db.room.where((room) => inArray(room.roomId, ["a", "a"]));
      repeated.subscribe(() => {});
      expect(socket.count("rooms/a")).toBe(1);
      expect(repeated.explain().parts).toHaveLength(1);

      const empty = db.room.where((room) => inArray(room.roomId, []));
      expect(empty.getSnapshot()).toMatchObject({ status: "ready", data: [] });
      empty.subscribe(() => {});
      expect(empty.getSnapshot()).toMatchObject({ status: "ready", data: [], isFetching: false });
      expect(empty.explain()).toMatchObject({ kind: "list", parts: [], answeredLocally: true });
    });

    it("orders, limits, filters and selects over the rows of every value", () => {
      const { db, socket } = context;
      const query = db.room
        .where((room) => and(inArray(room.roomId, ["a", "b", "c"]), gt(room.online, 1)))
        .orderBy((room) => room.online, "desc")
        .limit(2)
        .select((room) => ({ id: room.roomId }));
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a", 1));
      socket.send("rooms/b", createRoom("b", 5));
      socket.send("rooms/c", createRoom("c", 9));

      expect(query.getSnapshot().data).toStrictEqual([{ id: "c" }, { id: "b" }]);

      socket.send("rooms/a", createRoom("a", 20));
      expect(query.getSnapshot().data).toStrictEqual([{ id: "a" }, { id: "c" }]);
    });

    it("explains the load of each value", () => {
      const { db, socket } = context;
      const query = db.room.where((room) => and(inArray(room.roomId, ["a", "b"]), gt(room.online, 1)));
      const idle = query.explain();
      expect(idle).toMatchObject({ kind: "list", loader: 0, sent: [], answeredLocally: false, syncs: [] });
      expect(idle.parts).toStrictEqual([
        { sent: [{ op: "eq", field: "roomId", value: "a" }], answeredLocally: false },
        { sent: [{ op: "eq", field: "roomId", value: "b" }], answeredLocally: false },
      ]);
      expect(idle.local).toStrictEqual([
        { op: "inArray", field: "roomId", value: ["a", "b"] },
        { op: "gt", field: "online", value: 1 },
      ]);

      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      expect(query.explain().syncs).toStrictEqual([
        { type: "snapshot", topic: "rooms/a" },
        { type: "snapshot", topic: "rooms/b" },
      ]);
    });

    it("reports the error of a value whose listener failed, and recovers with its next snapshot", async () => {
      const { db, socket } = context;
      const query = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      const denied = new Error("Denied");
      socket.end("rooms/b", denied);

      expect(query.getSnapshot()).toMatchObject({ status: "error", data: undefined, error: denied });

      await flush();
      const refetch = query.refetch();
      expect(socket.count("rooms/b")).toBe(1);
      socket.send("rooms/b", createRoom("b"));
      await refetch;
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null });
      expect(query.getSnapshot().data).toHaveLength(2);
    });

    it("is stale while one of its values waits for a snapshot after a reconnect", () => {
      const { db, socket } = context;
      const query = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      socket.send("rooms/b", createRoom("b"));

      socket.disconnect();
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true });
      socket.connect();
      socket.send("rooms/a", createRoom("a"));
      expect(query.getSnapshot().stale).toBe(true);
      socket.send("rooms/b", createRoom("b"));
      expect(query.getSnapshot().stale).toBe(false);
    });

    it("releases every value's listener after gcTime", () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { socket, collections } = context;
      const db = createDb(collections, { gcTime: 1000 });
      const unsubscribe = db.room.where((room) => inArray(room.roomId, ["a", "b"])).subscribe(() => {});
      unsubscribe();

      vi.advanceTimersByTime(1000);
      expect(socket.count("rooms/a") + socket.count("rooms/b")).toBe(0);
      db.destroy();
      vi.useRealTimers();
    });

    it("loads the rows of a one-to-many join from the joined collection's topics, one per parent", () => {
      const { db, socket } = context;
      const query = db.room
        .where((room) => inArray(room.roomId, ["a", "b"]))
        .join("members", db.member, { by: (room) => room.roomId, on: "roomId" });
      query.subscribe(() => {});
      socket.send("rooms/a", createRoom("a"));
      socket.send("rooms/b", createRoom("b"));

      expect(socket.count("rooms/a/members")).toBe(1);
      expect(socket.count("rooms/b/members")).toBe(1);
      socket.send("rooms/a/members", [{ id: "m1", name: "Ada" }]);
      socket.send("rooms/b/members", [
        { id: "m2", name: "Bo" },
        { id: "m3", name: "Cy" },
      ]);

      expect(query.getSnapshot().data?.map((room) => room.members.map((member) => member.name))).toStrictEqual([
        ["Ada"],
        ["Bo", "Cy"],
      ]);
      expect(
        db.member
          .local()
          .getSnapshot()
          .data?.map((member) => member.roomId),
      ).toStrictEqual(["a", "b", "b"]);
    });
  });

  describe("when a loader sends the whole list and a sync takes one value at a time", () => {
    const createRoomsDb = ({ api, socket }: Context, gcTime?: number) => {
      const client = createHttpClient();
      const getRooms = client.createRequest<{ response: Room[]; queryParams?: { ids?: string } }>()({
        endpoint: "/rooms",
      });
      const listeners = createRoomListeners(socket);
      api.get("/rooms", ({ url }) => ({
        data: (url.searchParams.get("ids") ?? "").split(",").map((roomId) => createRoom(roomId)),
      }));
      return createDb(
        {
          room: collection(rowType<Room>(), { key: "roomId" })
            .load(getRooms, {
              where: { roomId: { inArray: (ids) => ({ queryParams: { ids: ids.join(",") } }), required: true } },
            })
            .sync(listeners.onRoom, { type: "update", where: byRoom }),
        },
        gcTime === undefined ? {} : { gcTime },
      );
    };

    it("sends one request and keeps every value live through its own topic", async () => {
      const { api, socket } = context;
      const db = createRoomsDb(context);
      const query = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(api.callsTo("/rooms")).toHaveLength(1);
      expect([socket.count("rooms/a"), socket.count("rooms/b")]).toStrictEqual([1, 1]);
      socket.send("rooms/a", createRoom("a", 7));
      expect(query.getSnapshot().data).toStrictEqual([createRoom("a", 7), createRoom("b")]);
      expect(query.explain().syncs.map((sync) => sync.topic)).toStrictEqual(["rooms/a", "rooms/b"]);
      db.destroy();
    });

    it("shares each value's topic with the queries that ask for that value alone, and subscribes a repeated value once", async () => {
      const { socket } = context;
      const db = createRoomsDb(context);
      const list = db.room.where((room) => inArray(room.roomId, ["a", "b", "a"])).orderBy((room) => room.roomId);
      list.subscribe(() => {});
      await vi.waitFor(() => expect(list.getSnapshot().status).toBe("ready"));
      const single = db.room.where((room) => inArray(room.roomId, ["a"]));
      single.subscribe(() => {});
      await vi.waitFor(() => expect(single.getSnapshot().status).toBe("ready"));

      expect([socket.count("rooms/a"), socket.count("rooms/b")]).toStrictEqual([1, 1]);
      socket.send("rooms/a", createRoom("a", 4));
      expect(single.getSnapshot().data).toStrictEqual([createRoom("a", 4)]);
      expect(list.getSnapshot().data).toStrictEqual([createRoom("a", 4), createRoom("b")]);
      db.destroy();
    });

    it("keeps the topics of the values both lists hold when the list changes, and releases the others after gcTime", async () => {
      const { socket } = context;
      const db = createRoomsDb(context, 1000);
      const before = db.room.where((room) => inArray(room.roomId, ["a", "b"]));
      const leave = before.subscribe(() => {});
      await vi.waitFor(() => expect(before.getSnapshot().status).toBe("ready"));

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const after = db.room.where((room) => inArray(room.roomId, ["b", "c"]));
      after.subscribe(() => {});
      leave();
      expect([socket.count("rooms/a"), socket.count("rooms/b"), socket.count("rooms/c")]).toStrictEqual([1, 1, 1]);

      vi.advanceTimersByTime(1000);
      expect([socket.count("rooms/a"), socket.count("rooms/b"), socket.count("rooms/c")]).toStrictEqual([0, 1, 1]);
      vi.useRealTimers();
      db.destroy();
    });

    it("subscribes once per value of the list and the value of an eq that fill one sync together", async () => {
      const { api, socket } = context;
      const client = createHttpClient();
      const getMembers = client.createRequest<{ response: Member[]; queryParams?: { ids?: string } }>()({
        endpoint: "/rooms/:roomId/members",
      });
      const onMember = socket.createListener<MemberListener>("rooms/:roomId/members/:id");
      api.get("/rooms/:roomId/members", ({ params, url }) => ({
        data: (url.searchParams.get("ids") ?? "")
          .split(",")
          .map((id) => ({ id, roomId: params.roomId, name: `Member ${id}` })),
      }));
      const db = createDb({
        member: collection(rowType<Member>(), { key: "id" })
          .load(getMembers, {
            where: {
              roomId: { eq: (roomId) => ({ params: { roomId } }), required: true },
              id: { inArray: (ids) => ({ queryParams: { ids: ids.join(",") } }), required: true },
            },
          })
          .sync(onMember, {
            type: "update",
            where: { roomId: byRoom.roomId, id: { eq: (id) => ({ params: { id } }) } },
          }),
      });
      const query = db.member
        .where((member) => and(eq(member.roomId, "a"), inArray(member.id, ["1", "2"])))
        .orderBy((member) => member.id);
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(api.callsTo("/rooms/a/members")).toHaveLength(1);
      expect([socket.count("rooms/a/members/1"), socket.count("rooms/a/members/2")]).toStrictEqual([1, 1]);
      socket.send("rooms/a/members/2", { id: "2", roomId: "a", name: "Renamed" });
      expect(query.getSnapshot().data?.map((member) => member.name)).toStrictEqual(["Member 1", "Renamed"]);
      db.destroy();
    });

    it("subscribes nothing for an empty list", async () => {
      const db = createRoomsDb(context);
      const query = db.room.where((room) => inArray(room.roomId, []));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(query.explain().syncs).toStrictEqual([]);
      db.destroy();
    });
  });

  describe("when a request loader takes one value at a time", () => {
    it("sends one request per value and shows the rows once every request is back", async () => {
      const { api, db } = context;
      const second = deferred();
      api.get("/teams/:teamId/full-posts", async ({ params }) => {
        const teamId = Number(params.teamId);
        if (teamId === 2) {
          await second.promise;
        }
        return { data: { items: [createPost(teamId * 10 + 1, { teamId })] } };
      });
      const query = db.post.where((post) => inArray(post.teamId, [1, 2]));
      query.subscribe(() => {});

      await vi.waitFor(() => expect(db.post.local().getSnapshot().data).toHaveLength(1));
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined, isFetching: true });

      second.resolve();
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(query.getSnapshot().data?.map((post) => post.id)).toStrictEqual([11, 21]);
      expect(query.getSnapshot().isFetching).toBe(false);
      expect(teamsCalled(context)).toStrictEqual(["1", "2"]);
    });

    it("sends the other conditions with every request", async () => {
      answerTeams(context);
      const { api, db } = context;
      const query = db.post.where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 1)));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(api.calls.map((call) => call.url.searchParams.get("likes_gt"))).toStrictEqual(["1", "1"]);
      expect(query.getSnapshot().data?.map((post) => post.id)).toStrictEqual([12, 22]);
    });

    it("answers a value from a fresh list that already holds its rows", async () => {
      answerTeams(context);
      const { api, db } = context;
      const team = db.post.where((post) => eq(post.teamId, 1));
      team.subscribe(() => {});
      await vi.waitFor(() => expect(team.getSnapshot().status).toBe("ready"));

      const query = db.post.where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 1)));
      expect(query.explain().parts?.map((part) => part.answeredLocally)).toStrictEqual([true, false]);
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(teamsCalled(context)).toStrictEqual(["1", "2"]);
      expect(api.calls[1].url.searchParams.get("likes_gt")).toBe("1");
      expect(query.getSnapshot().data?.map((post) => post.id)).toStrictEqual([12, 22]);
      expect(query.explain().parts?.map((part) => part.answeredLocally)).toStrictEqual([true, false]);
    });

    it("is answered locally when fresh lists hold every value", async () => {
      answerTeams(context);
      const { db } = context;
      const teams = [1, 2].map((teamId) => db.post.where((post) => eq(post.teamId, teamId)));
      teams.forEach((team) => team.subscribe(() => {}));
      await vi.waitFor(() => expect(teams.every((team) => team.getSnapshot().status === "ready")).toBe(true));

      const query = db.post.where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 1)));
      // A first render reads the loaded lists without subscribing
      expect(query.getSnapshot()).toMatchObject({ status: "ready" });
      expect(query.getSnapshot().data?.map((post) => post.id)).toStrictEqual([12, 22]);
      expect(query.explain().answeredLocally).toBe(true);
      expect(teamsCalled(context)).toHaveLength(2);
    });

    it("reports the failure of one value and shows the rows after a refetch that succeeds", async () => {
      const { api, db } = context;
      let fail = true;
      api.get("/teams/:teamId/full-posts", ({ params }) => {
        const teamId = Number(params.teamId);
        return teamId === 2 && fail
          ? { status: 500, data: { message: "Down" } }
          : { data: { items: [createPost(teamId)] } };
      });
      const query = db.post.where((post) => inArray(post.teamId, [1, 2]));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("error"));
      expect(query.getSnapshot()).toMatchObject({ data: undefined, error: { message: "Down" } });

      fail = false;
      await query.refetch();
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null });
      expect(query.getSnapshot().data?.map((post) => post.id)).toStrictEqual([1, 2]);
      // The refetch reloads every value
      expect(teamsCalled(context)).toStrictEqual(["1", "2", "1", "2"]);
    });

    it("pages through the rows of every value in an infinite query", async () => {
      answerTeams(context);
      const { db } = context;
      const feed = db.post
        .where((post) => inArray(post.teamId, [1, 2]))
        .orderBy((post) => post.id)
        .infinite({ pageSize: 3 });
      feed.subscribe(() => {});
      await vi.waitFor(() => expect(feed.getSnapshot().status).toBe("ready"));
      expect(feed.getSnapshot()).toMatchObject({ hasNextPage: true });
      expect(feed.getSnapshot().data?.map((post) => post.id)).toStrictEqual([11, 12, 21]);

      await feed.fetchNextPage();
      expect(feed.getSnapshot().data?.map((post) => post.id)).toStrictEqual([11, 12, 21, 22]);
      expect(feed.getSnapshot().hasNextPage).toBe(false);
      expect(teamsCalled(context)).toHaveLength(2);
    });

    it("renders on the client what the server loaded", async () => {
      answerTeams(context);
      const { db, collections } = context;
      const query = db.post.where((post) => inArray(post.teamId, [1, 2]));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      const client = createDb(collections, { state: overTheWire(db.dehydrate()) });
      const hydrated = client.post.where((post) => inArray(post.teamId, [1, 2]));
      expect(hydrated.getSnapshot().status).toBe("ready");
      expect(hydrated.getSnapshot().data?.map((post) => post.id)).toStrictEqual([11, 12, 21, 22]);
      client.destroy();
    });

    it("sends one request when another loader takes the whole list", async () => {
      const { api, db } = context;
      api.get("/posts-of-teams", () => ({ data: [createPost(1), createPost(2, { teamId: 2 })] }));
      const query = db.listed.where((post) => inArray(post.teamId, [1, 2]));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(api.calls.map((call) => call.path)).toStrictEqual(["/posts-of-teams"]);
      expect(query.explain()).toMatchObject({ loader: 1, sent: [{ op: "inArray", field: "teamId" }] });
      expect(query.explain().parts).toBeUndefined();
    });

    it("has no pages to fetch, so fetchNextPage resolves without a request", async () => {
      answerTeams(context);
      const { db } = context;
      const query = db.post.where((post) => inArray(post.teamId, [1, 2]));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      await query.fetchNextPage();
      expect(query.getSnapshot().hasNextPage).toBe(false);
      expect(teamsCalled(context)).toHaveLength(2);
    });

    it("picks the loader that sends the most of the query, and the first declared on a tie", async () => {
      const { api, db } = context;
      api.get("/teams/:teamId/posts", () => ({ data: [] }));
      const plain = db.summary.where((post) => inArray(post.teamId, [1, 2]));
      const liked = db.summary.where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 3)));

      expect(plain.explain()).toMatchObject({ loader: 0, local: [{ op: "inArray", field: "teamId" }] });
      expect(liked.explain()).toMatchObject({ loader: 1, local: [{ op: "inArray", field: "teamId" }] });
      expect(liked.explain().parts?.[1].sent).toStrictEqual([
        { op: "eq", field: "teamId", value: 2 },
        { op: "gt", field: "likes", value: 3 },
      ]);

      liked.subscribe(() => {});
      await vi.waitFor(() => expect(liked.getSnapshot().status).toBe("ready"));
      expect(api.calls.map((call) => call.url.searchParams.get("likes_gt"))).toStrictEqual(["3", "3"]);
    });

    it("cannot split a query whose server-only operator the loader does not send", () => {
      const { db } = context;
      const query = db.post.where((post) => and(inArray(post.teamId, [1, 2]), op("search", post.title, "tea")));
      // @ts-expect-error no loader declares `search`
      query.subscribe(() => {});

      expect(query.getSnapshot().status).toBe("error");
      expect(query.explain().kind).toBe("error");
    });

    it("cannot split a paginated loader, whose pages of several values have no common order", () => {
      const { db } = context;
      const query = db.paged.where((post) => inArray(post.teamId, [1, 2]));
      // @ts-expect-error a paginated loader takes its required filter with `eq`
      query.subscribe(() => {});

      expect(query.getSnapshot().status).toBe("error");
      expect(String(query.getSnapshot().error)).toBe(
        'Error: No loader of "paged" can serve this query. Set its required filters, or read the rows the db holds ' +
          "with `.local()`.",
      );
    });
  });
});
