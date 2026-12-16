import type { ClientInstance } from "@hyper-fetch/core";
import { createDb, eq, rowType } from "@hyper-fetch/db";
import type { ExtractQueryData } from "@hyper-fetch/db";
import type { SocketInstance } from "@hyper-fetch/sockets";
import { expectTypeOf } from "vitest";
import { z } from "zod";

import { firestoreCollection } from "../../../src/db";

declare const client: ClientInstance;
declare const socket: SocketInstance;

const PostSchema = z.object({ id: z.string(), teamId: z.number(), title: z.string(), likes: z.number().default(0) });

type Post = { id: string; teamId: number; title: string; likes: number; tags: string[] };
type NewPost = Omit<Post, "likes" | "tags"> & { likes?: number; tags?: string[] };

/** Only type-checked: the collections are never created */
const declare = (check: () => void) => expectTypeOf(check).toBeFunction();

describe("firestoreCollection [ Types ]", () => {
  it("types rows from the schema's output and inserts from its input", () => {
    declare(() => {
      const db = createDb({ post: firestoreCollection(PostSchema, { client, socket, path: "posts", key: "id" }) });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<z.input<typeof PostSchema>>();
      const query = db.post.where((post) => eq(post.teamId, 1));
      expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<z.output<typeof PostSchema>[]>();
    });
  });

  it("types rows and updates from the row type of rowType, and inserts from its insert type", () => {
    declare(() => {
      const Post = firestoreCollection(rowType<Post, NewPost>(), { client, socket, path: "posts", key: "id" });
      type Types = NonNullable<typeof Post.__types>;
      expectTypeOf<Types["row"]>().toEqualTypeOf<Post>();
      expectTypeOf<Types["key"]>().toEqualTypeOf<"id">();

      const db = createDb({ post: Post });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<NewPost>();
      expectTypeOf(db.post.update).parameter(0).toEqualTypeOf<string>();
      expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Post>>();
      const query = db.post.where((post) => eq(post.teamId, 1));
      expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Post[]>();
      db.post.insert({ id: "1", teamId: 1, title: "New" });
      // @ts-expect-error `title` is required on insert
      db.post.insert({ id: "1", teamId: 1 });
    });
  });

  it("keeps the row type as the insert type of rowType<Row>()", () => {
    declare(() => {
      const db = createDb({ post: firestoreCollection(rowType<Post>(), { client, socket, path: "posts", key: "id" }) });
      expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
    });
  });

  it("needs a string key, as Firestore stores documents under string ids", () => {
    declare(() => {
      // @ts-expect-error `teamId` is a number
      firestoreCollection(rowType<Post>(), { client, socket, path: "posts", key: "teamId" });
      // @ts-expect-error the key cannot be the version
      firestoreCollection(rowType<Post>(), { client, socket, path: "posts", key: "id", version: "id" });
      firestoreCollection(rowType<Post>(), { client, socket, path: "posts", key: "id", version: "likes" });
    });
  });
});
