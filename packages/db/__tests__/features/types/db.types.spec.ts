import { and, collection, createDb, eq, gt, inArray, op, or, rowType } from "@hyper-fetch/db";
import type {
  ExtractQueryData,
  ExtractQueryResult,
  InfiniteQueryCheck,
  QueryState,
  RowsContext,
  ServableQuery,
  SyncRowContext,
} from "@hyper-fetch/db";
import { expectTypeOf } from "vitest";

import type { Post, PostStreamEvent, PostSummary } from "../../utils/fixtures";
import {
  PostSchema,
  PostSummarySchema,
  createHttpClient,
  createListeners,
  createRequests,
  createSnapshotListeners,
  createSocket,
} from "../../utils/fixtures";
import type { Room, RoomListeners } from "../../utils/rooms";

const client = createHttpClient();
const requests = createRequests(client);
const socket = createSocket();
const listeners = createListeners(socket);
const snapshots = createSnapshotListeners(socket);

const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }), required: true as const } };

describe("db [ Types ]", () => {
  describe("collections", () => {
    it("takes the row type from the schema or a type argument", () => {
      const fromSchema = collection(PostSchema, { key: "id" });
      const fromType = collection(rowType<Post>(), { key: "id" });
      expectTypeOf(fromSchema.__types!.row).toEqualTypeOf<Post>();
      expectTypeOf(fromType.__types!.row).toEqualTypeOf<Post>();
      // @ts-expect-error a key must be a string or number field
      collection(PostSchema, { key: "missing" });
    });

    it("types inserts with the insert type of rowType, and rows and updates with its row type", () => {
      type NewPost = Omit<Post, "id" | "likes"> & { id?: number; likes?: number };
      const mutations = {
        insert: { request: requests.createPostRequest, map: (row: Post) => ({ payload: row }) },
        update: {
          request: requests.updatePostRequest,
          map: (key: number, changes: Partial<Post>) => ({ params: { postId: key }, payload: changes }),
        },
      };
      const Posts = collection(rowType<Post, NewPost>(), { key: "id", version: "updatedAt" });
      expectTypeOf(Posts.__types!.row).toEqualTypeOf<Post>();
      expectTypeOf(Posts.__types!.input).toEqualTypeOf<NewPost>();
      expectTypeOf(Posts.__types!.key).toEqualTypeOf<"id">();

      const db = createDb({ post: Posts.load(requests.getAllPosts, { rows: (page) => page.items }).mutate(mutations) });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<NewPost>();
      expectTypeOf(db.post.update).parameter(0).toEqualTypeOf<number>();
      expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Post>>();
      const query = db.post.where((post) => eq(post.teamId, 1));
      expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Post[]>();

      db.post.insert({ teamId: 1, title: "New", body: "", archived: false, createdAt: "", updatedAt: 1 });
      // @ts-expect-error the insert type still needs `title`
      db.post.insert({ teamId: 1, body: "", archived: false, createdAt: "", updatedAt: 1 });
      const summaries = collection(rowType<Post, PostSummary>(), { key: "id" }).load(requests.getTeamPosts, {
        where: byTeam,
      });
      // @ts-expect-error a loader's rows are checked against the row type, not the insert type
      createDb({ summaries });
    });

    it("keeps the row type as the insert type of rowType<Row>()", () => {
      const Posts = collection(rowType<Post>(), { key: "id" }).mutate({
        insert: { request: requests.createPostRequest, map: (row) => ({ payload: row }) },
      });
      expectTypeOf(Posts.__types!.input).toEqualTypeOf<Post>();
      const db = createDb({ post: Posts });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
    });

    it("accepts a loader that returns complete rows", () => {
      const summaries = collection(PostSummarySchema, { key: "id" }).load(requests.getTeamPosts, { where: byTeam });
      const posts = collection(PostSchema, { key: "id" }).load(requests.getPost, {
        byKey: (id) => ({ params: { postId: id } }),
      });
      createDb({ summaries, posts });
    });

    it("rejects a loader whose rows lack fields", () => {
      const posts = collection(PostSchema, { key: "id" }).load(requests.getTeamPosts, { where: byTeam });
      expectTypeOf(posts.rowMismatch.received).toEqualTypeOf<PostSummary>();
      // @ts-expect-error the list returns summaries without `body`
      createDb({ posts });
    });

    it("rejects a rows mapping with a missing or extra field", () => {
      const exact = collection(PostSummarySchema, { key: "id" }).load(requests.getAllPosts, {
        rows: (response) => response.items.map(({ body: _body, ...summary }) => summary),
      });
      const extra = collection(PostSummarySchema, { key: "id" }).load(requests.getAllPosts, {
        rows: (response) => response.items.map(({ body: _body, ...summary }) => ({ ...summary, extra: true })),
      });
      const missing = collection(PostSummarySchema, { key: "id" }).load(requests.getAllPosts, {
        rows: (response) => response.items.map(({ body: _body, title: _title, ...summary }) => summary),
      });
      createDb({ exact });
      // @ts-expect-error `extra` is not a row field
      extra.load(requests.getTeamPosts);
      // @ts-expect-error `title` is missing
      createDb({ missing });
    });

    it("types the declared filters by their field", () => {
      collection(PostSummarySchema, { key: "id" }).load(requests.getTeamPosts, {
        where: {
          // @ts-expect-error `teamId` is a number
          teamId: { eq: (teamId: string) => ({ params: { teamId } }) },
        },
      });
    });
  });

  describe("collection options", () => {
    it("takes a gcTime and comparisons typed by their field", () => {
      type Player = { id: string; score: string | null; joinedAt: Date };
      collection(rowType<Player>(), {
        key: "id",
        gcTime: Infinity,
        compare: {
          score: (left, right) => {
            // The comparison only gets present values
            expectTypeOf(left).toEqualTypeOf<string>();
            expectTypeOf(right).toEqualTypeOf<string>();
            return Number(left) - Number(right);
          },
          joinedAt: (left, right) => {
            expectTypeOf(left).toEqualTypeOf<Date>();
            return left.getTime() - right.getTime();
          },
        },
      });
      // @ts-expect-error `missing` is not a field of the row
      collection(rowType<Player>(), { key: "id", compare: { missing: () => 0 } });
      // @ts-expect-error a comparison returns a number
      collection(rowType<Player>(), { key: "id", compare: { score: (left: string, right: string) => left < right } });
      // @ts-expect-error gcTime is a number of milliseconds
      collection(rowType<Player>(), { key: "id", gcTime: "5m" });
    });

    it("gives a rows mapping the values the load sent, wherever the mapping is written", () => {
      type TeamPost = { id: number; teamId: number; title: string };
      const getPosts = client.createRequest<{ response: { id: number; title: string }[] }>()({
        endpoint: "/teams/:teamId/posts",
      });
      const before = collection(rowType<TeamPost>(), { key: "id" }).load(getPosts, {
        rows: (response, context) => {
          expectTypeOf(context).toEqualTypeOf<RowsContext<TeamPost>>();
          expectTypeOf(context.where.teamId).toEqualTypeOf<number | undefined>();
          return response.map((post) => ({ ...post, teamId: context.where.teamId! }));
        },
        where: byTeam,
      });
      const after = collection(rowType<TeamPost>(), { key: "id" }).load(getPosts, {
        where: byTeam,
        rows: (response, { where }) => response.map((post) => ({ ...post, teamId: where.teamId! })),
      });
      const db = createDb({ before, after });
      db.before.where((post) => eq(post.teamId, 1)).subscribe(() => {});
      db.after.where((post) => eq(post.teamId, 1)).subscribe(() => {});

      collection(rowType<TeamPost>(), { key: "id" }).load(getPosts, {
        // @ts-expect-error `where` holds fields of the row only
        rows: (response, { where }) => response.map((post) => ({ ...post, teamId: where.missing })),
        where: byTeam,
      });
    });
  });

  describe("queries", () => {
    const Summary = collection(PostSummarySchema, { key: "id" })
      .load(requests.getTeamPosts, {
        where: { ...byTeam, likes: { gt: (likes) => ({ queryParams: { likes_gt: likes } }) } },
      })
      .load(requests.getAllPosts, {
        rows: (response) => response.items.map(({ body: _body, ...summary }) => summary),
        cursor: (response) => response.next,
        page: (cursor) => ({ queryParams: { cursor } }),
        orderBy: { createdAt: (direction) => ({ queryParams: { sort: `createdAt:${direction}` } }) },
      });
    const Detail = collection(PostSchema, { key: "id" }).load(requests.getPost, {
      byKey: (id) => ({ params: { postId: id } }),
    });
    const db = createDb({ postSummary: Summary, post: Detail });

    it("types the result by the selection", () => {
      const query = db.postSummary
        .where((post) => eq(post.teamId, 1))
        .select((post) => ({ id: post.id, name: post.title }));
      expectTypeOf(query.getSnapshot()).toEqualTypeOf<QueryState<{ id: number; name: string }[]>>();
      expectTypeOf(db.post.findOne(1).getSnapshot().data).toEqualTypeOf<Post | undefined>();
    });

    it("rejects unknown fields and values of the wrong type", () => {
      // @ts-expect-error `body` is not a summary field
      db.postSummary.where((post) => eq(post.body, ""));
      // @ts-expect-error likes is a number
      db.postSummary.where((post) => gt(post.likes, "10"));
      // @ts-expect-error title is a string
      db.postSummary.where((post) => gt(post.title, 10));
      db.postSummary.where((post) => inArray(post.id, [1, 2]));
    });

    it("requires a query to set the required filters of some loader", () => {
      db.postSummary.where((post) => and(eq(post.teamId, 1), gt(post.likes, 3))).subscribe(() => {});
      // @ts-expect-error the team list needs `teamId`, and the full list is paginated and cannot send `likes`
      db.postSummary.where((post) => gt(post.likes, 3)).subscribe(() => {});
      db.postSummary
        .local()
        .where((post) => gt(post.likes, 3))
        .subscribe(() => {});
    });

    it("takes a required filter set with inArray, one load per value", () => {
      db.postSummary.where((post) => inArray(post.teamId, [1, 2])).subscribe(() => {});
      db.postSummary.where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 3))).subscribe(() => {});
      // @ts-expect-error an `or` does not set the required filter
      db.postSummary.where((post) => or(inArray(post.teamId, [1, 2]), gt(post.likes, 3))).subscribe(() => {});
    });

    it("requires a paginated loader to serve every condition", () => {
      db.postSummary.orderBy((post) => post.createdAt).subscribe(() => {});
      // @ts-expect-error `or` runs on the client, and the only loader without required filters is paginated
      db.postSummary.where((post) => or(eq(post.id, 1), eq(post.id, 2))).subscribe(() => {});
    });

    it("requires a key loader for findOne", () => {
      db.post.findOne(1).subscribe(() => {});
      // @ts-expect-error summaries have no key loader
      db.postSummary.findOne(1).subscribe(() => {});
      // @ts-expect-error a paginated loader cannot sort by `likes` on the client
      db.postSummary.orderBy((post) => post.likes).subscribe(() => {});
      db.postSummary
        .findOne(1)
        .local()
        .subscribe(() => {});
    });
  });

  describe("syncs", () => {
    it("requires complete rows for inserts and the key for updates", () => {
      const Detail = collection(PostSchema, { key: "id" })
        .sync(listeners.onPostCreated, { type: "insert" })
        .sync(listeners.onPostChanged, { type: "update" })
        .sync(listeners.onPostDeleted, { type: "delete" });
      const partialInsert = Detail.sync(listeners.onPostChanged, { type: "insert" });
      const Summary = collection(PostSummarySchema, { key: "id" }).sync(listeners.onPostCreated, {
        type: "insert",
        row: ({ body: _body, ...summary }) => summary,
      });
      createDb({ Detail, Summary });
      // @ts-expect-error a changed post is not a complete row
      createDb({ partialInsert });
    });

    it("gives a row mapping the stored row by the collection's key, typed as the row", () => {
      const Counted = collection(PostSchema, { key: "id" }).sync(listeners.onPostChanged, {
        type: "update",
        row: (message, context) => {
          expectTypeOf(context).toEqualTypeOf<SyncRowContext<Post, number>>();
          expectTypeOf(context.get(message.id)).toEqualTypeOf<Post | undefined>();
          // @ts-expect-error the key of a post is a number
          context.get("1");
          return { id: message.id, likes: (context.get(message.id)?.likes ?? 0) + 1 };
        },
      });
      createDb({ Counted });

      const Wrong = collection(PostSchema, { key: "id" }).sync(listeners.onPostChanged, {
        type: "update",
        row: (message, { get }) => ({ id: message.id, likes: get(message.id)?.title }),
      });
      // @ts-expect-error `likes` is a number, not the title
      createDb({ Wrong });
    });
  });

  describe("unservable queries", () => {
    const Posts = collection(PostSchema, { key: "id" })
      .load(requests.getTeamFullPosts, { rows: (response) => response.items, where: byTeam })
      .load(requests.searchPosts, {
        rows: (response) => response.results,
        where: {
          title: { search: (text: string) => ({ queryParams: { q: text } }) },
          createdAt: { eq: (createdAt) => ({ queryParams: { q: createdAt } }), required: true },
        },
      });
    const Feed = collection(PostSchema, { key: "id" }).load(requests.getAllPosts, {
      rows: (response) => response.items,
      cursor: (response) => response.next,
      page: (cursor) => ({ queryParams: { cursor } }),
    });
    const db = createDb({ post: Posts, feed: Feed });

    it("names what the query lacks in the property of the compile error", () => {
      const unfiltered = db.post.where((post) => gt(post.likes, 3));
      expectTypeOf<ServableQuery<typeof unfiltered>>().toEqualTypeOf<{ requiredFilters: never }>();

      // The loader of the set filter does not declare `search`, and the one that does needs `createdAt`
      const searched = db.post.where((post) => and(eq(post.teamId, 1), op("search", post.title, "tea")));
      expectTypeOf<ServableQuery<typeof searched>>().toEqualTypeOf<{ serverOperator: never }>();

      const paged = db.feed.where((post) => gt(post.likes, 3));
      expectTypeOf<ServableQuery<typeof paged>>().toEqualTypeOf<{ paginatedLoader: never }>();

      const one = db.post.findOne(1);
      expectTypeOf<ServableQuery<typeof one>>().toEqualTypeOf<{ keyLoader: never }>();
    });

    it("asks for nothing from a query some loader serves, or a local one", () => {
      const listed = db.post.where((post) => inArray(post.teamId, [1, 2]));
      expectTypeOf<ServableQuery<typeof listed>>().toEqualTypeOf<unknown>();
      const local = db.post.findOne(1).local();
      expectTypeOf<ServableQuery<typeof local>>().toEqualTypeOf<unknown>();
    });
  });

  describe("snapshot syncs", () => {
    const byTeamTopic = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };
    const changes = () => ({ upsert: [], delete: [] });

    it("serves lists and findOne from a snapshot of every row, with no loader", () => {
      const Posts = collection(PostSchema, { key: "id" }).sync(snapshots.onPosts, { type: "snapshot" });
      const db = createDb({ post: Posts });
      db.post.where((post) => and(gt(post.likes, 3), eq(post.teamId, 1))).subscribe(() => {});
      db.post
        .where((post) => or(eq(post.id, 1), eq(post.id, 2)))
        .orderBy((post) => post.likes)
        .subscribe(() => {});
      db.post.findOne(1).subscribe(() => {});
      expectTypeOf(db.post.findOne(1).getSnapshot().data).toEqualTypeOf<Post | undefined>();
      db.post.join("liked", db.post, (post) => post.likes).subscribe(() => {});
    });

    it("reads the rows of a message with `rows`, typed by the listener", () => {
      const Posts = collection(PostSchema, { key: "id" }).sync(snapshots.onWrappedPosts, {
        type: "snapshot",
        rows: (message) => {
          expectTypeOf(message).toEqualTypeOf<{ items: Post[]; total: number }>();
          return message.items;
        },
        listen: "always",
        resumes: true,
      });
      createDb({ post: Posts })
        .post.orderBy((post) => post.likes)
        .subscribe(() => {});
    });

    it("rejects a message that is not a list of rows, and rows of another type", () => {
      const notList = collection(PostSchema, { key: "id" }).sync(snapshots.onWrappedPosts, { type: "snapshot" });
      expectTypeOf(notList).toHaveProperty("rowMismatch");
      expectTypeOf(notList.rowMismatch.received).toBeNever();
      // @ts-expect-error the message is an object, so the rows need `rows`
      createDb({ post: notList });

      const summaries = collection(PostSummarySchema, { key: "id" }).sync(snapshots.onPosts, { type: "snapshot" });
      expectTypeOf(summaries.rowMismatch.received).toEqualTypeOf<Post>();
      // @ts-expect-error a post has a `body`, which a summary row does not
      createDb({ summary: summaries });

      const mapped = collection(PostSchema, { key: "id" }).sync(snapshots.onWrappedPosts, {
        type: "snapshot",
        rows: (message) => message.items.map(({ body: _body, ...summary }) => summary),
      });
      // @ts-expect-error the mapped rows lack `body`
      createDb({ post: mapped });
    });

    it("needs the filters of a scoped snapshot, which does not serve findOne", () => {
      const Posts = collection(PostSchema, { key: "id" }).sync(snapshots.onTeamPosts, {
        type: "snapshot",
        where: {
          teamId: {
            eq: (teamId) => {
              expectTypeOf(teamId).toEqualTypeOf<number>();
              return { params: { teamId } };
            },
          },
        },
      });
      const db = createDb({ post: Posts });
      db.post.where((post) => and(eq(post.teamId, 1), gt(post.likes, 3))).subscribe(() => {});
      // @ts-expect-error the snapshot is of one team, so the query must say which
      db.post.where((post) => gt(post.likes, 3)).subscribe(() => {});
      // @ts-expect-error no loader reads by key, and no snapshot holds every row
      db.post.findOne(1).subscribe(() => {});

      collection(PostSchema, { key: "id" }).sync(snapshots.onTeamPosts, {
        type: "snapshot",
        // @ts-expect-error `missing` is not a field of the row
        where: { missing: { eq: (teamId: number) => ({ params: { teamId } }) } },
      });
    });

    it("takes the filters of a scoped snapshot with inArray, one subscription per value", () => {
      const Posts = collection(PostSchema, { key: "id" }).sync(snapshots.onTeamPosts, {
        type: "snapshot",
        where: byTeamTopic,
      });
      const db = createDb({ post: Posts });
      db.post.where((post) => inArray(post.teamId, [1, 2])).subscribe(() => {});
      db.post
        .where((post) => and(inArray(post.teamId, [1, 2]), gt(post.likes, 3)))
        .orderBy((post) => post.likes)
        .subscribe(() => {});
    });

    it("serves findOne from a snapshot scoped by the collection's key alone", () => {
      const onRoom = socket.createListener<Room>()({ topic: "rooms/:roomId" }) satisfies RoomListeners["onRoom"];
      const onRoomStream = socket.createListener<{ type: "snapshot" | "change"; room: Room }>()({
        topic: "rooms/:roomId/stream",
      });
      const byRoom = { roomId: { eq: (roomId: string) => ({ params: { roomId } }) } };
      const Rooms = collection(rowType<Room>(), { key: "roomId" }).sync(onRoom, {
        type: "snapshot",
        rows: (message, { where }) => {
          expectTypeOf(where).toEqualTypeOf<Partial<Room>>();
          return [message];
        },
        where: byRoom,
      });
      const Streamed = collection(rowType<Room>(), { key: "roomId" }).syncChanges(onRoomStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? [data.room] : undefined),
        changes: ({ data }) => ({ upsert: [data.room], delete: [] }),
        where: byRoom,
      });
      // Without a snapshot, the stream keeps rows live and loads none
      const Live = collection(rowType<Room>(), { key: "roomId" }).syncChanges(onRoomStream, {
        changes: ({ data }) => ({ upsert: [data.room], delete: [] }),
        where: byRoom,
      });
      // A second filter makes each snapshot a list, which no key alone picks
      const Wide = collection(rowType<Room>(), { key: "roomId" }).sync(onRoom, {
        type: "snapshot",
        rows: (message) => [message],
        where: { ...byRoom, online: { eq: (online: number) => ({ payload: { online } }) } },
      });
      const db = createDb({ room: Rooms, streamed: Streamed, live: Live, wide: Wide });

      db.room.findOne("a").subscribe(() => {});
      expectTypeOf(db.room.findOne("a").getSnapshot().data).toEqualTypeOf<Room | undefined>();
      db.room.where((room) => inArray(room.roomId, ["a", "b"])).subscribe(() => {});
      db.streamed.findOne("a").subscribe(() => {});
      db.room.where((room) => eq(room.roomId, "a")).join("same", db.room, (room) => room.roomId);
      // @ts-expect-error a stream without snapshots loads no row
      db.live.findOne("a").subscribe(() => {});
      // @ts-expect-error the snapshot needs `online` too
      db.wide.findOne("a").subscribe(() => {});
    });

    it("rejects a sync that always listens and has filters", () => {
      const pinned = collection(PostSchema, { key: "id" }).sync(snapshots.onTeamPosts, {
        type: "snapshot",
        where: byTeamTopic,
        listen: "always",
      });
      expectTypeOf(pinned).toHaveProperty("optionsMismatch");
      // @ts-expect-error no query gives a sync that always listens its filter values
      createDb({ post: pinned });

      const stream = collection(PostSchema, { key: "id" }).syncChanges(snapshots.onTeamStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
        changes,
        where: byTeamTopic,
        listen: "always",
      });
      expectTypeOf(stream).toHaveProperty("optionsMismatch");

      const noRows = collection(PostSchema, { key: "id" }).syncChanges(snapshots.onPostStream, {
        changes,
        listen: "always",
      });
      expectTypeOf(noRows).toHaveProperty("optionsMismatch");
    });

    it("serves queries from a changes stream only when it carries snapshots", () => {
      const withSnapshot = collection(PostSchema, { key: "id" }).syncChanges(snapshots.onPostStream, {
        snapshot: ({ data }) => {
          expectTypeOf(data).toEqualTypeOf<PostStreamEvent>();
          return data.type === "snapshot" ? data.items : undefined;
        },
        changes: ({ data }) => ({
          upsert: data.type === "upsert" ? [data.item] : [],
          delete: data.type === "delete" ? [data.id] : [],
        }),
        listen: "always",
      });
      const scoped = collection(PostSchema, { key: "id" }).syncChanges(snapshots.onTeamStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
        changes,
        where: byTeamTopic,
      });
      const withoutSnapshot = collection(PostSchema, { key: "id" }).syncChanges(snapshots.onPostStream, { changes });
      const db = createDb({ stream: withSnapshot, scoped, plain: withoutSnapshot });
      db.stream.where((post) => gt(post.likes, 3)).subscribe(() => {});
      db.stream.findOne(1).subscribe(() => {});
      db.scoped.where((post) => eq(post.teamId, 1)).subscribe(() => {});
      // @ts-expect-error the stream is of one team
      db.scoped.where((post) => gt(post.likes, 3)).subscribe(() => {});
      // @ts-expect-error a changes sync without `snapshot` loads no rows, so the collection has no loader
      db.plain.where((post) => gt(post.likes, 3)).subscribe(() => {});

      const wrongRows = collection(PostSummarySchema, { key: "id" }).syncChanges(snapshots.onPostStream, {
        snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
        changes,
      });
      // @ts-expect-error the snapshot's rows are posts, not summaries
      createDb({ summary: wrongRows });
    });

    it("keeps the types of the other syncs, and pages a snapshot on the client", () => {
      const Posts = collection(PostSchema, { key: "id" })
        .sync(snapshots.onPosts, { type: "snapshot" })
        .sync(listeners.onAnyPostChanged, { type: "update" })
        .sync(listeners.onAnyPostDeleted, { type: "delete", key: (message) => message.postId });
      const db = createDb({ post: Posts });
      const feed = db.post.orderBy((post) => post.likes).infinite({ pageSize: 10 });
      expectTypeOf(feed.getSnapshot().pages).toEqualTypeOf<Post[][]>();
      const partialInsert = Posts.sync(listeners.onAnyPostChanged, { type: "insert" });
      // @ts-expect-error a changed post is not a complete row
      createDb({ post: partialInsert });
    });
  });

  describe("mutations", () => {
    it("types writes by the mutations a collection declares", () => {
      const Detail = collection(PostSchema, { key: "id" }).mutate({
        insert: { request: requests.createPostRequest, map: (row) => ({ payload: row }) },
        update: {
          request: requests.updatePostRequest,
          map: (key, changes) => ({ params: { postId: key }, payload: changes }),
        },
        delete: {
          request: requests.deletePostRequest,
          map: (key) => ({ params: { postId: key } }),
          onSuccess: "keep",
        },
      });
      const db = createDb({ post: Detail, summary: collection(PostSummarySchema, { key: "id" }) });
      db.post.update(1, { title: "New" });
      // @ts-expect-error `title` is a string
      db.post.update(1, { title: 1 });
      db.post.delete(1);
      // @ts-expect-error summaries declare no mutations
      db.summary.update(1, { title: "New" });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
    });

    it("requires onSuccess when the response is not the row", () => {
      const unhandled = collection(PostSchema, { key: "id" }).mutate({
        update: { request: requests.deletePostRequest, map: (key) => ({ params: { postId: key } }) },
      });
      const handled = collection(PostSchema, { key: "id" }).mutate({
        update: {
          request: requests.deletePostRequest,
          map: (key) => ({ params: { postId: key } }),
          onSuccess: "refetch",
        },
      });
      createDb({ handled });
      // @ts-expect-error a null response does not fit an update
      createDb({ unhandled });
    });
  });

  describe("links and normalizing", () => {
    it("checks nested rows against the target collection and links by collection name", () => {
      const Summary = collection(PostSummarySchema, { key: "id" });
      const Detail = collection(PostSchema, { key: "id" });
      const normalized = Detail.normalize(Summary, ({ body: _body, ...summary }) => [summary]);
      const mismatched = Detail.normalize(Summary, (post) => [post]);
      createDb({ summary: Summary, post: normalized }, { links: [["post", "summary"]] });
      // @ts-expect-error a post has a body, which summaries do not
      createDb({ summary: Summary, post: mismatched });
      // @ts-expect-error links name collections of the db
      createDb({ summary: Summary, post: Detail }, { links: [["post", "missing"]] });
    });
  });

  describe("joins", () => {
    it("adds the joined row, which may be missing, and checks the foreign key's type", () => {
      type Team = { id: number; name: string };
      type Tag = { slug: string };
      const db = createDb({
        post: collection(PostSchema, { key: "id" }).load(requests.getPost, {
          byKey: (id) => ({ params: { postId: id } }),
        }),
        team: collection(rowType<Team>(), { key: "id" }),
        tag: collection(rowType<Tag>(), { key: "slug" }),
      });
      const joined = db.post
        .findOne(1)
        .select((post) => ({ title: post.title, teamId: post.teamId }))
        .join("team", db.team, (post) => post.teamId);
      expectTypeOf(joined.getSnapshot().data).toEqualTypeOf<
        { title: string; teamId: number; team: Team | undefined } | undefined
      >();
      const list = db.post.join("team", db.team, (post) => post.teamId).join("owner", db.team, (post) => post.likes);
      expectTypeOf(list.getSnapshot().data).toEqualTypeOf<
        | { [Field in keyof Post | "team" | "owner"]: Field extends keyof Post ? Post[Field] : Team | undefined }[]
        | undefined
      >();
      // @ts-expect-error a number field cannot point at a string key
      db.post.join("tag", db.tag, (post) => post.teamId);
    });
  });

  describe("infinite queries", () => {
    it("needs an ordered list query and types its pages", () => {
      const db = createDb({
        post: collection(PostSchema, { key: "id" }).load(requests.getAllPosts, {
          rows: (response) => response.items,
          cursor: (response) => response.next,
          page: (cursor) => ({ queryParams: { cursor } }),
          orderBy: { createdAt: (direction) => ({ queryParams: { sort: direction } }) },
        }),
      });
      const feed = db.post
        .orderBy((post) => post.createdAt)
        .select((post) => ({ id: post.id }))
        .infinite({ pageSize: 20 });
      expectTypeOf(feed.getSnapshot().pages).toEqualTypeOf<{ id: number }[][]>();
      expectTypeOf(feed.getSnapshot().data).toEqualTypeOf<{ id: number }[] | undefined>();
      // @ts-expect-error pages need an order
      db.post.where((post) => eq(post.likes, 1)).infinite({ pageSize: 20 });
      // @ts-expect-error one row has no pages
      db.post
        .findOne(1)
        .orderBy((post) => post.createdAt)
        .infinite({ pageSize: 20 });
    });
  });

  describe("query extractors used by hooks", () => {
    it("reads the data, result and checks of any query", () => {
      const db = createDb({
        post: collection(PostSchema, { key: "id" }).load(requests.getAllPosts, {
          rows: (response) => response.items,
          cursor: (response) => response.next,
          page: (cursor) => ({ queryParams: { cursor } }),
          orderBy: { createdAt: (direction) => ({ queryParams: { sort: direction } }) },
        }),
      });
      const ordered = db.post.orderBy((post) => post.createdAt).select((post) => ({ id: post.id }));
      const one = db.post.findOne(1).local();
      expectTypeOf<ExtractQueryData<typeof ordered>>().toEqualTypeOf<{ id: number }[]>();
      expectTypeOf<ExtractQueryData<typeof one>>().toEqualTypeOf<Post>();
      expectTypeOf<ExtractQueryResult<typeof ordered>>().toEqualTypeOf<{ id: number }>();
      expectTypeOf<InfiniteQueryCheck<typeof ordered>>().toEqualTypeOf<unknown>();
      expectTypeOf<InfiniteQueryCheck<typeof one>>().not.toEqualTypeOf<unknown>();
      expectTypeOf<InfiniteQueryCheck<ReturnType<typeof db.post.local>>>().toEqualTypeOf<{ orderBy: never }>();
      expectTypeOf<ServableQuery<typeof ordered>>().toEqualTypeOf<unknown>();
      // The list loader is paginated, so a condition it cannot send does not compile
      expectTypeOf<
        ServableQuery<ReturnType<typeof db.post.where<ReturnType<typeof gt<"likes", number>>>>>
      >().toEqualTypeOf<{
        paginatedLoader: never;
      }>();
    });
  });

  describe("holes found by the audit", () => {
    it("does not let a read by key take list-only parts it would ignore", () => {
      const db = createDb({
        post: collection(PostSchema, { key: "id" }).load(requests.getPost, {
          byKey: (id) => ({ params: { postId: id } }),
        }),
      });
      // @ts-expect-error one row has no filter
      db.post.findOne(1).where((post) => eq(post.teamId, 1));
      // @ts-expect-error one row has no order
      db.post.findOne(1).orderBy((post) => post.createdAt);
      // @ts-expect-error one row has no limit
      db.post.findOne(1).limit(1);
      db.post
        .findOne(1)
        .select((post) => ({ id: post.id }))
        .local();
    });

    it("needs the key of an insert made in a transaction", () => {
      const db = createDb({
        post: collection(PostSchema, { key: "id" }).mutate({
          insert: { request: requests.createPostRequest, map: (row) => ({ payload: row }) },
        }),
      });
      const check = () =>
        db.transaction((tx) => {
          const { id: _id, ...row } = {} as Post;
          // @ts-expect-error the transaction cannot learn a key the server assigns
          tx.post.insert(row);
          tx.post.insert({} as Post);
        });
      expect(check).toBeFunction();
    });
  });

  it("rejects collection names the db uses itself", () => {
    // @ts-expect-error `clear` is a db method
    createDb({ clear: collection(rowType<PostSummary>(), { key: "id" }) });
  });
});
