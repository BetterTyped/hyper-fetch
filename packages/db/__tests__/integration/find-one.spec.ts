import { collection, createDb, eq, rowType } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import type { SnapshotListeners } from "../utils/fixtures";
import { PostSchema, createApi, createHttpClient, createPost, createRequests } from "../utils/fixtures";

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
  const db = createDb({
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
});
