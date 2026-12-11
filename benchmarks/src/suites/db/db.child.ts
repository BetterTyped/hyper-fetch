/**
 * Runs every case of the `db` suite for one library and one size, in a fresh process.
 *
 *   node --expose-gc --import tsx db.child.ts <lib> <size> <queries> <broad>
 *
 * `queries` is a comma-separated list of live query counts for the case with many queries open ("" skips it), and
 * `broad` the number of broad queries for the case that measures their memory ("" skips it). Each
 * case builds a fresh store, loads it, times what it measures `DB_ITER` times and keeps the median. A collected heap
 * starts every timed part, so a collection made due by the setup is not charged to it.
 *
 * Every result is checked against the fixture before it counts: the right rows in the right order, the write shown,
 * confirmed or rolled back, and no request where the case expects none.
 */
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";

import { gc, median, report, root } from "../../shared/harness";
import { type Fixture, type Issue, createFixture, expectByAuthor, expectOpen, newIssues } from "./fixture";
import { createServer } from "./server";
import { type DbLib, type DbStore, type Live, stores } from "./stores";

const [lib, sizeArg, queriesArg = "", broadArg = ""] = process.argv.slice(2) as [DbLib, string, string?, string?];
const size = Number(sizeArg);
const iterations = Number(process.env.DB_ITER ?? 5);
const queryCounts = queriesArg ? queriesArg.split(",").map(Number) : [];
const broadCount = broadArg ? Number(broadArg) : 0;
const fixture = createFixture(size);

const now = () => performance.now();
const fail = (message: string): never => {
  throw new Error(`${lib} ${size}: ${message}`);
};
const ids = (rows: readonly { id: number }[]) => rows.map((row) => row.id).join(",");
const expectIds = (label: string, rows: readonly { id: number }[], expected: number[]) => {
  if (ids(rows) !== expected.join(",")) {
    fail(`${label} returned ${ids(rows).slice(0, 200)}, expected ${expected.join(",").slice(0, 200)}`);
  }
};

/** A wait that never ends fails the case instead of stalling the run */
const within = <T>(promise: Promise<T>, label: string, ms = 20_000) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${lib} ${size}: ${label} timed out`)), ms)),
  ]);

const open = async (fresh: Fixture = fixture) => {
  const server = createServer(fresh);
  const store = await stores[lib](server);
  await Promise.all([store.loadIssues(), store.loadUsers()]);
  return { server, store };
};

/** Time from asking for a query until its first result is there and read once, as a component reads it */
const firstResult = async <T>(make: () => Live<T>) => {
  const start = now();
  const live = make();
  const readyAt = await within(live.ready, "first result");
  const readStart = now();
  const rows = live.rows();
  return { live, rows, ms: readyAt - start + (now() - readStart) };
};

/**
 * The first pass through a code path runs cold, before the JIT compiled it: a write's first confirmation takes ten
 * times as long as the next ones, for both libraries. One pass more runs first and is thrown away.
 */
const runs = async <T>(make: (iteration: number) => Promise<T>) => {
  const out: T[] = [];
  const warmup = iterations > 1 ? 1 : 0;
  for (let i = 0; i < iterations + warmup; i += 1) {
    const value = await make(i);
    if (i >= warmup) out.push(value);
  }
  return out;
};
const mid = <T>(results: T[], pick: (result: T) => number) => median(results.map(pick));

/** Fingerprints of every checked result, compared between libraries by the suite */
const fingerprints: Record<string, string> = {};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Cases                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Every issue arrives from the server: time until they are in, and the heap they take */
const load = async () => {
  const results = await runs(async () => {
    const server = createServer(fixture);
    const store = await stores[lib](server);
    await gc();
    const before = process.memoryUsage().heapUsed;
    const start = now();
    await store.loadIssues();
    const ms = now() - start;
    await gc();
    const bytesPerRow = (process.memoryUsage().heapUsed - before) / size;
    if (server.state.calls !== 1) fail(`loading sent ${server.state.calls} requests`);
    const all = store.newestOpen();
    await within(all.ready, "load check");
    expectIds("open issues after the load", all.rows(), expectOpen(fixture.issues));
    await all.close();
    await store.destroy();
    return { ms, bytesPerRow };
  });
  return { ms: mid(results, (r) => r.ms), bytesPerRow: mid(results, (r) => r.bytesPerRow) };
};

/** First result of a query over rows the client holds: no request may be sent */
const first = (label: string, limit: number | undefined) => async () => {
  const expected = expectOpen(fixture.issues, limit);
  const results = await runs(async () => {
    const { server, store } = await open();
    const calls = server.state.calls;
    await gc();
    const { live, rows, ms } = await firstResult(() => store.newestOpen(limit));
    expectIds(label, rows, expected);
    if (server.state.calls !== calls) fail(`${label} sent a request for rows the client holds`);
    fingerprints[label] = ids(rows);
    await live.close();
    await store.destroy();
    return { ms };
  });
  return { ms: mid(results, (r) => r.ms) };
};

/**
 * A visible issue changes through an optimistic update: until the subscriber is told, and until the server confirmed
 * it. Also counts the rows of the result that got a new reference: 1 is the right answer, every other row is the same
 * object it was, which is what lets a memoized list render one row again.
 */
const update = async () => {
  const results = await runs(async (iteration) => {
    const { store } = await open();
    const live = store.newestOpen(50);
    await within(live.ready, "update setup");
    const before = [...live.rows()];
    const index = Math.min(10, before.length - 1);
    const target = before[index];
    const title = `Changed ${iteration}`;
    const shown = live.until((rows) => rows[index]?.id === target.id && rows[index].title === title);
    const toldBefore = live.told();
    await gc();
    const start = now();
    const write = store.updateIssue(target.id, { title });
    const toldInCall = live.told() > toldBefore;
    const shownAt = await within(shown, "update shown");
    const confirmed = await within(write, "update confirmed");
    const confirmedAt = now();
    if (!confirmed) fail("the server did not confirm the update");
    const after = live.rows();
    expectIds(
      "newest open after the update",
      after,
      before.map((row) => row.id),
    );
    if (after[index].title !== title) fail(`the update shows "${after[index].title}" once confirmed`);
    const changedRefs = after.filter((row, i) => row !== before[i]).length;
    fingerprints.update = `${ids(after)}|${after[index].title}`;
    await live.close();
    await store.destroy();
    return { shownMs: shownAt - start, confirmedMs: confirmedAt - start, changedRefs, toldInCall };
  });
  return {
    shownMs: mid(results, (r) => r.shownMs),
    confirmedMs: mid(results, (r) => r.confirmedMs),
    changedRefs: Math.max(...results.map((r) => r.changedRefs)),
    toldInCall: results.every((r) => r.toldInCall),
  };
};

/** The newest open issue is deleted: until the result has dropped it and taken the next one in */
const remove = async () => {
  const results = await runs(async () => {
    const { store } = await open();
    const live = store.newestOpen(50);
    await within(live.ready, "delete setup");
    const target = live.rows()[0].id;
    const expected = expectOpen(
      fixture.issues.filter((issue) => issue.id !== target),
      50,
    );
    const gone = live.until((rows) => ids(rows) === expected.join(","));
    const toldBefore = live.told();
    await gc();
    const start = now();
    const write = store.deleteIssue(target);
    const toldInCall = live.told() > toldBefore;
    const at = await within(gone, "delete shown");
    if (!(await within(write, "delete confirmed"))) fail("the server did not confirm the delete");
    expectIds("newest open after the delete", live.rows(), expected);
    fingerprints.delete = ids(live.rows());
    await live.close();
    await store.destroy();
    return { ms: at - start, toldInCall };
  });
  return { ms: mid(results, (r) => r.ms), toldInCall: results.every((r) => r.toldInCall) };
};

/** Issues with their author: the first result, then one author renamed until the result shows the new name */
const withAuthors = async () => {
  const expected = expectOpen(fixture.issues, 50);
  const results = await runs(async (iteration) => {
    const { server, store } = await open();
    const calls = server.state.calls;
    await gc();
    const { live, rows, ms: firstMs } = await firstResult(() => store.withAuthors(50));
    expectIds("issues with authors", rows, expected);
    if (server.state.calls !== calls) fail("the join sent a request for rows the client holds");
    for (const row of rows) {
      if (row.author?.name !== fixture.users[row.authorId - 1].name) fail(`issue ${row.id} has the wrong author`);
    }
    const authorId = rows[0].authorId;
    const name = `Renamed ${iteration}`;
    const renamed = live.until((current) => current[0]?.author?.name === name);
    await gc();
    const start = now();
    const write = store.renameUser(authorId, name);
    const at = await within(renamed, "rename shown");
    if (!(await within(write, "rename confirmed"))) fail("the server did not confirm the rename");
    for (const row of live.rows()) {
      if (row.authorId === authorId && row.author?.name !== name) fail(`issue ${row.id} kept the old author name`);
    }
    fingerprints.join = live
      .rows()
      .map((row) => `${row.id}:${row.author?.name}`)
      .join(",");
    await live.close();
    await store.destroy();
    return { firstMs, renameMs: at - start };
  });
  return { firstMs: mid(results, (r) => r.firstMs), renameMs: mid(results, (r) => r.renameMs) };
};

/** The server refuses an update: until the subscriber is told the row is back as it was */
const rollback = async () => {
  const results = await runs(async () => {
    const { server, store } = await open();
    const live = store.newestOpen(50);
    await within(live.ready, "rollback setup");
    const target = live.rows()[Math.min(5, live.rows().length - 1)];
    const original = target.title;
    const title = (rows: readonly Issue[]) => rows.find((row) => row.id === target.id)?.title;
    let sawOptimistic = false;
    void live
      .until((rows) => title(rows) === "Refused")
      .then(() => {
        sawOptimistic = true;
      });
    const restored = live.until((rows) => title(rows) === original);
    server.state.fail = true;
    await gc();
    const start = now();
    const write = store.updateIssue(target.id, { title: "Refused" });
    const at = await within(restored, "rollback shown");
    const confirmed = await within(write, "rollback settled");
    server.state.fail = false;
    if (confirmed) fail("a refused update was reported as confirmed");
    if (!sawOptimistic) fail("the refused update never showed before it was rolled back");
    if (title(live.rows()) !== original) fail("the row was not restored");
    fingerprints.rollback = `${ids(live.rows())}|${title(live.rows())}`;
    await live.close();
    await store.destroy();
    return { ms: at - start };
  });
  return { ms: mid(results, (r) => r.ms) };
};

/** 1000 new issues in one transaction: until the newest 50 show them, and until the server confirmed */
const bulk = async () => {
  const rows = newIssues(fixture, 1000);
  const expected = rows
    .slice(-50)
    .reverse()
    .map((row) => row.id);
  const results = await runs(async () => {
    const { server, store } = await open();
    const live = store.newestOpen(50);
    await within(live.ready, "bulk setup");
    const calls = server.state.calls;
    const shown = live.until((current) => ids(current) === expected.join(","));
    await gc();
    const start = now();
    const write = store.insertIssues(rows.map((row) => ({ ...row })));
    const shownAt = await within(shown, "bulk shown");
    if (!(await within(write, "bulk confirmed"))) fail("the server did not confirm the inserts");
    const confirmedAt = now();
    const requests = server.state.calls - calls;
    if (requests !== 1) fail(`1000 inserts in one transaction sent ${requests} requests`);
    expectIds("newest open after the inserts", live.rows(), expected);
    fingerprints.bulk = ids(live.rows());
    await live.close();
    await store.destroy();
    return { shownMs: shownAt - start, confirmedMs: confirmedAt - start };
  });
  return { shownMs: mid(results, (r) => r.shownMs), confirmedMs: mid(results, (r) => r.confirmedMs) };
};

/**
 * Many live queries open, each the newest issues of one author, and one issue changes. Times the update until every
 * query that shows the issue was told, and measures the heap each open query takes. The queries differ in the author
 * or the limit, so no library can serve two of them with one.
 */
const manyQueries = async (count: number) => {
  const newest = [...fixture.issues].sort((a, b) => b.createdAt - a.createdAt)[0];
  const specs = Array.from({ length: count }, (_, i) => ({
    authorId: ((newest.authorId - 1 + i) % size) + 1,
    limit: 5 + Math.floor(i / size),
  }));
  const affected = specs.flatMap((spec, i) => (spec.authorId === newest.authorId ? [i] : []));
  const results = await runs(async (iteration) => {
    const { server, store } = await open();
    const calls = server.state.calls;
    await gc();
    const before = process.memoryUsage().heapUsed;
    const lives = specs.map((spec) => store.byAuthor(spec.authorId, spec.limit));
    await within(Promise.all(lives.map((live) => live.ready)), "queries ready", 600_000);
    await gc();
    const kbPerQuery = (process.memoryUsage().heapUsed - before) / count / 1024;
    if (server.state.calls !== calls) fail(`${count} queries sent requests for rows the client holds`);
    const check = affected[affected.length - 1];
    expectIds(
      "issues of one author",
      lives[check].rows(),
      expectByAuthor(fixture.issues, specs[check].authorId, specs[check].limit),
    );
    const title = `Changed ${iteration}`;
    const waits = affected.map((i) => lives[i].until((rows) => rows[0]?.id === newest.id && rows[0].title === title));
    const toldBefore = lives.reduce((sum, live) => sum + live.told(), 0);
    await gc();
    const start = now();
    const write = store.updateIssue(newest.id, { title });
    const ats = await within(Promise.all(waits), "queries told");
    if (!(await within(write, "queries update confirmed"))) fail("the server did not confirm the update");
    const told = lives.reduce((sum, live) => sum + live.told(), 0) - toldBefore;
    await Promise.all(lives.map((live) => live.close()));
    await store.destroy();
    return { ms: Math.max(...ats) - start, kbPerQuery, told };
  });
  return {
    count,
    affected: affected.length,
    ms: mid(results, (r) => r.ms),
    kbPerQuery: mid(results, (r) => r.kbPerQuery),
    /** Notifications across all queries for the update and its confirmation: twice the affected count is the least */
    told: mid(results, (r) => r.told),
  };
};

/**
 * Many broad live queries open: each shows the newest open issues, about 40% of all of them match, and each shows a
 * different number of them (50, 51, 52, ...), so no library can serve two with one. Measures the heap each open query
 * takes, which shows whether a query keeps the rows it shows or every row that matches.
 */
const broadQueries = async (count: number) => {
  const results = await runs(async () => {
    const { server, store } = await open();
    const calls = server.state.calls;
    await gc();
    const before = process.memoryUsage().heapUsed;
    const lives = Array.from({ length: count }, (_, i) => store.newestOpen(50 + i));
    await within(Promise.all(lives.map((live) => live.ready)), "broad queries ready", 600_000);
    await gc();
    const kbPerQuery = (process.memoryUsage().heapUsed - before) / count / 1024;
    if (server.state.calls !== calls) fail(`${count} broad queries sent requests for rows the client holds`);
    const last = count - 1;
    expectIds("newest open, broad", lives[last].rows(), expectOpen(fixture.issues, 50 + last));
    await Promise.all(lives.map((live) => live.close()));
    await store.destroy();
    return { kbPerQuery };
  });
  return { count, kbPerQuery: mid(results, (r) => r.kbPerQuery) };
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Run                                                                                                                */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * One copy of TanStack DB: query-db-collection and react-db must load the `@tanstack/db` this folder has. pnpm puts a
 * package's dependencies next to it, so the copy a package loads is the sibling of its real path.
 */
const tanstackCopies = () => {
  const own = realpathSync(join(root, "node_modules/@tanstack/db"));
  const copies = new Set([own]);
  for (const name of ["query-db-collection", "react-db"]) {
    copies.add(realpathSync(join(dirname(realpathSync(join(root, "node_modules/@tanstack", name))), "db")));
  }
  return [...copies];
};

const result = {
  lib,
  size,
  load: await load(),
  first50: await first("newest 50 open", 50)(),
  firstAll: await first("all open", undefined)(),
  update: await update(),
  delete: await remove(),
  join: await withAuthors(),
  rollback: await rollback(),
  bulk: await bulk(),
  queries: [] as Awaited<ReturnType<typeof manyQueries>>[],
  broad: undefined as Awaited<ReturnType<typeof broadQueries>> | undefined,
  tanstackCopies: lib === "hyper-fetch-db" ? [] : tanstackCopies(),
  fingerprints,
};
for (const count of queryCounts) result.queries.push(await manyQueries(count));
if (broadCount) result.broad = await broadQueries(broadCount);

report(result);
