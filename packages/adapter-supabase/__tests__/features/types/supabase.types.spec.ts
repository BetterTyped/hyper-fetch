import { and, createDb, eq, gt, rowType } from "@hyper-fetch/db";
import type { ExtractQueryData } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import type { ExtractListenerResponseType } from "@hyper-fetch/sockets";
import type { RealtimeClient, SupabaseClient } from "@supabase/supabase-js";
import { expectTypeOf } from "vitest";

import type {
  SupabaseChange,
  SupabaseChangesPayload,
  SupabaseRealtimeChannel,
  SupabaseRealtimeClient,
  SupabaseSocketAdapterType,
} from "../../../src";
import { SupabaseSocketAdapter } from "../../../src";
import { supabaseCollection } from "../../../src/db";
import type { Database, Post } from "../../utils/backend";
import { PostSchema, createRestClient } from "../../utils/backend";

declare const supabase: SupabaseClient;
declare const realtime: RealtimeClient;

const client = createRestClient();
const socket = new Socket({ url: "http://localhost", adapter: SupabaseSocketAdapter(supabase) });

describe("@hyper-fetch/supabase [ Types ]", () => {
  it("takes a supabase-js client or a RealtimeClient", () => {
    expectTypeOf(supabase).toExtend<SupabaseRealtimeClient>();
    expectTypeOf(realtime).toExtend<SupabaseRealtimeClient>();
    expectTypeOf(SupabaseSocketAdapter(realtime)).toEqualTypeOf<SupabaseSocketAdapterType>();
    // Any object with the methods the adapter calls fits, such as a fake Realtime
    const channel: SupabaseRealtimeChannel = { on: () => channel, subscribe: () => channel };
    SupabaseSocketAdapter({ channel: () => channel, removeChannel: () => Promise.resolve("ok") });
    // @ts-expect-error a client needs `channel` and `removeChannel`
    SupabaseSocketAdapter({ channel: () => null });
  });

  it("types a listener's changes and payload", () => {
    const onPost = socket.createListener<SupabaseChange<Post>, SupabaseChangesPayload>()({ topic: "posts" });
    expectTypeOf<ExtractListenerResponseType<typeof onPost>>().toEqualTypeOf<SupabaseChange<Post>>();
    onPost.setPayload({ event: "UPDATE", filter: "team_id=eq.1", schema: "public" });
    // @ts-expect-error Realtime has no TRUNCATE changes
    onPost.setPayload({ event: "TRUNCATE" });

    const change = {} as SupabaseChange<Post>;
    if (change.eventType === "INSERT") {
      expectTypeOf(change.new).toEqualTypeOf<Post>();
    } else if (change.eventType === "UPDATE") {
      expectTypeOf(change.new).toEqualTypeOf<Partial<Post>>();
    } else {
      expectTypeOf(change.old).toEqualTypeOf<Partial<Post>>();
    }
  });

  it("types rows, keys and writes from the schema", () => {
    const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
    expectTypeOf(Post.__types!.row).toEqualTypeOf<Post>();
    expectTypeOf(Post.__types!.key).toEqualTypeOf<"id">();

    const db = createDb({ post: Post });
    expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Post>();
    expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Post>>();
    const query = db.post.where((post) => and(eq(post.team_id, 1), gt(post.likes, 3))).orderBy((post) => post.title);
    expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Post[]>();
  });

  it("types rows and inserts from the Row and Insert types supabase gen types writes", () => {
    type Posts = Database["public"]["Tables"]["posts"];
    const Post = supabaseCollection(rowType<Posts["Row"], Posts["Insert"]>(), {
      client,
      socket,
      table: "posts",
      key: "id",
      stable: ["team_id"],
    });
    expectTypeOf(Post.__types!.row).toEqualTypeOf<Posts["Row"]>();
    expectTypeOf(Post.__types!.key).toEqualTypeOf<"id">();

    const db = createDb({ post: Post });
    expectTypeOf(db.post.insert).parameter(0).toEqualTypeOf<Posts["Insert"]>();
    expectTypeOf(db.post.update).parameter(1).toEqualTypeOf<Partial<Posts["Row"]>>();
    const query = db.post.where((post) => eq(post.team_id, 1));
    expectTypeOf<ExtractQueryData<typeof query>>().toEqualTypeOf<Posts["Row"][]>();
    db.post.insert({ team_id: 1, title: "New" });
    // @ts-expect-error `title` is required on insert
    db.post.insert({ team_id: 1 });
    // @ts-expect-error `missing` is not a row field
    supabaseCollection(rowType<Posts["Row"]>(), { client, socket, table: "posts", key: "id", stable: ["missing"] });
  });

  it("accepts only row fields as stable fields", () => {
    supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id", "author_id"] });
    // @ts-expect-error `missing` is not a row field
    supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["missing"] });
    // @ts-expect-error the preset needs a socket
    supabaseCollection(PostSchema, { client, table: "posts", key: "id" });
  });
});
