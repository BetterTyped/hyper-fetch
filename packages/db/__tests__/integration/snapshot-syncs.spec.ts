import { SnapshotTimeoutError, collection, createDb, eq, gt, rowType } from "@hyper-fetch/db";
import type { DbOptions, DehydratedDb } from "@hyper-fetch/db";
import { createE2EServer, createWebsocketE2EServer, waitForConnection } from "@hyper-fetch/testing";
import { z } from "zod";

import type { Post } from "../utils/fixtures";
import {
  PostSchema,
  SOCKET_URL,
  createE2EApi,
  createHttpClient,
  createListeners,
  createMemoryStorage,
  createPost,
  createRequests,
  createSnapshotListeners,
  createSocket,
  flush,
} from "../utils/fixtures";

const TeamSchema = z.object({ id: z.number(), name: z.string() });
type Team = z.infer<typeof TeamSchema>;

const http = createE2EServer();
let routes = createE2EApi(http);
const ws = createWebsocketE2EServer();
let socketUrl = SOCKET_URL;

const send = (topic: string, data: unknown) => ws.sendToAll(topic, data);
/** What a framework does with the state: JSON over the wire */
// oxlint-disable-next-line unicorn/prefer-structured-clone -- the point is a JSON round trip, which structuredClone is not
const overTheWire = (state: DehydratedDb) => JSON.parse(JSON.stringify(state)) as DehydratedDb;
const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };
const byTeamRequest = { teamId: { eq: (teamId: number) => ({ params: { teamId } }), required: true as const } };

const setup = async (options: DbOptions = {}, { wait = true } = {}) => {
  const client = createHttpClient(http.getUrl());
  const requests = createRequests(client);
  const socket = createSocket(socketUrl);
  const listeners = {
    ...createListeners(socket),
    ...createSnapshotListeners(socket),
    onTeams: socket.createListener<Team[]>()({ topic: "teams/snapshot" }),
  };
  routes.reset();
  const base = collection(PostSchema, { key: "id" });
  const update = {
    request: requests.updatePostRequest,
    map: (key: number, changes: Partial<Post>) => ({ params: { postId: key }, payload: changes }),
  };
  const Posts = base
    .sync(listeners.onPosts, { type: "snapshot" })
    .sync(listeners.onAnyPostCreated, { type: "insert" })
    .sync(listeners.onAnyPostChanged, { type: "update" })
    .sync(listeners.onAnyPostDeleted, { type: "delete", key: (message) => message.postId });
  const collections = {
    post: Posts.mutate({
      insert: { request: requests.createPostRequest, map: (row) => ({ payload: row }), onSuccess: "sync" },
      update: { ...update, onSuccess: "sync" },
      delete: { request: requests.deletePostRequest, map: (key) => ({ params: { postId: key } }), onSuccess: "sync" },
    }),
    refetched: Posts.mutate({ update: { ...update, onSuccess: "refetch" } }),
    wrapped: base.sync(listeners.onWrappedPosts, { type: "snapshot", rows: (message) => message.items }),
    scoped: base
      .sync(listeners.onTeamPosts, { type: "snapshot", where: byTeam })
      .load(requests.getPost, { byKey: (id) => ({ params: { postId: id } }) }),
    stream: base.syncChanges(listeners.onPostStream, {
      snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
      changes: ({ data }) => ({
        upsert: data.type === "upsert" ? [data.item] : [],
        delete: data.type === "delete" ? [data.id] : [],
      }),
    }),
    teamStream: base.syncChanges(listeners.onTeamStream, {
      snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
      changes: ({ data }) => ({
        upsert: data.type === "upsert" ? [data.item] : [],
        delete: data.type === "delete" ? [data.id] : [],
      }),
      where: byTeam,
    }),
    // The request is declared first, so it serves the query and the snapshots only add their rows
    requestFirst: base
      .load(requests.getTeamFullPosts, { rows: (response) => response.items, where: byTeamRequest })
      .syncChanges(listeners.onPostStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
        changes: () => ({ upsert: [], delete: [] }),
      }),
    mixed: base
      .sync(listeners.onPosts, { type: "snapshot" })
      .load(requests.getTeamFullPosts, { rows: (response) => response.items, where: byTeamRequest }),
    tied: base
      .sync(listeners.onPosts, { type: "snapshot" })
      .load(requests.searchPosts, { rows: (response) => response.results }),
    // Rows are not validated, so an insert can leave the key to the server
    loose: collection(rowType<Post>(), { key: "id" })
      .sync(listeners.onPosts, { type: "snapshot" })
      .mutate({
        insert: { request: requests.createPostRequest, map: (row) => ({ payload: row }), onSuccess: "sync" },
      }),
    resumed: base.sync(listeners.onPosts, { type: "snapshot", resumes: true }),
    team: collection(TeamSchema, { key: "id" }).sync(listeners.onTeams, { type: "snapshot" }),
  };
  const db = createDb(collections, { gcTime: 1000, ...options });
  if (wait) {
    await waitForConnection(socket);
  }
  return { api: routes, db, socket, listeners, collections };
};

type Context = Awaited<ReturnType<typeof setup>>;

const ids = (state: { data: { id: number }[] | undefined }) => state.data?.map((post) => post.id);
const titles = (state: { data: { title: string }[] | undefined }) => state.data?.map((post) => post.title);

/** Subscribes to a query and waits until its listener is on, so the server's next message reaches it */
const mount = async <Query extends { subscribe: (listener: () => void) => () => void; explain: () => unknown }>(
  query: Query,
) => {
  const unsubscribe = query.subscribe(() => {});
  await flush();
  return { query, unsubscribe };
};

describe("db [ Snapshot syncs ]", () => {
  let context: Context;
  const contexts: Context[] = [];
  const start = async (...parameters: Parameters<typeof setup>) => {
    const created = await setup(...parameters);
    contexts.push(created);
    return created;
  };

  beforeAll(async () => {
    socketUrl = await ws.startServer();
    await http.startServer();
    routes = createE2EApi(http);
  });
  beforeEach(async () => {
    context = await start();
  });
  afterEach(async () => {
    await Promise.all(
      contexts.splice(0).map((item) => {
        item.db.destroy();
        return item.socket.disconnect();
      }),
    );
  });
  afterAll(async () => {
    await http.stopServer();
    await ws.stopServer();
  });

  describe("when a collection has no loader", () => {
    it("is loading until the first snapshot, then serves the query from its rows in the snapshot's order", async () => {
      const { db } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 1)));
      expect(query.getSnapshot()).toMatchObject({ status: "loading", isFetching: true, data: undefined });
      expect(query.explain()).toMatchObject({
        loader: 0,
        sent: [],
        local: [{ op: "gt", field: "likes", value: 1 }],
        syncs: [
          { type: "snapshot", topic: "posts/snapshot" },
          { type: "insert", topic: "posts/created" },
          { type: "update", topic: "posts/changed" },
          { type: "delete", topic: "posts/deleted" },
        ],
      });

      send("posts/snapshot", [createPost(3), createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false, error: null });
      expect(ids(query.getSnapshot())).toStrictEqual([3, 2]);
      expect(context.api.calls).toStrictEqual([]);
    });

    it("reads the rows of a message that wraps them", async () => {
      const { query } = await mount(context.db.wrapped.where((post) => gt(post.likes, 0)));
      send("posts/wrapped", { items: [createPost(1), createPost(2)], total: 2 });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
    });

    it("replaces the rows with each snapshot, and removes the rows it left out", async () => {
      const { db } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
      send("posts/snapshot", [createPost(3), createPost(2, { title: "Renamed" })]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([3, 2]));
      expect(titles(query.getSnapshot())).toStrictEqual(["Post 3", "Renamed"]);
      expect(db.post.findOne(1).local().getSnapshot().data).toBeUndefined();

      send("posts/snapshot", []);
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([]));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false });
    });

    it("applies the events that follow a snapshot, and sorts a new row by the query's order", async () => {
      const { db } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)).orderBy((post) => post.likes));
      send("posts/snapshot", [createPost(4), createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2, 4]));
      send("posts/created", createPost(3));
      send("posts/changed", { id: 2, title: "Renamed" });
      send("posts/deleted", { postId: 4 });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2, 3]));
      expect(titles(query.getSnapshot())).toStrictEqual(["Renamed", "Post 3"]);
      expect(query.getSnapshot().stale).toBeFalse();
    });

    it("pages the rows of a snapshot on the client", async () => {
      const { db } = context;
      const feed = db.post.orderBy((post) => post.likes).infinite({ pageSize: 2 });
      feed.subscribe(() => {});
      await flush();
      send("posts/snapshot", [createPost(3), createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(feed.getSnapshot().status).toBe("ready"));
      expect(feed.getSnapshot().pages.map((page) => page.map((post) => post.id))).toStrictEqual([[1, 2]]);
      expect(feed.getSnapshot().hasNextPage).toBeTrue();
      await feed.fetchNextPage();
      expect(feed.getSnapshot().pages.map((page) => page.map((post) => post.id))).toStrictEqual([[1, 2], [3]]);
      expect(feed.getSnapshot().hasNextPage).toBeFalse();
      expect(context.api.calls).toStrictEqual([]);
    });

    it("shares one subscription between the queries of a collection", async () => {
      const { db } = context;
      const first = await mount(db.post.where((post) => gt(post.likes, 1)));
      const second = await mount(
        db.post.where((post) => eq(post.archived, false)).orderBy((post) => post.likes, "desc"),
      );
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(ids(second.query.getSnapshot())).toStrictEqual([2, 1]));
      expect(ids(first.query.getSnapshot())).toStrictEqual([2]);
      expect(db.inspect().collections.find((item) => item.name === "post")).toMatchObject({
        rows: 2,
        subsets: [
          { kind: "list", loader: 0, rows: 2, fresh: true, live: true, loading: false, error: null, observers: 2 },
        ],
      });
    });
  });

  describe("when a snapshot is scoped by filters", () => {
    it("keeps a row that another subset holds out of the list, until a snapshot returns it", async () => {
      const { db, api: mock } = context;
      mock.get("/posts/:postId", ({ params }) => ({ data: createPost(Number(params.postId)) }));
      const detail = await mount(db.scoped.findOne(1));
      await vi.waitFor(() => expect(detail.query.getSnapshot().data?.id).toBe(1));
      const { query } = await mount(db.scoped.where((post) => eq(post.teamId, 1)));
      expect(query.explain()).toMatchObject({ loader: 0, sent: [{ op: "eq", field: "teamId", value: 1 }] });

      send("teams/2/posts/snapshot", [createPost(9, { teamId: 1 })]);
      send("teams/1/posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));

      // The detail query still holds post 1, so the row stays in the collection but leaves the list
      send("teams/1/posts/snapshot", [createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2]));
      expect(detail.query.getSnapshot().data?.id).toBe(1);

      send("teams/1/posts/snapshot", [createPost(2), createPost(1, { title: "Back" })]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2, 1]));
      expect(detail.query.getSnapshot().data?.title).toBe("Back");
    });

    it("releases the rows a scoped snapshot left out when nothing else holds them", async () => {
      const { db } = context;
      const { query } = await mount(db.scoped.where((post) => eq(post.teamId, 1)));
      send("teams/1/posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
      send("teams/1/posts/snapshot", [createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2]));
      expect(db.scoped.findOne(1).local().getSnapshot().data).toBeUndefined();
    });
  });

  describe("when one stream carries the snapshot and the changes", () => {
    it("loads from the snapshot event and applies the change events", async () => {
      const { db } = context;
      const { query } = await mount(db.stream.where((post) => gt(post.likes, 0)));
      expect(query.getSnapshot().status).toBe("loading");
      expect(query.explain()).toMatchObject({ loader: 0, syncs: [{ type: "changes", topic: "posts/stream" }] });

      // A change before the first snapshot is written, and the snapshot that follows is the truth
      send("posts/stream", { type: "upsert", item: createPost(9) });
      send("posts/stream", { type: "snapshot", items: [createPost(1), createPost(2)] });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
      send("posts/stream", { type: "upsert", item: createPost(3) });
      send("posts/stream", { type: "upsert", item: createPost(1, { title: "Renamed" }) });
      send("posts/stream", { type: "delete", id: 2 });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 3]));
      expect(titles(query.getSnapshot())).toStrictEqual(["Renamed", "Post 3"]);
    });

    it("scopes the stream by the query's filters", async () => {
      const { db } = context;
      const { query } = await mount(db.teamStream.where((post) => eq(post.teamId, 2)));
      send("teams/1/posts/stream", { type: "snapshot", items: [createPost(1)] });
      send("teams/2/posts/stream", { type: "snapshot", items: [createPost(2, { teamId: 2 })] });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2]));
      send("teams/2/posts/stream", { type: "upsert", item: createPost(3, { teamId: 2 }) });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2, 3]));
      expect(db.teamStream.findOne(1).local().getSnapshot().data).toBeUndefined();
    });
  });

  describe("when a collection also has a request loader", () => {
    it("loads from the request declared first, and adds the rows of a snapshot like inserts", async () => {
      const { db, api: mock } = context;
      mock.get("/teams/:teamId/full-posts", () => ({ data: { items: [createPost(1), createPost(2)] } }));
      const { query } = await mount(db.requestFirst.where((post) => eq(post.teamId, 1)));
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
      expect(query.explain().loader).toBe(0);

      // The request's subset decides what the list holds, so a row the snapshot left out stays
      send("posts/stream", { type: "snapshot", items: [createPost(2, { title: "Renamed" }), createPost(3)] });
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2, 3]));
      expect(titles(query.getSnapshot())).toStrictEqual(["Post 1", "Renamed", "Post 3"]);
      expect(mock.callsTo("/teams/1/full-posts")).toHaveLength(1);
    });

    it("serves each query from the loader that sends more of its conditions", async () => {
      const { db, api: mock } = context;
      mock.get("/teams/:teamId/full-posts", () => ({ data: { items: [createPost(1)] } }));
      const team = await mount(db.mixed.where((post) => eq(post.teamId, 1)));
      const all = await mount(db.mixed.where((post) => gt(post.likes, 0)));
      // The request sends the team, so it loads that query. The snapshot holds every row, so it loads the other.
      expect(team.query.explain()).toMatchObject({
        loader: 1,
        sent: [{ op: "eq", field: "teamId", value: 1 }],
        syncs: [],
      });
      expect(all.query.explain()).toMatchObject({ loader: 0, sent: [], syncs: [{ type: "snapshot" }] });
      await vi.waitFor(() => expect(ids(team.query.getSnapshot())).toStrictEqual([1]));
      expect(all.query.getSnapshot().status).toBe("loading");

      send("posts/snapshot", [createPost(1), createPost(2, { teamId: 2 })]);
      await vi.waitFor(() => expect(ids(all.query.getSnapshot())).toStrictEqual([1, 2]));
      expect(ids(team.query.getSnapshot())).toStrictEqual([1]);
      expect(mock.callsTo("/teams/1/full-posts")).toHaveLength(1);
    });

    it("loads from the snapshot when it is declared before a request that sends as much", async () => {
      const { db, api: mock } = context;
      const { query } = await mount(db.tied.where((post) => gt(post.likes, 0)));
      expect(query.explain()).toMatchObject({ loader: 0, syncs: [{ type: "snapshot", topic: "posts/snapshot" }] });
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1]));
      expect(mock.calls).toStrictEqual([]);
    });
  });

  describe("when the snapshot does not arrive or the socket drops", () => {
    it("sets an error that names the topic after the sync timeout, and a later snapshot clears it", async () => {
      const { db } = await start({ syncTimeout: 100 });
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)));
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("error"));
      const { error } = query.getSnapshot();
      expect(error).toBeInstanceOf(SnapshotTimeoutError);
      expect(error).toMatchObject({ topic: "posts/snapshot", timeout: 100 });
      await expect(query.refetch()).resolves.toBeUndefined();

      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(query.getSnapshot()).toMatchObject({ error: null, stale: false });
    });

    it("keeps the rows and shows them stale while disconnected, until a snapshot follows the reconnect", async () => {
      const { db, socket } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      await socket.disconnect();
      await vi.waitFor(() => expect(query.getSnapshot().stale).toBeTrue());
      expect(ids(query.getSnapshot())).toStrictEqual([1]);

      socket.connect();
      await waitForConnection(socket);
      // The events the socket missed are unknown, so only a new snapshot makes the rows fresh
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ stale: true, isFetching: true }));
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false }));
      expect(ids(query.getSnapshot())).toStrictEqual([1, 2]);
    });

    it("is fresh again right after a reconnect when the subscription resumes", async () => {
      const { db, socket } = context;
      const { query } = await mount(db.resumed.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      await socket.disconnect();
      await vi.waitFor(() => expect(query.getSnapshot().stale).toBeTrue());
      socket.connect();
      await waitForConnection(socket);
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false }));
    });

    it("resolves a refetch of a fresh query at once, with nothing to fetch", async () => {
      const { db } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      const states: boolean[] = [];
      query.subscribe(() => states.push(query.getSnapshot().isFetching));
      await query.refetch();
      expect(states).toStrictEqual([]);
      expect(context.api.calls).toStrictEqual([]);
    });
  });

  describe("when the server sends the snapshot once, as the socket connects", () => {
    it("holds the rows for a query that mounts later, when the sync always listens", async () => {
      const connection = ws.waitForClient();
      const socket = createSocket(socketUrl);
      const listeners = createSnapshotListeners(socket);
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, {
        type: "snapshot",
        listen: "always",
      });
      const db = createDb({ post: Posts }, { gcTime: 20 });
      contexts.push({ db, socket } as unknown as Context);
      const connected = await connection;
      connected.send(JSON.stringify({ topic: "posts/snapshot", data: [createPost(1), createPost(2)] }));
      await vi.waitFor(() => expect(db.post.local().getSnapshot().data).toHaveLength(2));

      const query = db.post.where((post) => gt(post.likes, 1));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false, isFetching: false });
      const unsubscribe = query.subscribe(() => {});
      expect(ids(query.getSnapshot())).toStrictEqual([2]);
      unsubscribe();
      // Nothing is collected after the last query left
      await new Promise((resolve) => {
        setTimeout(resolve, 60);
      });
      send("posts/snapshot", [createPost(3)]);
      await vi.waitFor(() => expect(ids(db.post.local().getSnapshot())).toStrictEqual([3]));
      expect(db.inspect().collections[0].subsets).toMatchObject([{ kind: "list", fresh: true, live: true }]);
    });
  });

  describe("when a query reads one row or joins", () => {
    it("serves findOne from the snapshot: loading, the row, and no row", async () => {
      const { db } = context;
      const found = await mount(db.post.findOne(2));
      const missing = await mount(db.post.findOne(7));
      expect(found.query.getSnapshot()).toMatchObject({ status: "loading", isFetching: true, data: undefined });
      expect(found.query.explain()).toMatchObject({ kind: "one", loader: 0, answeredLocally: false });

      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(found.query.getSnapshot().status).toBe("ready"));
      expect(found.query.getSnapshot()).toMatchObject({ data: { id: 2 }, stale: false, isFetching: false });
      expect(missing.query.getSnapshot()).toMatchObject({ status: "ready", data: undefined });

      send("posts/changed", { id: 2, title: "Renamed" });
      await vi.waitFor(() => expect(found.query.getSnapshot().data?.title).toBe("Renamed"));
      send("posts/snapshot", [createPost(7)]);
      await vi.waitFor(() => expect(missing.query.getSnapshot().data?.id).toBe(7));
      expect(found.query.getSnapshot()).toMatchObject({ status: "ready", data: undefined });
    });

    it("shows a row at once when the collection holds it, and keeps one subscription", async () => {
      const { db, socket } = context;
      const list = await mount(db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(list.query.getSnapshot().status).toBe("ready"));
      const detail = db.post.findOne(1);
      expect(detail.getSnapshot()).toMatchObject({ status: "ready", data: { id: 1 } });
      const unsubscribe = detail.subscribe(() => {});
      expect(detail.getSnapshot()).toMatchObject({ status: "ready", stale: false, isFetching: false });
      unsubscribe();
      list.unsubscribe();
      expect(socket.adapter.connected).toBeTrue();
    });

    it("feeds a key join from the joined collection's snapshot", async () => {
      const { db } = context;
      const { query } = await mount(
        db.post.where((post) => gt(post.likes, 0)).join("team", db.team, (post) => post.teamId),
      );
      send("posts/snapshot", [createPost(1), createPost(2, { teamId: 2 })]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2]));
      expect(query.getSnapshot().data?.map((post) => post.team)).toStrictEqual([undefined, undefined]);

      send("teams/snapshot", [{ id: 1, name: "Core" }]);
      await vi.waitFor(() => expect(query.getSnapshot().data?.[0].team).toStrictEqual({ id: 1, name: "Core" }));
      expect(query.getSnapshot().data?.[1].team).toBeUndefined();
      send("teams/snapshot", [{ id: 2, name: "Docs" }]);
      await vi.waitFor(() => expect(query.getSnapshot().data?.[1].team).toStrictEqual({ id: 2, name: "Docs" }));
      expect(query.getSnapshot().data?.[0].team).toBeUndefined();
    });

    it("feeds a join by a field, and a join onto the query's own collection", async () => {
      const { db } = context;
      const teams = await mount(db.team.join("posts", db.post, { by: (team) => team.id, on: "teamId" }));
      const related = await mount(
        db.post.where((post) => gt(post.likes, 0)).join("liked", db.post, (post) => post.likes),
      );
      send("teams/snapshot", [
        { id: 1, name: "Core" },
        { id: 2, name: "Docs" },
      ]);
      send("posts/snapshot", [createPost(1), createPost(2, { likes: 1 }), createPost(3, { teamId: 2, likes: 9 })]);
      await vi.waitFor(() =>
        expect(teams.query.getSnapshot().data?.map((team) => ids({ data: team.posts }))).toStrictEqual([[1, 2], [3]]),
      );
      await vi.waitFor(() => expect(related.query.getSnapshot().status).toBe("ready"));
      expect(related.query.getSnapshot().data?.map((post) => post.liked?.id)).toStrictEqual([1, 1, undefined]);
      related.unsubscribe();
      teams.unsubscribe();
    });
  });

  describe("when a row is written", () => {
    const load = async ({ db }: Context, name: "post" | "refetched" | "loose" = "post") => {
      const { query } = await mount(db[name].where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      return query;
    };

    it("keeps the written values after a refetch, because there is nothing to fetch", async () => {
      const { db, api: mock } = context;
      const query = await load(context, "refetched");
      mock.patch("/posts/:postId", () => ({ data: createPost(1, { title: "From the response" }) }));
      const result = await db.refetched.update(1, { title: "Written" });
      expect(result.success).toBeTrue();
      expect(titles(query.getSnapshot())).toStrictEqual(["Written", "Post 2"]);
      expect(mock.calls.map((call) => call.method)).toStrictEqual(["patch"]);
      expect(db.inspect().collections.find((item) => item.name === "refetched")?.layers).toStrictEqual([]);
    });

    it("waits for the socket to confirm a write, which a snapshot that left the row unchanged does not", async () => {
      const { db, api: mock } = context;
      const query = await load(context);
      mock.patch("/posts/:postId", () => ({ data: null }));
      let done = false;
      const write = db.post.update(1, { title: "Written" }).then((result) => {
        done = true;
        return result;
      });
      await vi.waitFor(() => expect(mock.callsTo("/posts/1", "patch")).toHaveLength(1));
      expect(titles(query.getSnapshot())).toStrictEqual(["Written", "Post 2"]);

      // The server built this snapshot before the write, so the optimistic value stays on top of it
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await flush();
      expect(done).toBeFalse();
      expect(titles(query.getSnapshot())).toStrictEqual(["Written", "Post 2"]);

      send("posts/snapshot", [createPost(1, { title: "Confirmed" }), createPost(2)]);
      const result = await write;
      expect(result.success).toBeTrue();
      expect(titles(query.getSnapshot())).toStrictEqual(["Confirmed", "Post 2"]);
    });

    it("confirms a delete with the snapshot that left the row out", async () => {
      const { db, api: mock } = context;
      const query = await load(context);
      mock.delete("/posts/:postId", () => ({ data: null }));
      const write = db.post.delete(2);
      await vi.waitFor(() => expect(mock.callsTo("/posts/2", "delete")).toHaveLength(1));
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
      send("posts/snapshot", [createPost(1)]);
      const result = await write;
      expect(result.success).toBeTrue();
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
      expect(db.inspect().collections.find((item) => item.name === "post")?.layers).toStrictEqual([]);
    });

    it("keeps an optimistic insert until the socket brings the row the server keyed", async () => {
      const { db, api: mock } = context;
      const query = await load(context, "loose");
      mock.post("/posts", () => ({ data: null }));
      const { id: _id, ...withoutKey } = createPost(3);
      let done = false;
      const write = db.loose.insert(withoutKey as Post).then((result) => {
        done = true;
        return result;
      });
      await vi.waitFor(() => expect(mock.callsTo("/posts", "post")).toHaveLength(1));
      await flush();
      expect(done).toBeFalse();
      expect(titles(query.getSnapshot())).toStrictEqual(["Post 1", "Post 2", "Post 3"]);

      send("posts/snapshot", [createPost(1), createPost(2), createPost(42, { title: "Post 3" })]);
      const result = await write;
      expect(result.success).toBeTrue();
      expect(ids(query.getSnapshot())).toStrictEqual([1, 2, 42]);
    });

    it("drops an optimistic insert after the sync timeout when the socket brings no row", async () => {
      const { db, api: mock, socket } = await start({ syncTimeout: 100 });
      const { query } = await mount(db.loose.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      await socket.disconnect();
      mock.post("/posts", () => ({ data: null }));
      const { id: _id, ...withoutKey } = createPost(3);
      const result = await db.loose.insert(withoutKey as Post);
      expect(result.success).toBeTrue();
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });
  });

  describe("when the rows are stored or rendered on a server", () => {
    it("restores a loaded snapshot as stale rows, which the next snapshot makes fresh", async () => {
      const storage = createMemoryStorage();
      const first = await start({ persistence: { storage }, tabs: false });
      await first.db.ready;
      const loaded = await mount(first.db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(loaded.query.getSnapshot().status).toBe("ready"));
      await vi.waitFor(() => expect(storage.items.has("hf-db:default:rows:post")).toBeTrue());
      await flush();
      first.db.destroy();
      await first.socket.disconnect();

      const second = await start({ persistence: { storage }, tabs: false });
      await second.db.ready;
      const query = second.db.post.where((post) => gt(post.likes, 0));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true });
      expect(ids(query.getSnapshot())).toStrictEqual([1, 2]);
      await mount(query);
      expect(query.getSnapshot()).toMatchObject({ stale: true, isFetching: true });
      send("posts/snapshot", [createPost(2)]);
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false }));
      expect(ids(query.getSnapshot())).toStrictEqual([2]);
    });

    it("shows dehydrated rows at once as stale, then replaces them with the client's snapshot", async () => {
      const { db: serverDb } = context;
      const rendered = await mount(serverDb.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1), createPost(2)]);
      await vi.waitFor(() => expect(rendered.query.getSnapshot().status).toBe("ready"));
      const state = overTheWire(serverDb.dehydrate());

      const { db } = await start({ state });
      const query = db.post.where((post) => gt(post.likes, 0));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true });
      expect(ids(query.getSnapshot())).toStrictEqual([1, 2]);
      await mount(query);
      send("posts/snapshot", [createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2]));
      expect(query.getSnapshot().stale).toBeFalse();
    });

    it("is loading again after clear, until the next snapshot", async () => {
      const { db } = context;
      const { query } = await mount(db.post.where((post) => gt(post.likes, 0)));
      send("posts/snapshot", [createPost(1)]);
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      await db.clear();
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined }));
      send("posts/snapshot", [createPost(2)]);
      await vi.waitFor(() => expect(ids(query.getSnapshot())).toStrictEqual([2]));
    });
  });
});
