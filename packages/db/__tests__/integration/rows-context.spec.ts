import { and, collection, createDb, eq, gt, rowType } from "@hyper-fetch/db";
import type { RowsContext } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import { createApi, createHttpClient } from "../utils/fixtures";
import type { Member, Room } from "../utils/rooms";
import { byRoom, createRoom, createRoomListeners } from "../utils/rooms";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

/** A post as the server sends it: without its team, and with an id that is unique only inside the team */
type ServerPost = { id: number; title: string; likes: number };
type TeamPost = { key: string; id: number; teamId: number; title: string; likes: number };

const setup = () => {
  const client = createHttpClient();
  const getTeamPosts = client.createRequest<{
    response: ServerPost[];
    queryParams?: { likes_gt?: number; cursor?: string };
  }>()({ endpoint: "/teams/:teamId/posts" });
  const getTeamPage = client.createRequest<{
    response: { items: ServerPost[]; next: string | null };
    queryParams?: { cursor?: string };
  }>()({ endpoint: "/teams/:teamId/pages" });
  const getPost = client.createRequest<{ response: TeamPost }>()({ endpoint: "/posts/:key" });
  const socket = createFakeSocket();
  const listeners = createRoomListeners(socket);
  const contexts: RowsContext<unknown>[] = [];
  const toRows = (posts: ServerPost[], { where }: RowsContext<TeamPost>): TeamPost[] => {
    contexts.push({ where });
    return posts.map((post) => ({ ...post, key: `${where.teamId}:${post.id}`, teamId: where.teamId! }));
  };
  const byTeam = { eq: (teamId: number) => ({ params: { teamId } }), required: true as const };
  const db = createDb({
    post: collection(rowType<TeamPost>(), { key: "key" })
      .load(getTeamPosts, {
        rows: toRows,
        where: { teamId: byTeam, likes: { gt: (likes) => ({ queryParams: { likes_gt: likes } }) } },
      })
      .load(getPost, {
        rows: (response, context) => {
          contexts.push(context);
          return [response];
        },
        byKey: (key) => ({ params: { key } }),
      }),
    paged: collection(rowType<TeamPost>(), { key: "key" }).load(getTeamPage, {
      rows: (response, context) => toRows(response.items, context),
      where: { teamId: byTeam },
      cursor: (response) => response.next,
      page: (cursor) => ({ queryParams: { cursor } }),
    }),
    member: collection(rowType<Member>(), { key: "id" }).sync(listeners.onMembers, {
      type: "snapshot",
      rows: (message, context) => {
        contexts.push(context);
        return message.map((member) => ({ ...member, roomId: context.where.roomId! }));
      },
      where: byRoom,
    }),
    room: collection(rowType<Room>(), { key: "roomId" }).sync(listeners.onPlayers, {
      type: "snapshot",
      rows: (message, context) => {
        contexts.push(context);
        return message.map((player) => createRoom(player.id));
      },
    }),
  });
  return { api: createApi(server), db, socket, contexts };
};

type Context = ReturnType<typeof setup>;

describe("db [ rows context ]", () => {
  let context: Context;

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    context = setup();
  });
  afterEach(() => context.db.destroy());
  afterAll(() => stopServer());

  describe("when a request loader maps its rows", () => {
    it("gives rows the values their request was sent, so rows of two teams keep their team and their own key", async () => {
      const { api, db } = context;
      api.get("/teams/:teamId/posts", ({ params }) => ({
        data: [{ id: 1, title: `Team ${params.teamId}`, likes: 1 }],
      }));
      const first = db.post.where((post) => eq(post.teamId, 1));
      const second = db.post.where((post) => eq(post.teamId, 2));
      first.subscribe(() => {});
      second.subscribe(() => {});
      await vi.waitFor(() => expect(first.getSnapshot().status).toBe("ready"));
      await vi.waitFor(() => expect(second.getSnapshot().status).toBe("ready"));

      expect(first.getSnapshot().data).toStrictEqual([{ key: "1:1", id: 1, teamId: 1, title: "Team 1", likes: 1 }]);
      expect(second.getSnapshot().data).toStrictEqual([{ key: "2:1", id: 1, teamId: 2, title: "Team 2", likes: 1 }]);
      expect(db.post.local().getSnapshot().data).toHaveLength(2);
    });

    it("holds the eq values the load sent, and no other condition", async () => {
      const { api, db, contexts } = context;
      api.get("/teams/:teamId/posts", () => ({ data: [{ id: 1, title: "Liked", likes: 9 }] }));
      const query = db.post.where((post) => and(eq(post.teamId, 3), gt(post.likes, 5), eq(post.title, "Liked")));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().data).toHaveLength(1));

      expect(api.calls[0].url.searchParams.get("likes_gt")).toBe("5");
      // The loader does not send `title`, so the mapping does not get it
      expect(contexts).toStrictEqual([{ where: { teamId: 3 } }]);
    });

    it("gives every page the same values", async () => {
      const { api, db, contexts } = context;
      api.get("/teams/:teamId/pages", ({ url }) => {
        const cursor = url.searchParams.get("cursor");
        return { data: { items: [{ id: cursor ? 2 : 1, title: "Paged", likes: 1 }], next: cursor ? null : "next" } };
      });
      const query = db.paged.where((post) => eq(post.teamId, 4));
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().data).toHaveLength(1));
      await query.fetchNextPage();

      expect(query.getSnapshot().data?.map((post) => post.key)).toStrictEqual(["4:1", "4:2"]);
      expect(contexts).toStrictEqual([{ where: { teamId: 4 } }, { where: { teamId: 4 } }]);
    });

    it("holds no values for a load by key", async () => {
      const { api, db, contexts } = context;
      api.get("/posts/:key", () => ({ data: { key: "1:1", id: 1, teamId: 1, title: "One", likes: 1 } }));
      const query = db.post.findOne("1:1");
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().data?.title).toBe("One"));

      expect(contexts).toStrictEqual([{ where: {} }]);
    });
  });

  describe("when a snapshot sync maps its rows", () => {
    it("gives rows the values of the sync's where fields", () => {
      const { db, socket, contexts } = context;
      const query = db.member.where((member) => eq(member.roomId, "a"));
      query.subscribe(() => {});
      socket.send("rooms/a/members", [{ id: "m1", name: "Ada" }]);

      expect(query.getSnapshot().data).toStrictEqual([{ id: "m1", name: "Ada", roomId: "a" }]);
      expect(contexts).toStrictEqual([{ where: { roomId: "a" } }]);
    });

    it("holds no values when the sync has no where", () => {
      const { db, socket, contexts } = context;
      const query = db.room.orderBy((room) => room.roomId);
      query.subscribe(() => {});
      socket.send("players/snapshot", [{ id: "a", score: "1", revision: "1" }]);

      expect(query.getSnapshot().data).toStrictEqual([createRoom("a")]);
      expect(contexts).toStrictEqual([{ where: {} }]);
    });
  });
});
