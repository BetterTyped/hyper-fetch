import { and, createDb, eq, gt, inArray, rowType } from "@hyper-fetch/db";
import type { ExtractQueryData } from "@hyper-fetch/db";
import { expectTypeOf } from "vitest";
import { z } from "zod";

import type { PostgrestQueryParams } from "../../../src";
import { postgrestCollection } from "../../../src/db";
import type { Post } from "../../utils/backend";
import { PostSchema, createPostgrestClient } from "../../utils/backend";

const { client } = createPostgrestClient();

describe("postgrestCollection [ Types ]", () => {
  it("types rows, keys and writes from the schema", () => {
    const Post = postgrestCollection(PostSchema, { client, table: "posts", key: "id" });
    expectTypeOf(Post.__types!.row).toEqualTypeOf<Post>();
    expectTypeOf(Post.__types!.key).toEqualTypeOf<"id">();

    const db = createDb({ post: Post });
    expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
    expectTypeOf(db.post.update).parameter(0).toEqualTypeOf<number>();
    expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Post>>();
    expectTypeOf(db.post.delete).parameter(0).toEqualTypeOf<number>();
  });

  it("lets inserts leave out what the schema's input lets them leave out", () => {
    const Keyless = postgrestCollection(PostSchema.partial({ id: true, likes: true }), {
      client,
      table: "posts",
      key: "id",
    });
    const db = createDb({ post: Keyless });
    db.post.insert({ team_id: 1, title: "New", author_id: null });
    // @ts-expect-error `title` is required
    db.post.insert({ team_id: 1, author_id: null });
  });

  it("types rows from the row type and inserts from the insert type of rowType", () => {
    // As Drizzle's `$inferInsert` types them: the key and columns with defaults are optional
    type PostInsert = Omit<Post, "id" | "likes" | "author_id"> & {
      id?: number;
      likes?: number;
      author_id?: number | null;
    };
    const Post = postgrestCollection(rowType<Post, PostInsert>(), {
      client,
      table: "posts",
      key: "id",
      version: "likes",
    });
    expectTypeOf(Post.__types!.row).toEqualTypeOf<Post>();
    expectTypeOf(Post.__types!.input).toEqualTypeOf<PostInsert>();
    expectTypeOf(Post.__types!.key).toEqualTypeOf<"id">();

    const db = createDb({ post: Post });
    expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<PostInsert>();
    expectTypeOf(db.post.update).parameter(0).toEqualTypeOf<number>();
    expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Post>>();
    const query = db.post.where((post) => gt(post.likes, 3)).orderBy((post) => post.title);
    expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Post[]>();
    db.post.insert({ team_id: 1, title: "New" });
    // @ts-expect-error `title` is required on insert
    db.post.insert({ team_id: 1 });
  });

  it("keeps the row type as the insert type of rowType<Row>()", () => {
    const db = createDb({ post: postgrestCollection(rowType<Post>(), { client, table: "posts", key: "id" }) });
    expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
  });

  it("checks the options of a rowType collection against the row type", () => {
    // @ts-expect-error `missing` is not a row field
    postgrestCollection(rowType<Post>(), { client, table: "posts", key: "missing" });
    // @ts-expect-error the key cannot be its own version
    postgrestCollection(rowType<Post>(), { client, table: "posts", key: "id", version: "id" });
    postgrestCollection(rowType<Post>(), {
      client,
      table: "posts",
      key: "id",
      // @ts-expect-error `likes` holds numbers
      compare: { likes: (left: string, right: string) => left.localeCompare(right) },
    });
  });

  it("accepts only row fields for the key and the version", () => {
    // @ts-expect-error `missing` is not a row field
    postgrestCollection(PostSchema, { client, table: "posts", key: "missing" });
    // @ts-expect-error the key cannot be its own version
    postgrestCollection(PostSchema, { client, table: "posts", key: "id", version: "id" });
    // @ts-expect-error a key must be a string or number field
    postgrestCollection(PostSchema.extend({ tags: z.array(z.string()) }), { client, table: "posts", key: "tags" });
    postgrestCollection(PostSchema, { client, table: "posts", key: "id", version: "likes" });
  });

  it("serves any condition and order on any row field", () => {
    const db = createDb({ post: postgrestCollection(PostSchema, { client, table: "posts", key: "id" }) });
    const query = db.post
      .where((post) => and(eq(post.team_id, 1), gt(post.likes, 3), inArray(post.author_id, [1, null])))
      .orderBy((post) => post.title, "desc")
      .limit(10);
    expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Post[]>();
    // @ts-expect-error `missing` is not a row field
    db.post.where((post) => eq(post.missing, 1));
    // @ts-expect-error `likes` is a number
    db.post.where((post) => eq(post.likes, "many"));
  });

  it("types compare by field", () => {
    postgrestCollection(PostSchema, {
      client,
      table: "posts",
      key: "id",
      compare: { title: (left, right) => left.localeCompare(right) },
    });
    postgrestCollection(PostSchema, {
      client,
      table: "posts",
      key: "id",
      // @ts-expect-error `likes` holds numbers
      compare: { likes: (left: string, right: string) => left.localeCompare(right) },
    });
  });

  it("types query params as PostgREST pairs", () => {
    expectTypeOf<[["likes", "gte.3"]]>().toExtend<PostgrestQueryParams>();
    // @ts-expect-error a pair has a name and a value
    const pair: PostgrestQueryParams = [["likes"]];
    expectTypeOf(pair).toEqualTypeOf<PostgrestQueryParams>();
  });
});
