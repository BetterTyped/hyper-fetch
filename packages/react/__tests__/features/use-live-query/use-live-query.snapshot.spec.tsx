import { collection, createDb, gt, rowType } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { createWebsocketMockingServer } from "@hyper-fetch/testing";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useLiveQuery } from "hooks/use-live-query";
import { StrictMode } from "react";
import { expectTypeOf } from "vitest";

type Post = { id: number; likes: number; title: string };

const createPost = (id: number, title = `Post ${id}`): Post => ({ id, likes: id, title });

describe("useLiveQuery [ Snapshot syncs ]", () => {
  const { url, startServer, stopServer, getServer } = createWebsocketMockingServer();
  const dbs: { destroy: () => void }[] = [];

  /** A collection with no loader: the socket sends every row, then single changes */
  const createSetup = async ({ listen = "mounted" as "mounted" | "always" } = {}) => {
    const socket = new Socket({ url });
    const onPosts = socket.createListener<Post[]>()({ topic: "posts/snapshot" });
    const onPostChanged = socket.createListener<Partial<Post> & { id: number }>()({ topic: "posts/changed" });
    const Posts = collection(rowType<Post>(), { key: "id" })
      .sync(onPosts, { type: "snapshot", listen })
      .sync(onPostChanged, { type: "update" });
    const db = createDb({ posts: Posts }, { gcTime: 10 });
    dbs.push(db);
    await getServer().connected;
    await waitFor(() => expect(socket.adapter.connected).toBeTrue());
    return { db, socket };
  };

  const send = (topic: string, data: unknown) => {
    act(() => {
      getServer().send(JSON.stringify({ topic, data }));
    });
  };

  const getSubsets = (db: { inspect: () => { collections: { subsets: unknown[] }[] } }) => {
    return db.inspect().collections[0].subsets;
  };

  beforeEach(() => {
    startServer();
  });
  afterEach(() => {
    dbs.splice(0).forEach((db) => db.destroy());
    stopServer();
  });

  it("is loading until the socket sends the snapshot, and renders every snapshot and change after it", async () => {
    const { db } = await createSetup();
    const { result } = renderHook(() => useLiveQuery(db.posts.where((post) => gt(post.likes, 1))));
    expect(result.current).toMatchObject({ status: "loading", data: undefined, isFetching: true });
    expectTypeOf(result.current.data).toEqualTypeOf<Post[] | undefined>();

    send("posts/snapshot", [createPost(1), createPost(2), createPost(3)]);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current).toMatchObject({ stale: false, isFetching: false, error: null });
    expect(result.current.data?.map((post) => post.id)).toStrictEqual([2, 3]);

    send("posts/changed", { id: 3, title: "Renamed" });
    await waitFor(() => expect(result.current.data?.[1].title).toBe("Renamed"));
    send("posts/snapshot", [createPost(3)]);
    await waitFor(() => expect(result.current.data).toStrictEqual([createPost(3)]));
  });

  it("reads one row from the snapshot, with no loader that reads by key", async () => {
    const { db } = await createSetup();
    const { result } = renderHook(() => useLiveQuery(db.posts.findOne(2)));
    expect(result.current).toMatchObject({ status: "loading", data: undefined });
    send("posts/snapshot", [createPost(1), createPost(2)]);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toStrictEqual(createPost(2));
    send("posts/snapshot", [createPost(1)]);
    await waitFor(() => expect(result.current.data).toBeUndefined());
    expect(result.current.status).toBe("ready");
  });

  it("keeps one listener through the double mount of StrictMode", async () => {
    const { db, socket } = await createSetup();
    const listen = vi.spyOn(socket.adapter, "listen");
    const { result } = renderHook(() => useLiveQuery(db.posts.where((post) => gt(post.likes, 0))), {
      wrapper: StrictMode,
    });
    send("posts/snapshot", [createPost(1)]);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toHaveLength(1);
    expect(getSubsets(db)).toMatchObject([{ observers: 1, live: true, fresh: true }]);
    expect(listen.mock.calls.filter(([listener]) => listener.topic === "posts/snapshot")).toHaveLength(1);
  });

  it("stops listening after the last unmount, and waits for a new snapshot when it mounts again", async () => {
    const { db } = await createSetup();
    const first = renderHook(() => useLiveQuery(db.posts.where((post) => gt(post.likes, 0))));
    send("posts/snapshot", [createPost(1)]);
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    first.unmount();
    await waitFor(() => expect(getSubsets(db)).toStrictEqual([]));

    const second = renderHook(() => useLiveQuery(db.posts.where((post) => gt(post.likes, 0))));
    expect(second.result.current).toMatchObject({ status: "loading", data: undefined });
    send("posts/snapshot", [createPost(2)]);
    await waitFor(() => expect(second.result.current.data).toStrictEqual([createPost(2)]));
  });

  it("renders the rows on the first render when the sync always listens", async () => {
    const { db } = await createSetup({ listen: "always" });
    // The server sent the snapshot before any component mounted
    send("posts/snapshot", [createPost(1), createPost(2)]);
    await waitFor(() => expect(db.posts.local().getSnapshot().data).toHaveLength(2));

    const statuses: string[] = [];
    const view = renderHook(() => {
      const state = useLiveQuery(db.posts.where((post) => gt(post.likes, 0)));
      statuses.push(state.status);
      return state;
    });
    expect(view.result.current.data).toHaveLength(2);
    expect(view.result.current).toMatchObject({ stale: false, isFetching: false });
    expect(new Set(statuses)).toStrictEqual(new Set(["ready"]));

    // The rows stay after the last component left
    view.unmount();
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 40);
      });
    });
    expect(getSubsets(db)).toHaveLength(1);
    const again = renderHook(() => useLiveQuery(db.posts.where((post) => gt(post.likes, 0))));
    expect(again.result.current).toMatchObject({ status: "ready", stale: false });
  });
});
