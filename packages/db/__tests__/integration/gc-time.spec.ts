import { collection, createDb, eq } from "@hyper-fetch/db";
import type { DbOptions } from "@hyper-fetch/db";

import { createFakeSocket } from "../utils/fake-socket";
import type { SnapshotListeners } from "../utils/fixtures";
import { PostSchema, createPost } from "../utils/fixtures";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TOPIC = "teams/1/posts/snapshot";

const setup = (options: DbOptions = {}) => {
  const socket = createFakeSocket();
  const onTeamPosts = socket.createListener<SnapshotListeners["onTeamPosts"]>("teams/:teamId/posts/snapshot");
  const onPosts = socket.createListener<SnapshotListeners["onPosts"]>("posts/snapshot");
  const byTeam = { teamId: { eq: (teamId: number) => ({ params: { teamId } }) } };
  const db = createDb(
    {
      post: collection(PostSchema, { key: "id" }).sync(onTeamPosts, {
        type: "snapshot",
        where: byTeam,
      }),
      other: collection(PostSchema, { key: "id" }).sync(onPosts, { type: "snapshot" }),
    },
    options,
  );
  return { db, socket };
};

/** Mounts the posts of team 1, loads them and unmounts, so the subset's release time starts */
const useAndLeave = ({ db, socket }: ReturnType<typeof setup>) => {
  const query = db.post.where((post) => eq(post.teamId, 1));
  const unsubscribe = query.subscribe(() => {});
  socket.send(TOPIC, [createPost(1)]);
  expect(query.getSnapshot().status).toBe("ready");
  unsubscribe();
};

const getSubsets = (db: ReturnType<typeof setup>["db"], name: string) => {
  return db.inspect().collections.find((item) => item.name === name)!.subsets;
};

describe("db [ gcTime ]", () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    vi.useRealTimers();
  });

  const start = (...args: Parameters<typeof setup>) => {
    const context = setup(...args);
    cleanups.push(context.db.destroy);
    return context;
  };

  describe("when the db sets gcTime", () => {
    it("keeps a subset no query uses for gcTime, with its listener, and releases both after it", () => {
      const context = start({ gcTime: 5 * MINUTE });
      useAndLeave(context);

      vi.advanceTimersByTime(5 * MINUTE - 1);
      expect(context.socket.count(TOPIC)).toBe(1);
      expect(context.db.post.local().getSnapshot().data).toHaveLength(1);

      vi.advanceTimersByTime(1);
      expect(context.socket.count(TOPIC)).toBe(0);
      expect(getSubsets(context.db, "post")).toHaveLength(0);
      expect(context.db.post.local().getSnapshot().data).toHaveLength(0);
    });

    it("never releases a subset when gcTime is Infinity", () => {
      const context = start({ gcTime: Infinity });
      useAndLeave(context);

      vi.advanceTimersByTime(365 * DAY);

      expect(context.socket.count(TOPIC)).toBe(1);
      expect(getSubsets(context.db, "post")).toHaveLength(1);
      expect(context.db.post.local().getSnapshot().data).toHaveLength(1);
    });

    it("waits out a gcTime longer than one timer can take", () => {
      const context = start({ gcTime: 30 * DAY });
      useAndLeave(context);

      vi.advanceTimersByTime(30 * DAY - 1);
      expect(context.socket.count(TOPIC)).toBe(1);

      vi.advanceTimersByTime(1);
      expect(context.socket.count(TOPIC)).toBe(0);
    });

    it("stops waiting for a long gcTime when a query uses the subset again", () => {
      const context = start({ gcTime: 30 * DAY });
      useAndLeave(context);
      vi.advanceTimersByTime(29 * DAY);

      context.db.post.where((post) => eq(post.teamId, 1)).subscribe(() => {});
      vi.advanceTimersByTime(30 * DAY);

      expect(context.socket.count(TOPIC)).toBe(1);
    });
    it("forgets a live query nobody uses after the default time when gcTime is Infinity", () => {
      const context = start({ gcTime: Infinity });
      useAndLeave(context);
      const getQueries = () => context.db.inspect().queries;
      expect(getQueries()).toHaveLength(1);

      vi.advanceTimersByTime(5 * MINUTE);

      // The rows stay, and a query made again reads them
      expect(getQueries()).toHaveLength(0);
      expect(context.db.post.where((post) => eq(post.teamId, 1)).getSnapshot().data).toHaveLength(1);
    });
  });
});
