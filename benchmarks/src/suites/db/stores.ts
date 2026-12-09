/**
 * Client databases behind one interface, each written the way its docs show, outside React. Both load from and write to
 * the same in-process server (`server.ts`), so the rows differ only in the library:
 * - `hyper-fetch-db`: `@hyper-fetch/db`, which keeps no secondary indexes.
 * - `tanstack-db`: TanStack DB with query collections, as installed (indexes off, its default).
 * - `tanstack-db-indexed`: the same with `autoIndex: "eager"`.
 *
 * A live query is wrapped by `watch`, the same code for every library: it counts notifications and stamps the time at
 * the start of the one after which a condition holds. The time is taken before the result is read, so a library whose
 * result costs more to read is not charged for the reading the benchmark does.
 */
import type { Issue, User } from "./fixture";
import type { Server } from "./server";

export type IssueWithAuthor = Issue & { author?: User };

export type Live<T> = {
  /** `performance.now()` when the first result was there */
  ready: Promise<number>;
  /** The current result, in order */
  rows: () => readonly T[];
  /** Notifications so far */
  told: () => number;
  /** Resolves with `performance.now()` at the start of the first notification after which `predicate` holds */
  until: (predicate: (rows: readonly T[]) => boolean) => Promise<number>;
  close: () => Promise<void>;
};

export type DbStore = {
  /** Loads every issue from the server; resolves once they are in */
  loadIssues: () => Promise<void>;
  loadUsers: () => Promise<void>;
  /** Open issues, newest first; every open issue without a limit */
  newestOpen: (limit?: number) => Live<Issue>;
  /** The newest open issues with their author (a join on `authorId`) */
  withAuthors: (limit: number) => Live<IssueWithAuthor>;
  /** Issues of one author, newest first */
  byAuthor: (authorId: number, limit: number) => Live<Issue>;
  /**
   * Writes start inside the call (the optimistic change is applied before it returns) and resolve once the server
   * answered: `true` when it confirmed, `false` when it refused and the change was rolled back
   */
  updateIssue: (id: number, changes: Partial<Issue>) => Promise<boolean>;
  deleteIssue: (id: number) => Promise<boolean>;
  /** One transaction, one request */
  insertIssues: (rows: Issue[]) => Promise<boolean>;
  renameUser: (id: number, name: string) => Promise<boolean>;
  destroy: () => Promise<void>;
};

export const dbLibs = ["hyper-fetch-db", "tanstack-db", "tanstack-db-indexed"] as const;
export type DbLib = (typeof dbLibs)[number];

type Watched<T> = {
  subscribe: (listener: () => void) => () => void;
  read: () => readonly T[] | undefined;
  isReady: () => boolean;
  /** For a library that reports readiness apart from its change notifications */
  onReady?: (callback: () => void) => void;
  cleanup?: () => Promise<void> | void;
};

export const watch = <T>({ subscribe, read, isReady, onReady, cleanup }: Watched<T>): Live<T> => {
  let told = 0;
  let isReadyNow = false;
  let markReady!: (at: number) => void;
  const ready = new Promise<number>((resolve) => {
    markReady = resolve;
  });
  const setReady = (at: number) => {
    if (isReadyNow) return;
    isReadyNow = true;
    markReady(at);
  };
  const waiters = new Set<{ predicate: (rows: readonly T[]) => boolean; resolve: (at: number) => void }>();

  const listener = () => {
    const at = performance.now();
    told += 1;
    if (!isReadyNow && isReady()) setReady(at);
    if (!waiters.size) return;
    const rows = read() ?? [];
    for (const waiter of waiters) {
      if (!waiter.predicate(rows)) continue;
      waiters.delete(waiter);
      waiter.resolve(at);
    }
  };
  const unsubscribe = subscribe(listener);
  if (isReady()) setReady(performance.now());
  else onReady?.(() => setReady(performance.now()));

  return {
    ready,
    rows: () => read() ?? [],
    told: () => told,
    until: (predicate) =>
      new Promise((resolve) => {
        waiters.add({ predicate, resolve });
      }),
    close: async () => {
      unsubscribe();
      await cleanup?.();
    },
  };
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* HyperFetch DB                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

const hyperFetchDb = async (server: Server): Promise<DbStore> => {
  const { eq } = await import("@hyper-fetch/db");
  const { createHyperFetchDb } = await import("./setup/hyper-fetch-db");
  const db = createHyperFetchDb(server);
  const kept: (() => void)[] = [];

  type AnyQuery = {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => { status: string; data?: unknown };
  };
  const live = <T>(query: AnyQuery) =>
    watch<T>({
      subscribe: (listener) => query.subscribe(listener),
      read: () => query.getSnapshot().data as readonly T[] | undefined,
      isReady: () => query.getSnapshot().status === "ready",
    });
  /* A query is how `@hyper-fetch/db` loads: the first subscriber loads its rows, and the subscription keeps them */
  const load = async (query: AnyQuery & { get: () => Promise<{ status: string }> }) => {
    kept.push(query.subscribe(() => {}));
    const state = await query.get();
    if (state.status !== "ready") throw new Error(`hyper-fetch-db load ended as ${state.status}`);
  };

  return {
    loadIssues: () => load(db.issue.orderBy((issue) => issue.id)),
    loadUsers: () => load(db.user.orderBy((user) => user.id)),
    newestOpen: (limit) => {
      const query = db.issue.where((issue) => eq(issue.status, "open")).orderBy((issue) => issue.createdAt, "desc");
      return live<Issue>(limit === undefined ? query : query.limit(limit));
    },
    withAuthors: (limit) =>
      live<IssueWithAuthor>(
        db.issue
          .where((issue) => eq(issue.status, "open"))
          .orderBy((issue) => issue.createdAt, "desc")
          .limit(limit)
          .join("author", db.user, (issue) => issue.authorId),
      ),
    byAuthor: (authorId, limit) =>
      live<Issue>(
        db.issue
          .where((issue) => eq(issue.authorId, authorId))
          .orderBy((issue) => issue.createdAt, "desc")
          .limit(limit),
      ),
    updateIssue: async (id, changes) => (await db.issue.update(id, changes)).success,
    deleteIssue: async (id) => (await db.issue.delete(id)).success,
    insertIssues: async (rows) =>
      (await db.transaction("insertIssues", (tx) => rows.forEach((row) => tx.issue.insert(row)))).success,
    renameUser: async (id, name) => (await db.user.update(id, { name })).success,
    destroy: async () => {
      kept.forEach((unsubscribe) => unsubscribe());
      db.destroy();
    },
  };
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* TanStack DB                                                                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

const tanstackDb = async (server: Server, indexed: boolean): Promise<DbStore> => {
  const { createLiveQueryCollection, eq } = await import("@tanstack/db");
  const { createTanstackDb } = await import("./setup/tanstack-db");
  const { queryClient, issues, users } = createTanstackDb(server, indexed);

  type Rows<T> = {
    toArray: T[];
    status: string;
    subscribeChanges: (callback: () => void, options: { includeInitialState: boolean }) => { unsubscribe: () => void };
    onFirstReady: (callback: () => void) => void;
    cleanup: () => Promise<void>;
  };
  const live = <T>(collection: Rows<T>) =>
    watch<T>({
      subscribe: (listener) => {
        /* Without the initial state, a subscription is not told about rows it was never sent, such as their deletes */
        const subscription = collection.subscribeChanges(listener, { includeInitialState: true });
        return () => subscription.unsubscribe();
      },
      read: () => collection.toArray,
      isReady: () => collection.status === "ready",
      onReady: (callback) => collection.onFirstReady(callback),
      cleanup: () => collection.cleanup(),
    });
  /* A write resolves once its transaction settles, and settling rejects when the handler threw */
  const settled = (transaction: { when: (state: "settled") => Promise<unknown> }) =>
    transaction.when("settled").then(
      () => true,
      () => false,
    );

  return {
    loadIssues: () => issues.preload(),
    loadUsers: () => users.preload(),
    newestOpen: (limit) =>
      live<Issue>(
        createLiveQueryCollection({
          startSync: true,
          query: (q) => {
            const query = q
              .from({ issue: issues })
              .where(({ issue }) => eq(issue.status, "open"))
              .orderBy(({ issue }) => issue.createdAt, "desc");
            return limit === undefined ? query : query.limit(limit);
          },
        }),
      ),
    withAuthors: (limit) =>
      live<IssueWithAuthor>(
        createLiveQueryCollection({
          startSync: true,
          query: (q) =>
            q
              .from({ issue: issues })
              .join({ author: users }, ({ issue, author }) => eq(issue.authorId, author.id))
              .where(({ issue }) => eq(issue.status, "open"))
              .orderBy(({ issue }) => issue.createdAt, "desc")
              .limit(limit)
              .select(({ issue, author }) => ({ ...issue, author })),
        }),
      ),
    byAuthor: (authorId, limit) =>
      live<Issue>(
        createLiveQueryCollection({
          startSync: true,
          query: (q) =>
            q
              .from({ issue: issues })
              .where(({ issue }) => eq(issue.authorId, authorId))
              .orderBy(({ issue }) => issue.createdAt, "desc")
              .limit(limit),
        }),
      ),
    updateIssue: (id, changes) =>
      settled(
        issues.update(id, (draft) => {
          Object.assign(draft, changes);
        }),
      ),
    deleteIssue: (id) => settled(issues.delete(id)),
    insertIssues: (rows) => settled(issues.insert(rows)),
    renameUser: (id, name) =>
      settled(
        users.update(id, (draft) => {
          draft.name = name;
        }),
      ),
    destroy: async () => {
      await Promise.all([issues.cleanup(), users.cleanup()]);
      queryClient.clear();
    },
  };
};

export const stores: Record<DbLib, (server: Server) => Promise<DbStore>> = {
  "hyper-fetch-db": hyperFetchDb,
  "tanstack-db": (server) => tanstackDb(server, false),
  "tanstack-db-indexed": (server) => tanstackDb(server, true),
};
