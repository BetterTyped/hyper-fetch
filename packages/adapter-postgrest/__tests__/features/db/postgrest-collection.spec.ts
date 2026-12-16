import { Client } from "@hyper-fetch/core";
import { and, collection, createDb, eq, gt, gte, inArray, lt, rowType } from "@hyper-fetch/db";
import type { DbErrorEvent } from "@hyper-fetch/db";

import { postgrestCollection } from "../../../src/db";
import type { Post as PostRow } from "../../utils/backend";
import {
  PostSchema,
  PostWithAuthorSchema,
  UserSchema,
  createPostgrestClient,
  readFromServer,
  resetBackend,
  startBackend,
  stopBackend,
  writeFromOutside,
} from "../../utils/backend";

/** These specs run on the fake PostgREST, and on real PostgREST with `pnpm test:backend` */

const setup = () => {
  const { client, sent } = createPostgrestClient();
  const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id" });
  const db = createDb({ post: Post });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { db, sent, client, errors };
};

const ids = (state: { data?: { id?: number }[] }) => state.data?.map((post) => post.id);

/** Subscribes to a query until the test ends and waits until it is ready */
const load = async <State extends { status: string }>(query: {
  subscribe: (callback: () => void) => () => void;
  getSnapshot: () => State;
}) => {
  unsubscribes.push(query.subscribe(() => {}));
  await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
  return query.getSnapshot();
};

let unsubscribes: (() => void)[] = [];

describe("postgrestCollection", () => {
  let context: ReturnType<typeof setup>;

  beforeAll(() => startBackend());
  beforeEach(async () => {
    await resetBackend();
    unsubscribes = [];
    context = setup();
  });
  afterEach(() => {
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    context.db.destroy();
  });
  afterAll(() => stopBackend());

  it("sends conditions and orders as PostgREST filters", async () => {
    const { db, sent } = context;
    const query = db.post
      .where((post) => and(eq(post.team_id, 1), gte(post.likes, 3)))
      .orderBy((post) => post.likes, "desc");
    expect(query.explain()).toMatchObject({ kind: "list", loader: 0, local: [] });
    expect(ids(await load(query))).toStrictEqual([3, 1, 2]);
    expect(sent.at(-1)).toMatchObject({
      method: "GET",
      url: "/posts?team_id=eq.1&likes=gte.3&order=likes.desc.nullslast",
    });
  });

  it("sends two conditions on one column and two orders", async () => {
    const { db, sent } = context;
    const query = db.post
      .where((post) => and(gte(post.likes, 3), lt(post.likes, 8)))
      .orderBy((post) => post.team_id, "asc")
      .orderBy((post) => post.likes, "asc");
    expect(ids(await load(query))).toStrictEqual([2, 1, 3]);
    expect(sent.at(-1)?.url).toBe(
      `/posts?likes=gte.3&likes=lt.8&order=${encodeURIComponent("team_id.asc.nullsfirst,likes.asc.nullsfirst")}`,
    );
  });

  it("quotes strings in lists, so commas, quotes and parentheses stay inside them", async () => {
    const { db } = context;
    const titles = ['Delta, with "quotes"', "beta", "Epsilon (draft)"];
    const query = db.post.where((post) => inArray(post.title, titles)).orderBy((post) => post.id, "asc");
    expect(ids(await load(query))).toStrictEqual([2, 4, 5]);
  });

  it("matches null as the client does, in eq and in lists", async () => {
    const { db, sent } = context;
    const none = db.post.where((post) => eq(post.author_id, null)).orderBy((post) => post.id, "asc");
    expect(ids(await load(none))).toStrictEqual([3, 5]);
    expect(sent.at(-1)?.url).toContain("author_id=is.null");

    const some = db.post.where((post) => inArray(post.author_id, [null, 2])).orderBy((post) => post.id, "asc");
    expect(ids(await load(some))).toStrictEqual([2, 3, 5]);

    const nulls = db.post.where((post) => inArray(post.author_id, [null])).orderBy((post) => post.id, "asc");
    expect(ids(await load(nulls))).toStrictEqual([3, 5]);

    const empty = db.post.where((post) => inArray(post.id, []));
    expect(ids(await load(empty))).toStrictEqual([]);
  });

  it("orders nulls first ascending and last descending, as the client does", async () => {
    const { db } = context;
    const ascending = db.post.orderBy((post) => post.author_id, "asc").orderBy((post) => post.id, "asc");
    expect(ids(await load(ascending))).toStrictEqual([3, 5, 1, 4, 2]);
    const descending = db.post.orderBy((post) => post.author_id, "desc").orderBy((post) => post.id, "asc");
    expect(ids(await load(descending))).toStrictEqual([2, 1, 4, 3, 5]);
  });

  it("answers a query from loaded rows in the order the server would send", async () => {
    const { db } = context;
    const all = db.post.orderBy((post) => post.title, "asc");
    const server = ids(await load(all));
    expect(server).toStrictEqual([1, 4, 5, 3, 2]);
    const local = db.post.where((post) => gt(post.title, "B")).orderBy((post) => post.title, "asc");
    expect(ids(await load(local))).toStrictEqual([4, 5, 3, 2]);
  });

  it("loads pages with limit", async () => {
    const { db, sent } = context;
    const query = db.post.orderBy((post) => post.likes, "desc").limit(2);
    expect(ids(await load(query))).toStrictEqual([4, 3]);
    expect(sent.at(-1)?.url).toContain("limit=2");
  });

  it("reads rows by key in one request", async () => {
    const { db, sent } = context;
    const one = db.post.findOne(4);
    const two = db.post.findOne(5);
    const missing = db.post.findOne(404);
    unsubscribes.push(
      one.subscribe(() => {}),
      two.subscribe(() => {}),
      missing.subscribe(() => {}),
    );
    await vi.waitFor(() => expect(one.getSnapshot().data?.title).toBe('Delta, with "quotes"'));
    await vi.waitFor(() => expect(two.getSnapshot().data?.title).toBe("Epsilon (draft)"));
    await vi.waitFor(() => expect(missing.getSnapshot()).toMatchObject({ status: "ready", data: undefined }));
    expect(sent.filter((request) => request.url.startsWith("/posts?id=in."))).toHaveLength(1);
  });

  it("inserts a row without a key and takes the key the database generates", async () => {
    const { client, sent } = context;
    // The database fills in the key and the columns with defaults, so the schema lets inserts leave them out
    const Post = postgrestCollection(PostSchema.partial({ id: true, likes: true, author_id: true }), {
      client,
      table: "posts",
      key: "id",
    });
    const db = createDb({ post: Post });
    const team = db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    expect(ids(await load(team))).toStrictEqual([4, 5]);

    const result = await db.post.insert({ team_id: 2, title: "Zeta" });
    expect(result).toMatchObject({ success: true });
    expect(ids(team.getSnapshot())).toStrictEqual([4, 5, 6]);
    expect(team.getSnapshot().data?.[2]).toStrictEqual({ id: 6, team_id: 2, title: "Zeta", likes: 0, author_id: null });
    expect(sent.at(-1)).toMatchObject({ method: "POST", headers: { Prefer: "return=representation" } });
    expect(await readFromServer("/posts?id=eq.6")).toStrictEqual([
      { id: 6, team_id: 2, title: "Zeta", likes: 0, author_id: null },
    ]);
    db.destroy();
  });

  it("inserts a row with its key", async () => {
    const { db } = context;
    const row = { id: 10, team_id: 1, title: "Ten", likes: 10, author_id: 1 };
    expect(await db.post.insert(row)).toMatchObject({ success: true });
    expect(await readFromServer("/posts?id=eq.10")).toStrictEqual([row]);
  });

  it("updates and deletes by key", async () => {
    const { db, sent } = context;
    const query = db.post.where((post) => eq(post.team_id, 1)).orderBy((post) => post.id, "asc");
    await load(query);

    expect(await db.post.update(2, { title: "Beta", likes: 30 })).toMatchObject({ success: true });
    expect(sent.at(-1)).toMatchObject({
      method: "PATCH",
      url: "/posts?id=eq.2",
      headers: { Prefer: "return=representation" },
    });
    expect(query.getSnapshot().data?.[1]).toStrictEqual({ id: 2, team_id: 1, title: "Beta", likes: 30, author_id: 2 });
    expect(await readFromServer("/posts?id=eq.2")).toStrictEqual([
      { id: 2, team_id: 1, title: "Beta", likes: 30, author_id: 2 },
    ]);

    expect(await db.post.delete(1)).toMatchObject({ success: true });
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", url: "/posts?id=eq.1" });
    expect(ids(query.getSnapshot())).toStrictEqual([2, 3]);
    expect(await readFromServer("/posts?id=eq.1")).toStrictEqual([]);
  });

  it("rolls a write back when PostgREST rejects it", async () => {
    const { db } = context;
    const query = db.post.where((post) => eq(post.team_id, 1)).orderBy((post) => post.id, "asc");
    await load(query);
    // The key is taken, so the database refuses the row
    const result = await db.post.insert({ id: 1, team_id: 1, title: "Taken", likes: 0, author_id: null });
    expect(result).toMatchObject({ success: false });
    expect(query.getSnapshot().data?.[0].title).toBe("Alpha");
  });

  it("shows changes other clients made on the next load", async () => {
    const { db } = context;
    const query = db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    expect(ids(await load(query))).toStrictEqual([4, 5]);
    await writeFromOutside("PATCH", "/posts?id=eq.5", { title: "Epsilon" });
    await query.refetch();
    expect(query.getSnapshot().data?.[1].title).toBe("Epsilon");
  });

  it("reads embedded resources, sends them to their collection and leaves them out of writes", async () => {
    const { client, sent } = context;
    const User = collection(UserSchema, { key: "id" });
    const Post = postgrestCollection(PostWithAuthorSchema, {
      client,
      table: "posts",
      key: "id",
      select: "*,author:users(*)",
    }).normalize(User, (post) => (post.author ? [post.author] : []));
    const db = createDb({ post: Post, user: User });
    const query = db.post.where((post) => eq(post.team_id, 1)).orderBy((post) => post.id, "asc");
    const state = await load(query);
    expect(state.data?.map((post) => post.author?.name ?? null)).toStrictEqual(["Ada", "Linus", null]);
    expect(sent.at(-1)?.url).toBe(
      `/posts?select=${encodeURIComponent("*,author:users(*)")}&team_id=eq.1&order=id.asc.nullsfirst`,
    );
    const users = db.user.local().orderBy((user) => user.id, "asc");
    unsubscribes.push(users.subscribe(() => {}));
    expect(users.getSnapshot().data).toStrictEqual([
      { id: 1, name: "Ada" },
      { id: 2, name: "Linus" },
    ]);

    expect(await db.post.update(2, { title: "Beta" })).toMatchObject({ success: true });
    expect(query.getSnapshot().data?.[1]).toMatchObject({ title: "Beta", author: { id: 2, name: "Linus" } });
    db.destroy();
  });

  it("validates rows from the server when the collection has a select", async () => {
    const { client } = context;
    // `likes` comes back as a number, which this schema refuses
    const Post = postgrestCollection(PostSchema.extend({ likes: UserSchema.shape.name }), {
      client,
      table: "posts",
      key: "id",
      select: "*",
    });
    const db = createDb({ post: Post });
    const errors: DbErrorEvent[] = [];
    db.onError((event) => errors.push(event));
    const query = db.post.where((post) => eq(post.team_id, 2));
    unsubscribes.push(query.subscribe(() => {}));
    await vi.waitFor(() => expect(errors.some((event) => event.type === "validation")).toBe(true));
    db.destroy();
  });

  it("inserts through rowType with the insert type, and takes the row the database stored", async () => {
    const { client } = context;
    type PostInsert = Omit<PostRow, "id" | "likes" | "author_id"> & { id?: number; likes?: number };
    const Post = postgrestCollection(rowType<PostRow, PostInsert>(), { client, table: "posts", key: "id" });
    const db = createDb({ post: Post });
    const team = db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    expect(ids(await load(team))).toStrictEqual([4, 5]);

    expect(await db.post.insert({ team_id: 2, title: "Zeta" })).toMatchObject({ success: true });
    expect(team.getSnapshot().data?.[2]).toStrictEqual({ id: 6, team_id: 2, title: "Zeta", likes: 0, author_id: null });
    db.destroy();
  });

  it("does not validate rows from the server with rowType, even with a select", async () => {
    const { client } = context;
    // The row type says `likes` is a string, and the server sends numbers: a schema would refuse them
    const Post = postgrestCollection(rowType<Omit<PostRow, "likes"> & { likes: string }>(), {
      client,
      table: "posts",
      key: "id",
      select: "*",
    });
    const db = createDb({ post: Post });
    const errors: DbErrorEvent[] = [];
    db.onError((event) => errors.push(event));
    const query = db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    const state = await load(query);
    expect(state.data?.map((post) => post.likes)).toStrictEqual([8, 1]);
    expect(errors).toStrictEqual([]);
    db.destroy();
  });

  it("refuses a client without PostgrestAdapter", () => {
    const client = new Client({ url: "http://localhost" });
    expect(() => postgrestCollection(PostSchema, { client, table: "posts", key: "id" })).toThrow(
      'postgrestCollection("posts") needs a client with PostgrestAdapter()',
    );
  });
});
