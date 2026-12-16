import { and, createDb, eq, gte, inArray, rowType } from "@hyper-fetch/db";
import type { DbErrorEvent } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";

import { supabaseCollection } from "../../../src/db";
import type { Database } from "../../utils/backend";
import {
  PostSchema,
  PostWithAuthorSchema,
  UserSchema,
  createRealtimeSocket,
  createRestClient,
  eventually,
  resetBackend,
  startBackend,
  stopBackend,
  writeFromOutside,
} from "../../utils/backend";

/** These specs run on fakes of PostgREST and Realtime, and on the local Supabase stack with `pnpm test:backend` */

const setup = ({ stable = ["team_id"] as const as readonly ("team_id" | "author_id")[] } = {}) => {
  const client = createRestClient();
  const { socket, opened, removed } = createRealtimeSocket();
  const db = createDb({ post: supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable }) });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { db, socket, opened, removed, errors };
};

const setupWithAuthor = (select: string) => {
  const client = createRestClient();
  const { socket } = createRealtimeSocket();
  const post = supabaseCollection(PostWithAuthorSchema, {
    client,
    socket,
    table: "posts",
    key: "id",
    stable: ["team_id"],
    select,
  });
  const db = createDb({ post });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { db, socket, errors };
};

type Posts = Database["public"]["Tables"]["posts"];

const setupWithRowType = () => {
  const client = createRestClient();
  const { socket, opened, removed } = createRealtimeSocket();
  const post = supabaseCollection(rowType<Posts["Row"], Posts["Insert"]>(), {
    client,
    socket,
    table: "posts",
    key: "id",
    stable: ["team_id"],
  });
  const db = createDb({ post });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { db, socket, opened, removed, errors };
};

const ids = (state: { data?: { id?: number }[] }) => state.data?.map((post) => post.id);

/** Subscribes to a query until the test ends and waits until its rows are loaded and its channels started */
const live = async <State extends { status: string; stale: boolean }>(query: {
  subscribe: (callback: () => void) => () => void;
  getSnapshot: () => State;
}) => {
  unsubscribes.push(query.subscribe(() => {}));
  await eventually(() => expect(query.getSnapshot()).toMatchObject({ status: "ready", stale: false }));
  return query.getSnapshot();
};

let unsubscribes: (() => void)[] = [];

describe("supabaseCollection", () => {
  let context: ReturnType<typeof setup> | ReturnType<typeof setupWithAuthor> | ReturnType<typeof setupWithRowType>;

  beforeAll(() => startBackend());
  beforeEach(async () => {
    await resetBackend();
    unsubscribes = [];
  });
  afterEach(() => {
    unsubscribes.forEach((unsubscribe) => unsubscribe());
    context.db.destroy();
    context.socket.destroy();
  });
  afterAll(() => stopBackend());

  it("loads through PostgREST and applies inserts, updates and deletes from Realtime", async () => {
    context = setup();
    const query = context.db.post.where((post) => eq(post.team_id, 1)).orderBy((post) => post.id, "asc");
    expect(ids(await live(query))).toStrictEqual([1, 2, 3]);

    await writeFromOutside("POST", "/posts", { id: 10, team_id: 1, title: "New" });
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([1, 2, 3, 10]));

    await writeFromOutside("PATCH", "/posts?id=eq.2", { title: "Renamed" });
    await eventually(() => expect(query.getSnapshot().data?.[1]).toMatchObject({ id: 2, title: "Renamed", likes: 3 }));

    await writeFromOutside("DELETE", "/posts?id=eq.1");
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([2, 3, 10]));
    expect(context.errors).toStrictEqual([]);
  });

  it("filters the channels of a list on its stable fields, and hears deletes on one channel per table", async () => {
    context = setup();
    await live(context.db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 5))));
    await live(context.db.post.where((post) => inArray(post.team_id, [1, 2])));
    await live(context.db.post.where((post) => gte(post.likes, 5)));

    const filters = context.opened.map(({ filter }) => filter);
    expect(filters).toHaveLength(7);
    expect(filters).toStrictEqual(
      expect.arrayContaining([
        { event: "INSERT", schema: "public", table: "posts", filter: "team_id=eq.1" },
        { event: "UPDATE", schema: "public", table: "posts", filter: "team_id=eq.1" },
        { event: "DELETE", schema: "public", table: "posts" },
        { event: "INSERT", schema: "public", table: "posts", filter: "team_id=in.(1,2)" },
        { event: "UPDATE", schema: "public", table: "posts", filter: "team_id=in.(1,2)" },
        // `likes` can change, so a list on it alone hears the whole table
        { event: "INSERT", schema: "public", table: "posts" },
        { event: "UPDATE", schema: "public", table: "posts" },
      ]),
    );
  });

  it("removes a row that leaves a list through a field that is not stable", async () => {
    context = setup();
    const query = context.db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 5)));
    expect(ids(await live(query))?.toSorted()).toStrictEqual([1, 3]);

    await writeFromOutside("PATCH", "/posts?id=eq.3", { likes: 1 });
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([1]));
  });

  it("loads a row that enters a list through a field that is not stable", async () => {
    context = setup();
    const query = context.db.post.where((post) => and(eq(post.team_id, 1), gte(post.likes, 5)));
    expect(ids(await live(query))?.toSorted()).toStrictEqual([1, 3]);

    // Post 2 was never loaded, so its update is incomplete and the row is read by key
    await writeFromOutside("PATCH", "/posts?id=eq.2", { likes: 9 });
    await eventually(() => expect(ids(query.getSnapshot())?.toSorted()).toStrictEqual([1, 2, 3]));
    expect(query.getSnapshot().data?.find((post) => post.id === 2)).toMatchObject({ title: "beta", likes: 9 });
  });

  it("hears deletes in a filtered list", async () => {
    context = setup();
    const query = context.db.post.where((post) => eq(post.team_id, 2));
    expect(ids(await live(query))?.toSorted()).toStrictEqual([4, 5]);

    await writeFromOutside("DELETE", "/posts?id=eq.4");
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([5]));
  });

  it("never hears that a row left a channel's filter, which is why channels filter on stable fields only", async () => {
    // `author_id` is declared stable although it changes, to pin what Realtime does with such a filter
    context = setup({ stable: ["author_id"] });
    const query = context.db.post.where((post) => eq(post.author_id, 1));
    expect(ids(await live(query))?.toSorted()).toStrictEqual([1, 4]);

    await writeFromOutside("PATCH", "/posts?id=eq.1", { author_id: 2 });
    // Realtime streams changes in commit order, so once the next one arrived the first one would have too
    await writeFromOutside("POST", "/posts", { id: 11, team_id: 1, title: "After", author_id: 1 });
    await eventually(() => expect(ids(query.getSnapshot())?.toSorted()).toStrictEqual([1, 11, 4]));
    expect(query.getSnapshot().data?.find((post) => post.id === 1)).toMatchObject({ author_id: 1 });
  });

  it("writes through PostgREST and keeps one row when Realtime echoes the write", async () => {
    context = setup();
    const query = context.db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    await live(query);

    const row = { id: 12, team_id: 2, title: "Mine", likes: 0, author_id: null };
    expect(await context.db.post.insert(row)).toMatchObject({ success: true });
    expect(await context.db.post.update(12, { likes: 4 })).toMatchObject({ success: true });
    await eventually(() => expect(query.getSnapshot().data?.at(-1)).toMatchObject({ id: 12, likes: 4 }));
    expect(ids(query.getSnapshot())).toStrictEqual([4, 5, 12]);

    expect(await context.db.post.delete(12)).toMatchObject({ success: true });
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([4, 5]));
    expect(context.errors).toStrictEqual([]);
  });

  it("loads inserted and updated rows by key when the collection has a select", async () => {
    context = setupWithAuthor("*,author:users(*)");
    const query = context.db.post.where((post) => eq(post.team_id, 1)).orderBy((post) => post.id, "asc");
    await live(query);

    await writeFromOutside("POST", "/posts", { id: 13, team_id: 1, title: "Embedded", author_id: 2 });
    await eventually(() =>
      expect(query.getSnapshot().data?.at(-1)).toMatchObject({ id: 13, author: { id: 2, name: "Linus" } }),
    );
    await writeFromOutside("PATCH", "/posts?id=eq.13", { author_id: 1 });
    await eventually(() =>
      expect(query.getSnapshot().data?.at(-1)).toMatchObject({ id: 13, author: { id: 1, name: "Ada" } }),
    );
    expect(context.errors).toStrictEqual([]);
  });

  it("declares rows with the types supabase gen types writes, and inserts without the columns the database fills in", async () => {
    context = setupWithRowType();
    const query = context.db.post.where((post) => eq(post.team_id, 2)).orderBy((post) => post.id, "asc");
    expect(ids(await live(query))).toStrictEqual([4, 5]);

    expect(await context.db.post.insert({ team_id: 2, title: "Zeta" })).toMatchObject({ success: true });
    await eventually(() =>
      expect(query.getSnapshot().data?.at(-1)).toStrictEqual({
        id: 6,
        team_id: 2,
        title: "Zeta",
        likes: 0,
        author_id: null,
      }),
    );

    await writeFromOutside("POST", "/posts", { id: 10, team_id: 2, title: "New" });
    await eventually(() => expect(ids(query.getSnapshot())).toStrictEqual([4, 5, 6, 10]));
    expect(context.errors).toStrictEqual([]);
  });

  it("closes the channels of a list nobody uses", async () => {
    const { db, opened, removed } = (context = setup());
    const unsubscribe = db.post.where((post) => eq(post.team_id, 1)).subscribe(() => {});
    await eventually(() => expect(opened).toHaveLength(3));
    unsubscribe();
    db.destroy();
    await eventually(() => expect(removed).toHaveLength(3));
  });

  it("refuses a socket without SupabaseSocketAdapter", () => {
    context = setup();
    const socket = new Socket({ url: "ws://localhost:1", adapterOptions: { autoConnect: false } });
    const client = createRestClient();
    expect(() => supabaseCollection(UserSchema, { client, socket, table: "users", key: "id" })).toThrow(
      'supabaseCollection("users") needs a socket with SupabaseSocketAdapter()',
    );
    socket.destroy();
  });
});
