import { SnapshotEndedError, SnapshotTimeoutError, collection, createDb, eq, gt } from "@hyper-fetch/db";
import type { DbErrorEvent, DbOptions, StandardSchemaV1 } from "@hyper-fetch/db";

import { createFakeSocket } from "../../utils/fake-socket";
import type { Post, PostListeners, PostStreamEvent, SnapshotListeners } from "../../utils/fixtures";
import { PostSchema, createMemoryStorage, createPost, deferred, flush } from "../../utils/fixtures";

const SYNC_TIMEOUT = 5000;

const createListeners = (socket: ReturnType<typeof createFakeSocket>) => ({
  onPosts: socket.createListener<SnapshotListeners["onPosts"]>("posts/snapshot"),
  onWrappedPosts: socket.createListener<SnapshotListeners["onWrappedPosts"]>("posts/wrapped"),
  onTeamPosts: socket.createListener<SnapshotListeners["onTeamPosts"]>("teams/:teamId/posts/snapshot"),
  onPostStream: socket.createListener<SnapshotListeners["onPostStream"]>("posts/stream"),
  onAnyPostCreated: socket.createListener<PostListeners["onAnyPostCreated"]>("posts/created"),
  onAnyPostChanged: socket.createListener<PostListeners["onAnyPostChanged"]>("posts/changed"),
  onTeamChanges: socket.createListener<PostListeners["onTeamChanges"]>("teams/:teamId/changes"),
});

const ids = (state: { data: { id: number }[] | undefined }) => state.data?.map((post) => post.id);

/** A schema whose validation waits for a gate, so a spec decides when each snapshot finishes validating */
const createGatedSchema = () => {
  let gate = deferred();
  let calls = 0;
  const schema: StandardSchemaV1<Post, Post> = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value) => {
        calls += 1;
        return gate.promise.then(() => ({ value: value as Post }));
      },
    },
  };
  return {
    schema,
    getCalls: () => calls,
    /** Returns the gate of the validations started so far, and gives the next ones a new gate */
    take: () => {
      const taken = gate;
      gate = deferred();
      return taken;
    },
  };
};

describe("Snapshot syncs", () => {
  const cleanups: (() => void)[] = [];
  const track = <Db extends { destroy: () => void }>(db: Db) => {
    cleanups.push(db.destroy);
    return db;
  };
  const setup = (options: { connected?: boolean } = {}) => {
    const socket = createFakeSocket(options);
    return { socket, listeners: createListeners(socket) };
  };

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    vi.useRealTimers();
  });

  describe("when a collection is defined", () => {
    const { listeners } = setup();
    const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };
    const changes = () => ({ upsert: [], delete: [] });
    const snapshot = ({ data }: { data: PostStreamEvent }) => (data.type === "snapshot" ? data.items : undefined);

    it("rejects a sync that always listens and has filters, because no query gives it the values", () => {
      expect(() =>
        collection(PostSchema, { key: "id" }).sync(listeners.onTeamPosts, {
          type: "snapshot",
          where: byTeam,
          listen: "always",
        }),
      ).toThrow('The sync on "teams/:teamId/posts/snapshot" always listens, so it cannot have `where`');
      expect(() =>
        collection(PostSchema, { key: "id" }).syncChanges(listeners.onPostStream, {
          snapshot,
          changes,
          where: byTeam,
          listen: "always",
        }),
      ).toThrow("always listens, so it cannot have `where`");
    });

    it("rejects a changes sync that always listens without a snapshot, because it would load no rows", () => {
      expect(() =>
        collection(PostSchema, { key: "id" }).syncChanges(listeners.onPostStream, { changes, listen: "always" }),
      ).toThrow('The sync on "posts/stream" always listens, so it needs `snapshot` to load rows.');
    });

    it("rejects a snapshot on a sync that reads other conditions or one row", () => {
      const message = 'The sync on "posts/stream" has `snapshot` with `notation` or `byKey`';
      expect(() =>
        collection(PostSchema, { key: "id" }).syncChanges(listeners.onPostStream, {
          snapshot,
          changes,
          notation: () => ({}),
        }),
      ).toThrow(message);
      expect(() =>
        collection(PostSchema, { key: "id" }).syncChanges(listeners.onPostStream, {
          snapshot,
          changes,
          byKey: (id) => ({ params: { id } }),
        }),
      ).toThrow(message);
    });

    it("rejects filters together with a notation, because both pick the subscription", () => {
      expect(() =>
        collection(PostSchema, { key: "id" }).syncChanges(listeners.onPostStream, {
          changes,
          where: byTeam,
          notation: () => ({}),
        }),
      ).toThrow('The sync on "posts/stream" has `where` and `notation`. Both pick its subscription, so use one.');
    });

    it("treats empty filters as none", () => {
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, {
        type: "snapshot",
        where: {},
        listen: "always",
      });
      expect(Posts.config.loaders).toHaveLength(1);
      expect(Posts.config.loaders[0].where).toStrictEqual({});
    });
  });

  describe("when no snapshot arrives", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    it("fails with an error that names the topic once the listener was live for the sync timeout", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});

      vi.advanceTimersByTime(SYNC_TIMEOUT - 1);
      expect(query.getSnapshot()).toMatchObject({ status: "loading", isFetching: true, error: null });
      vi.advanceTimersByTime(1);
      const { error } = query.getSnapshot();
      expect(query.getSnapshot()).toMatchObject({ status: "error", isFetching: false, data: undefined });
      expect(error).toBeInstanceOf(SnapshotTimeoutError);
      expect(error).toMatchObject({ name: "SnapshotTimeoutError", topic: "posts/snapshot", timeout: SYNC_TIMEOUT });
      expect((error as Error).message).toBe(
        'No snapshot arrived on "posts/snapshot" within 5000ms. If the server sends the snapshot once when the ' +
          'socket connects, declare the sync with `listen: "always"`.',
      );

      // The listener stays on, so a snapshot that comes late still loads the query
      expect(socket.count("posts/snapshot")).toBe(1);
      socket.send("posts/snapshot", [createPost(1)]);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null, stale: false });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });

    it("uses the db's sync timeout and leaves out the hint for a sync that always listens", async () => {
      const { listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, {
        type: "snapshot",
        listen: "always",
      });
      const db = track(createDb({ post: Posts }, { syncTimeout: 200 }));
      const query = db.post.where((post) => gt(post.likes, 0));
      // The sync waits from `createDb` on, with no query
      await vi.advanceTimersByTimeAsync(200);
      query.subscribe(() => {});
      expect((query.getSnapshot().error as Error).message).toBe(
        'No snapshot arrived on "posts/snapshot" within 200ms.',
      );
      // Mounting the query waits again, and shows the last error until the wait ends
      expect(query.getSnapshot()).toMatchObject({ status: "error", isFetching: true });
    });

    it("counts the timeout only while the socket is connected", () => {
      const { socket, listeners } = setup({ connected: false });
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});

      vi.advanceTimersByTime(SYNC_TIMEOUT * 3);
      expect(query.getSnapshot()).toMatchObject({ status: "loading", error: null });

      socket.connect();
      vi.advanceTimersByTime(SYNC_TIMEOUT - 1);
      socket.disconnect();
      vi.advanceTimersByTime(SYNC_TIMEOUT * 3);
      expect(query.getSnapshot()).toMatchObject({ status: "loading", error: null });

      // The time starts again when the socket is back
      socket.connect();
      vi.advanceTimersByTime(SYNC_TIMEOUT - 1);
      expect(query.getSnapshot().status).toBe("loading");
      vi.advanceTimersByTime(1);
      expect(query.getSnapshot().status).toBe("error");
    });

    it("stops waiting when the query's subset is collected or the db is destroyed", async () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }, { gcTime: 100 }));
      const query = db.post.where((post) => gt(post.likes, 0));
      const unsubscribe = query.subscribe(() => {});
      const refetch = query.refetch();
      unsubscribe();
      vi.advanceTimersByTime(100);
      await expect(refetch).resolves.toBeUndefined();
      expect(socket.count("posts/snapshot")).toBe(0);
      expect(db.inspect().collections[0].subsets).toStrictEqual([]);

      query.subscribe(() => {});
      const pending = query.refetch();
      db.destroy();
      await expect(pending).resolves.toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("shows an empty result after the network timeout when the db persists and the socket is down", async () => {
      const { socket, listeners } = setup({ connected: false });
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const storage = createMemoryStorage();
      const db = track(createDb({ post: Posts }, { persistence: { storage, networkTimeout: 50 }, tabs: false }));
      await db.ready;
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      expect(query.getSnapshot().status).toBe("loading");
      vi.advanceTimersByTime(50);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", data: [], stale: true, isFetching: true });

      socket.connect();
      socket.send("posts/snapshot", [createPost(1)]);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false, isFetching: false });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });
  });

  describe("when the listener ends", () => {
    it("fails a waiting query with the server's error, and listens again on refetch", async () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      const failure = new Error("Forbidden");
      socket.end("posts/snapshot", failure);
      expect(query.getSnapshot()).toMatchObject({ status: "error", error: failure, isFetching: false });
      expect(socket.count("posts/snapshot")).toBe(0);

      await flush();
      const refetch = query.refetch();
      expect(socket.count("posts/snapshot")).toBe(1);
      expect(query.getSnapshot()).toMatchObject({ status: "error", error: failure, isFetching: true });
      socket.send("posts/snapshot", [createPost(1)]);
      await refetch;
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null, stale: false });
    });

    it("fails a waiting query with its own error when the server gave none", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.end("posts/snapshot");
      const { error } = query.getSnapshot();
      expect(error).toBeInstanceOf(SnapshotEndedError);
      expect(error).toMatchObject({ name: "SnapshotEndedError", topic: "posts/snapshot" });
      expect((error as Error).message).toBe('The listener on "posts/snapshot" ended before it sent a snapshot.');
    });

    it("keeps the rows of a loaded query, shows them stale and shows the error next to them", async () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      const closed = new Error("Closed");
      socket.end("posts/snapshot", closed);
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true, error: closed });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });

    it("keeps the rows of a loaded query, shows them stale and reports no error when the listener ends without one", async () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      socket.end("posts/snapshot");
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: true, error: null });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });
  });

  describe("when a snapshot cannot be read", () => {
    it("fails the load with the mapping's error, reports it, and applies the next snapshot", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onWrappedPosts, {
        type: "snapshot",
        rows: (message) => message.items.map((post) => post),
      });
      const db = track(createDb({ post: Posts }));
      const errors: DbErrorEvent[] = [];
      db.onError((event) => errors.push(event));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});

      socket.send("posts/wrapped", { total: 0 });
      expect(query.getSnapshot()).toMatchObject({ status: "error", isFetching: false });
      expect(query.getSnapshot().error).toBeInstanceOf(TypeError);
      expect(errors).toStrictEqual([{ type: "sync", error: query.getSnapshot().error, collection: "post" }]);

      socket.send("posts/wrapped", { items: [createPost(1)], total: 1 });
      expect(query.getSnapshot()).toMatchObject({ status: "ready", error: null });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });

    it("says to read the rows with `rows` when a message is not a list", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", { items: [createPost(1)] });
      expect((query.getSnapshot().error as Error).message).toBe(
        'The snapshot on "posts/snapshot" is not a list of rows. Read them with `rows`.',
      );
    });

    it("keeps the rows a query has and exposes the error of a later snapshot", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      socket.send("posts/snapshot", "broken");
      expect(query.getSnapshot()).toMatchObject({ status: "ready" });
      expect(query.getSnapshot().error).toBeInstanceOf(TypeError);
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });

    it("fails the load when validating the rows rejects", async () => {
      const { socket, listeners } = setup();
      const failure = new Error("Validator down");
      const schema: StandardSchemaV1<Post, Post> = {
        "~standard": { version: 1, vendor: "test", validate: () => Promise.reject(failure) },
      };
      const Posts = collection(schema, { key: "id", validate: "all" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }));
      const errors: DbErrorEvent[] = [];
      db.onError((event) => errors.push(event));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      await flush();
      expect(query.getSnapshot()).toMatchObject({ status: "error", error: failure, isFetching: false });
      expect(errors).toStrictEqual([{ type: "sync", error: failure, collection: "post" }]);
    });
  });

  describe("while a snapshot is validated", () => {
    const setupChecked = (options: DbOptions = {}) => {
      const { socket, listeners } = setup();
      const gated = createGatedSchema();
      const Posts = collection(gated.schema, { key: "id", validate: "all" })
        .sync(listeners.onPosts, { type: "snapshot" })
        .sync(listeners.onAnyPostChanged, { type: "update" })
        .sync(listeners.onAnyPostCreated, { type: "insert" });
      const db = track(createDb({ post: Posts }, options));
      const query = db.post.where((post) => gt(post.likes, 0));
      const states: (number[] | undefined)[] = [];
      const unsubscribe = query.subscribe(() => states.push(ids(query.getSnapshot())));
      return { socket, gated, db, query, states, unsubscribe };
    };

    it("applies an event that arrived meanwhile after the snapshot, so it is not lost", async () => {
      const { socket, gated, query } = setupChecked();
      socket.send("posts/snapshot", [createPost(1), createPost(2)]);
      socket.send("posts/changed", { id: 1, title: "Renamed" });
      expect(query.getSnapshot().status).toBe("loading");
      gated.take().resolve();
      await flush();
      // The event waited for the snapshot, and its own row is validated now
      expect(query.getSnapshot().data?.map((post) => post.title)).toStrictEqual(["Post 1", "Post 2"]);
      gated.take().resolve();
      await flush();
      expect(query.getSnapshot().data?.map((post) => post.title)).toStrictEqual(["Renamed", "Post 2"]);
    });

    it.each(["older first", "newer first"])("writes only the newest of two snapshots, %s", async (order) => {
      const { socket, gated, query, states } = setupChecked();
      socket.send("posts/snapshot", [createPost(1, { teamId: 2 })]);
      const older = gated.take();
      socket.send("posts/snapshot", [createPost(2), createPost(3)]);
      const newer = gated.take();
      const [first, second] = order === "older first" ? [older, newer] : [newer, older];
      first.resolve();
      await flush();
      // An event after the newer snapshot waits until both are done
      socket.send("posts/changed", { id: 2, title: "Renamed" });
      second.resolve();
      await flush();
      gated.take().resolve();
      await flush();
      expect(ids(query.getSnapshot())).toStrictEqual([2, 3]);
      expect(query.getSnapshot().data?.[0].title).toBe("Renamed");
      // The older snapshot never showed
      expect(states.filter(Boolean)).not.toContainEqual([1]);
    });

    it("keeps a row that was written after the snapshot arrived, although the snapshot left it out", async () => {
      const { socket, listeners } = setup();
      const gated = createGatedSchema();
      const Posts = collection(gated.schema, { key: "id", validate: "all" })
        .sync(listeners.onPosts, { type: "snapshot" })
        .sync(listeners.onTeamPosts, {
          type: "snapshot",
          where: { teamId: { eq: (teamId) => ({ params: { teamId } }) } },
        });
      const db = track(createDb({ post: Posts }));
      const all = db.post.where((post) => gt(post.likes, 0));
      const team = db.post.where((post) => eq(post.teamId, 1));
      all.subscribe(() => {});
      team.subscribe(() => {});

      socket.send("posts/snapshot", [createPost(1, { teamId: 2 })]);
      const older = gated.take();
      // The team's snapshot arrives later and is written first, so post 2 is newer than the snapshot of all posts
      socket.send("teams/1/posts/snapshot", [createPost(2)]);
      gated.take().resolve();
      await flush();
      expect(ids(team.getSnapshot())).toStrictEqual([2]);
      older.resolve();
      await flush();
      expect(ids(all.getSnapshot())).toStrictEqual([1, 2]);
      expect(ids(team.getSnapshot())).toStrictEqual([2]);
    });

    it("drops the snapshot after `clear`, because it belongs to the previous user", async () => {
      const { socket, gated, db, query } = setupChecked();
      socket.send("posts/snapshot", [createPost(1)]);
      await db.clear();
      gated.take().resolve();
      await flush();
      expect(query.getSnapshot()).toMatchObject({ status: "loading", data: undefined });
      expect(db.post.local().getSnapshot().data).toStrictEqual([]);

      socket.send("posts/snapshot", [createPost(2)]);
      gated.take().resolve();
      await flush();
      expect(ids(query.getSnapshot())).toStrictEqual([2]);
    });

    it("drops the snapshot when the subset was collected or the db destroyed meanwhile", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const collected = setupChecked({ gcTime: 100 });
      collected.socket.send("posts/snapshot", [createPost(1)]);
      collected.unsubscribe();
      vi.advanceTimersByTime(100);
      collected.gated.take().resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(collected.db.post.local().getSnapshot().data).toStrictEqual([]);

      const destroyed = setupChecked();
      destroyed.socket.send("posts/snapshot", [createPost(1)]);
      destroyed.db.destroy();
      destroyed.gated.take().resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(destroyed.db.post.local().getSnapshot().data).toStrictEqual([]);
    });

    it("writes a snapshot that arrives while persisted rows are restored once they are", async () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const storage = createMemoryStorage();
      const db = track(createDb({ post: Posts }, { persistence: { storage }, tabs: false }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      expect(query.getSnapshot().status).toBe("loading");
      await db.ready;
      await flush();
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false });
      expect(ids(query.getSnapshot())).toStrictEqual([1]);
    });
  });

  describe("when one stream carries the snapshot and the changes", () => {
    const createStream = (listeners: ReturnType<typeof createListeners>, schema: StandardSchemaV1<Post, Post>) =>
      collection(schema, { key: "id", validate: "all" }).syncChanges(listeners.onPostStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
        changes: ({ data }) => ({
          upsert: data.type === "upsert" ? [data.item] : [],
          delete: data.type === "delete" ? [data.id] : [],
        }),
      });

    it("drops the events buffered before a snapshot, so a row it left out does not come back", async () => {
      const { socket, listeners } = setup();
      const gated = createGatedSchema();
      const db = track(createDb({ post: createStream(listeners, gated.schema) }));
      const query = db.post.where((post) => gt(post.likes, 0));
      query.subscribe(() => {});

      socket.send("posts/stream", { type: "snapshot", items: [createPost(1)] });
      const first = gated.take();
      // Buffered while the first snapshot is validated, then replaced by the second snapshot, which has no post 2
      socket.send("posts/stream", { type: "upsert", item: createPost(2) });
      socket.send("posts/stream", { type: "snapshot", items: [createPost(3)] });
      first.resolve();
      gated.take().resolve();
      await flush();
      expect(ids(query.getSnapshot())).toStrictEqual([3]);
      expect(db.post.findOne(2).local().getSnapshot().data).toBeUndefined();
    });
  });

  describe("when a sync always listens", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });

    it("listens from createDb on, loads with no query and is never collected", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onWrappedPosts, {
        type: "snapshot",
        rows: (message) => message.items,
        listen: "always",
      });
      const db = track(createDb({ post: Posts }, { gcTime: 100 }));
      expect(socket.count("posts/wrapped")).toBe(1);
      expect(db.inspect().collections[0].subsets).toMatchObject([
        { kind: "list", loader: 0, loading: true, observers: 1, rows: 0 },
      ]);

      socket.send("posts/wrapped", { items: [createPost(1), createPost(2)], total: 2 });
      expect(ids(db.post.local().getSnapshot())).toStrictEqual([1, 2]);

      // The first render of a query shows the rows, with nothing to wait for
      const query = db.post.where((post) => gt(post.likes, 1));
      expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false, isFetching: false });
      expect(ids(query.getSnapshot())).toStrictEqual([2]);
      const unsubscribe = query.subscribe(() => {});
      unsubscribe();
      vi.advanceTimersByTime(1000);
      expect(socket.count("posts/wrapped")).toBe(1);
      socket.send("posts/wrapped", { items: [createPost(3)], total: 1 });
      expect(ids(db.post.local().getSnapshot())).toStrictEqual([3]);

      db.destroy();
      expect(socket.count("posts/wrapped")).toBe(0);
    });

    it("collects a sync that listens while mounted, with its rows, after the last query left", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onPosts, { type: "snapshot" });
      const db = track(createDb({ post: Posts }, { gcTime: 100 }));
      expect(socket.count("posts/snapshot")).toBe(0);
      const query = db.post.where((post) => gt(post.likes, 0));
      const unsubscribe = query.subscribe(() => {});
      socket.send("posts/snapshot", [createPost(1)]);
      unsubscribe();
      vi.advanceTimersByTime(99);
      expect(socket.count("posts/snapshot")).toBe(1);
      vi.advanceTimersByTime(1);
      expect(socket.count("posts/snapshot")).toBe(0);
      expect(db.post.local().getSnapshot().data).toStrictEqual([]);
    });
  });

  describe("when rows are scoped by filters", () => {
    it("listens once per set of values and keeps each snapshot to its own rows", () => {
      const { socket, listeners } = setup();
      const Posts = collection(PostSchema, { key: "id" }).sync(listeners.onTeamPosts, {
        type: "snapshot",
        where: { teamId: { eq: (teamId) => ({ params: { teamId } }) } },
      });
      const db = track(createDb({ post: Posts }));
      const first = db.post.where((post) => eq(post.teamId, 1));
      const second = db.post.where((post) => eq(post.teamId, 2));
      first.subscribe(() => {});
      second.subscribe(() => {});
      // A second query of the same team shares the subscription
      db.post
        .where((post) => eq(post.teamId, 1))
        .orderBy((post) => post.likes)
        .subscribe(() => {});
      expect(socket.count("teams/1/posts/snapshot")).toBe(1);
      expect(socket.count("teams/2/posts/snapshot")).toBe(1);

      socket.send("teams/1/posts/snapshot", [createPost(1), createPost(2)]);
      expect(ids(first.getSnapshot())).toStrictEqual([1, 2]);
      expect(second.getSnapshot().status).toBe("loading");
      socket.send("teams/2/posts/snapshot", [createPost(3, { teamId: 2 })]);
      socket.send("teams/1/posts/snapshot", [createPost(2)]);
      expect(ids(first.getSnapshot())).toStrictEqual([2]);
      expect(ids(second.getSnapshot())).toStrictEqual([3]);
      expect(first.explain()).toMatchObject({
        loader: 0,
        sent: [{ op: "eq", field: "teamId", value: 1 }],
        syncs: [{ type: "snapshot", topic: "teams/1/posts/snapshot" }],
      });
    });
  });
});
