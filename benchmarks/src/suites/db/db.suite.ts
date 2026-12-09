/**
 * Client databases: `@hyper-fetch/db` against TanStack DB, with the cases of TanStack DB's own benchmark that both can
 * express (issues and their authors, seeded, at 100, 1,000 and 10,000 rows per collection). Its cases with aggregates
 * are left out: `@hyper-fetch/db` has none.
 *
 *   pnpm bench db                         # DB_SIZES=100,1000,10000, ROUNDS=3, DB_ITER=5
 *   DB_CHECK=1 pnpm bench db              # one pass of everything at 100 rows, every result checked, nothing saved
 *
 * Every library runs in a fresh Node process per size and round, with the libraries taking turns in alternating
 * order, and the React case in a fresh Chrome page. Results are checked in the child against the fixture, and here
 * against each other: every library must return the same rows for every query.
 */
import { build } from "esbuild";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer, { type Page } from "puppeteer-core";

import { singleCopies } from "../../shared/esbuild";
import {
  type Entry,
  type GroupedMetric,
  type Metric,
  formatMs,
  log,
  root,
  round,
  runChild,
  saveResult,
  startServer,
  summarize,
} from "../../shared/harness";
import { type DbLib, dbLibs } from "./stores";

const child = join(root, "src/suites/db/db.child.ts");
const pagesDir = join(root, "src/suites/db/page");
const outDir = join(root, ".generated/db");

/** Live queries open at once in the case with many queries, run at the largest size */
const QUERY_COUNTS = [100, 1000];

type CaseResult = {
  lib: DbLib;
  size: number;
  load: { ms: number; bytesPerRow: number };
  first50: { ms: number };
  firstAll: { ms: number };
  update: { shownMs: number; confirmedMs: number; changedRefs: number; toldInCall: boolean };
  delete: { ms: number; toldInCall: boolean };
  join: { firstMs: number; renameMs: number };
  rollback: { ms: number };
  bulk: { shownMs: number; confirmedMs: number };
  queries: { count: number; affected: number; ms: number; kbPerQuery: number; told: number }[];
  tanstackCopies: string[];
  fingerprints: Record<string, string>;
};

type ReactResult = {
  mount: { ms: number; rows: number };
  change: {
    ms: number;
    confirmed: boolean;
    rowRenders: number;
    listRenders: number;
    title?: string;
    expectedTitle: string;
    rows: number;
    text: boolean;
  };
};

const number = (value: number) => value.toLocaleString("en-US");

export const runDb = async (filter: string[] = []) => {
  const check = Boolean(process.env.DB_CHECK);
  const sizes = check ? [100] : (process.env.DB_SIZES ?? "100,1000,10000").split(",").map(Number);
  const rounds = check ? 1 : Number(process.env.ROUNDS ?? 3);
  /* The child reads it from the environment `runChild` passes on */
  if (check) process.env.DB_ITER = "1";
  const reactRows = check ? 100 : Number(process.env.DB_REACT_N ?? 1000);
  const libs = dbLibs.filter((lib) => !filter.length || filter.includes(lib));
  const largest = Math.max(...sizes);
  const failures: string[] = [];

  /* ---------------------------------------------------------------------------------------------------------------- */
  /* Node                                                                                                             */
  /* ---------------------------------------------------------------------------------------------------------------- */

  const results = new Map<string, CaseResult[]>();
  const key = (lib: string, size: number) => `${lib}@${size}`;
  for (let i = 0; i < rounds; i += 1) {
    for (const size of sizes) {
      for (const lib of i % 2 ? [...libs].reverse() : libs) {
        log(`db ${lib} ${number(size)} rows ${i + 1}/${rounds}`);
        const queries = size === largest ? QUERY_COUNTS.join(",") : "";
        try {
          const result = await runChild<CaseResult>(child, [lib, String(size), queries], ["--expose-gc"]);
          (results.get(key(lib, size)) ?? results.set(key(lib, size), []).get(key(lib, size))!).push(result);
        } catch (error) {
          log(`✖ db ${lib} ${size}: ${String(error).slice(0, 1500)}`);
          failures.push(`${lib} ${size}`);
        }
      }
    }
  }

  /* Every library must give the same rows for every query: the fixture checks are in the child, this checks the rest */
  for (const size of sizes) {
    const prints = libs.flatMap(
      (lib) => results.get(key(lib, size))?.map((r) => ({ lib, prints: r.fingerprints })) ?? [],
    );
    const names = new Set(prints.flatMap((p) => Object.keys(p.prints)));
    for (const name of names) {
      const distinct = new Set(prints.map((p) => p.prints[name]));
      if (distinct.size > 1) {
        log(`✖ db ${size}: "${name}" differs between libraries`);
        prints.forEach((p) => log(`  ${p.lib}: ${String(p.prints[name]).slice(0, 300)}`));
        failures.push(`${name} differs at ${size}`);
      }
    }
  }
  /* One copy of TanStack DB: query-db-collection and react-db load the `@tanstack/db` this folder has */
  const copies = new Set([...results.values()].flat().flatMap((r) => r.tanstackCopies));
  if (copies.size > 1) {
    log(`✖ db: ${copies.size} copies of @tanstack/db: ${[...copies].join(", ")}`);
    failures.push("@tanstack/db copies");
  }
  /*
   * "Until the subscriber is told" is the time at the start of the notification, whenever it comes. Both libraries
   * tell their subscribers inside the write call; this records it, so a change in either shows up here.
   */
  const toldInCall = Object.fromEntries(
    libs.map((lib) => [
      lib,
      [...results.values()]
        .flat()
        .filter((r) => r.lib === lib)
        .every((r) => r.update.toldInCall && r.delete.toldInCall),
    ]),
  );
  log(`db subscribers told inside the write call: ${JSON.stringify(toldInCall)}`);

  /* ---------------------------------------------------------------------------------------------------------------- */
  /* React                                                                                                            */
  /* ---------------------------------------------------------------------------------------------------------------- */

  const react = await runReactCase(libs, rounds, reactRows, failures);

  /* ---------------------------------------------------------------------------------------------------------------- */
  /* Metrics                                                                                                          */
  /* ---------------------------------------------------------------------------------------------------------------- */

  const value = (lib: string, size: number, pick: (r: CaseResult) => number | undefined) => {
    const values = (results.get(key(lib, size)) ?? []).map(pick).filter((v): v is number => v !== undefined);
    return values.length ? summarize(values) : undefined;
  };
  const groupLabel = (size: number) => `${number(size)} rows`;
  const eyebrow = (topic: string) => `Client databases · ${topic}`;
  const metrics: Metric[] = [];

  /** One bar per size in every row */
  const bySize = (
    id: string,
    topic: string,
    title: string,
    subtitle: string,
    pick: (r: CaseResult) => number | undefined,
  ) => {
    const entries: GroupedMetric["entries"] = [];
    for (const lib of libs) {
      const values = sizes.map((size) => value(lib, size, pick)?.value ?? Number.NaN);
      if (values.every((v) => Number.isNaN(v))) continue;
      entries.push({ lib, values: values.map((v) => round(v, 3)), labels: values.map(formatMs) });
    }
    if (entries.length > 1) {
      metrics.push({
        kind: "grouped",
        id,
        eyebrow: eyebrow(topic),
        title,
        subtitle,
        unit: "ms",
        better: "lower",
        groups: sizes.map(groupLabel),
        entries,
      });
    }
  };

  /** Bars in named groups, every value from the largest size */
  const byPhase = (
    id: string,
    topic: string,
    title: string,
    subtitle: string,
    groups: string[],
    picks: ((r: CaseResult) => number | undefined)[],
  ) => {
    const entries: GroupedMetric["entries"] = [];
    for (const lib of libs) {
      const values = picks.map((pick) => value(lib, largest, pick)?.value ?? Number.NaN);
      if (values.every((v) => Number.isNaN(v))) continue;
      entries.push({ lib, values: values.map((v) => round(v, 3)), labels: values.map(formatMs) });
    }
    if (entries.length > 1) {
      metrics.push({
        kind: "grouped",
        id,
        eyebrow: eyebrow(topic),
        title,
        subtitle,
        unit: "ms",
        better: "lower",
        groups,
        entries,
      });
    }
  };

  /** One bar per library, from the largest size */
  const bar = (
    id: string,
    topic: string,
    title: string,
    subtitle: string,
    unit: string,
    pick: (r: CaseResult) => number | undefined,
    label: (v: number) => string,
  ) => {
    const entries: Entry[] = libs.flatMap((lib) => {
      const result = value(lib, largest, pick);
      return result ? [{ lib, value: round(result.value, 2), label: label(result.value), spread: result.spread }] : [];
    });
    if (entries.length > 1) {
      metrics.push({ kind: "bar", id, eyebrow: eyebrow(topic), title, subtitle, unit, better: "lower", entries });
    }
  };

  const L = number(largest);
  bySize(
    "db-load",
    "loading",
    "Rows arriving from the server",
    "Every issue loaded from an in-process server that answers after one event loop turn, until the client holds them",
    (r) => r.load.ms,
  );
  bar(
    "db-memory-row",
    "memory",
    "Heap per row",
    `Heap growth after loading ${L} issues, divided by ${L}, after a full GC, with whatever the client keeps of the response`,
    "B",
    (r) => r.load.bytesPerRow,
    (v) => `${number(Math.round(v))} B`,
  );
  bySize(
    "db-first-50",
    "queries",
    "First result: the newest 50 open issues",
    "Filter, sort and limit over rows the client holds, until the result is there and read once",
    (r) => r.first50.ms,
  );
  bySize(
    "db-first-all",
    "queries",
    "First result: every open issue, sorted",
    "Filter and sort without a limit over rows the client holds, until the result is there and read once",
    (r) => r.firstAll.ms,
  );
  bySize(
    "db-update",
    "live queries",
    "A visible issue changes",
    "An optimistic update of an issue in the newest 50 open, until the query's subscriber is told",
    (r) => r.update.shownMs,
  );
  bySize(
    "db-delete",
    "live queries",
    "A visible issue is deleted",
    "The newest open issue deleted, until the query's subscriber has the window filled again",
    (r) => r.delete.ms,
  );
  bySize(
    "db-join-first",
    "joins",
    "First result: issues with their author",
    "The newest 50 open issues joined with their author, until the result is there and read once",
    (r) => r.join.firstMs,
  );
  bySize(
    "db-join-rename",
    "joins",
    "An author is renamed",
    "One user renamed, until the joined query's subscriber is told",
    (r) => r.join.renameMs,
  );
  bySize(
    "db-rollback",
    "writes",
    "A failed write is rolled back",
    "An update the server refuses, until the subscriber is told the row is back as it was",
    (r) => r.rollback.ms,
  );
  byPhase(
    "db-optimistic",
    "writes",
    "Optimistic update",
    `An update of a visible issue at ${L} rows: until the query shows it, and until the server confirmed it`,
    ["shown", "confirmed"],
    [(r) => r.update.shownMs, (r) => r.update.confirmedMs],
  );
  byPhase(
    "db-bulk-insert",
    "writes",
    "1,000 inserts in one transaction",
    `1,000 new open issues at ${L} rows, sent in one request: until the newest 50 show them, and until confirmed`,
    ["shown", "confirmed"],
    [(r) => r.bulk.shownMs, (r) => r.bulk.confirmedMs],
  );
  byPhase(
    "db-many-queries",
    "live queries",
    "One row changes under many live queries",
    `An update at ${L} rows with live queries open (the newest issues of one author each), until every query showing the row is told`,
    QUERY_COUNTS.map((count) => `${number(count)} queries`),
    QUERY_COUNTS.map((count) => (r: CaseResult) => r.queries.find((q) => q.count === count)?.ms),
  );
  bar(
    "db-memory-query",
    "memory",
    "Heap per open live query",
    `Heap growth after opening ${number(QUERY_COUNTS.at(-1)!)} live queries over ${L} issues, divided by their count, after a full GC`,
    "KB",
    (r) => r.queries.find((q) => q.count === QUERY_COUNTS.at(-1))?.kbPerQuery,
    (v) => `${round(v, 2)} KB`,
  );
  bar(
    "db-changed-refs",
    "live queries",
    "Rows given a new object by one change",
    "Rows of the newest 50 open that are a different object once one of them changed and was confirmed. 1 is right.",
    "rows",
    (r) => r.update.changedRefs,
    (v) => `${v} ${v === 1 ? "row" : "rows"}`,
  );

  /* React */
  const reactValue = (lib: string, pick: (r: ReactResult) => number) => {
    const runs = react.samples[lib] ?? [];
    return runs.length ? summarize(runs.map(pick)) : undefined;
  };
  const reactEntries = (
    pick: (r: ReactResult) => number,
    label: (v: number) => string,
    detail?: (lib: string) => string,
  ) =>
    libs.flatMap((lib): Entry[] => {
      const result = reactValue(lib, pick);
      return result
        ? [
            {
              lib,
              value: round(result.value, 2),
              label: label(result.value),
              spread: result.spread,
              detail: detail?.(lib),
            },
          ]
        : [];
    });
  const rowRenders = (lib: string) => reactValue(lib, (r) => r.change.rowRenders)?.value;
  const changeEntries = reactEntries(
    (r) => r.change.ms,
    formatMs,
    (lib) => `${rowRenders(lib)} row ${rowRenders(lib) === 1 ? "render" : "renders"}`,
  );
  if (changeEntries.length > 1) {
    metrics.push({
      kind: "bar",
      id: "db-react-change",
      eyebrow: eyebrow("React"),
      title: `One row of ${number(reactRows)} changes`,
      subtitle: `A list of ${number(reactRows)} memoized rows from useLiveQuery, one title changed optimistically, until it is on screen`,
      unit: "ms",
      better: "lower",
      entries: changeEntries,
    });
  }
  const renderEntries = reactEntries(
    (r) => r.change.rowRenders,
    (v) => `${v} ${v === 1 ? "render" : "renders"}`,
  );
  if (renderEntries.length > 1) {
    metrics.push({
      kind: "bar",
      id: "db-react-renders",
      eyebrow: eyebrow("React"),
      title: "Rows rendered again for one change",
      subtitle: `Renders of the ${number(reactRows)} memoized rows after one title changed, until the server confirmed it`,
      unit: "renders",
      better: "lower",
      entries: renderEntries,
    });
  }

  const raw = {
    sizes,
    rounds,
    iterations: Number(process.env.DB_ITER ?? 5),
    reactRows,
    toldInCall,
    tanstackCopies: [...copies],
    bundleCopies: react.copies,
    results: Object.fromEntries(results),
    react: react.samples,
    failures,
  };

  if (check) {
    printCheck(libs, sizes, results, react.samples, toldInCall, [...copies], react.copies);
    if (failures.length) throw new Error(`db check failed: ${failures.join("; ")}`);
    log("✔ db check passed");
    return { metrics, raw };
  }
  if (failures.length) log(`✖ db: ${failures.length} failures: ${failures.join("; ")}`);
  return saveResult({ suite: "db", metrics, raw });
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* React                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

const pageOf: Record<DbLib, { entry: string; query: string }> = {
  "hyper-fetch-db": { entry: "hyper-fetch-db", query: "" },
  "tanstack-db": { entry: "tanstack-db", query: "" },
  "tanstack-db-indexed": { entry: "tanstack-db", query: "&indexed=1" },
};

const chrome = () => {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary");
  return found;
};

/** Bundles a page and returns the folders of `@tanstack/db` it took its files from: one, or none, is right */
const bundle = async (entry: string) => {
  mkdirSync(outDir, { recursive: true });
  const { metafile } = await build({
    entryPoints: [join(pagesDir, `${entry}.tsx`)],
    outfile: join(outDir, `${entry}.js`),
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    conditions: ["production"],
    plugins: [singleCopies],
    metafile: true,
    logLevel: "error",
  });
  writeFileSync(
    join(outDir, `${entry}.html`),
    `<!doctype html><html><head><meta charset="utf-8"><title>loading</title></head><body><div id="root"></div><script type="module" src="./${entry}.js"></script></body></html>`,
  );
  const copies = new Set(
    Object.keys(metafile.inputs).flatMap((input) => {
      const match = input.match(/^(.*\/@tanstack\/db)\/dist\//);
      return match ? [match[1]] : [];
    }),
  );
  return [...copies];
};

const runReactCase = async (libs: DbLib[], rounds: number, rows: number, failures: string[]) => {
  const samples: Record<string, ReactResult[]> = {};
  const copies: Record<string, string[]> = {};
  if (!libs.length) return { samples, copies };
  for (const entry of new Set(libs.map((lib) => pageOf[lib].entry))) {
    log(`db react bundle ${entry}`);
    copies[entry] = await bundle(entry);
    if (copies[entry].length > 1) {
      log(`✖ db react ${entry}: ${copies[entry].length} copies of @tanstack/db in the bundle`);
      failures.push(`${entry} bundle copies`);
    }
  }

  const server = await startServer(outDir);
  const browser = await puppeteer.launch({
    executablePath: chrome(),
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
    ],
  });
  const collect = async (page: Page) => {
    const cdp = await page.createCDPSession();
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.detach();
  };
  try {
    for (let i = 0; i < rounds; i += 1) {
      for (const lib of i % 2 ? [...libs].reverse() : libs) {
        log(`db react ${lib} ${i + 1}/${rounds}`);
        const page = await browser.newPage();
        page.on("pageerror", (error) => log(`page error: ${error}`));
        try {
          await page.goto(`${server.url}/static/${pageOf[lib].entry}.html?rows=${rows}${pageOf[lib].query}`);
          await page.waitForFunction(() => document.title === "ready");
          type Bench = { mount: () => Promise<ReactResult["mount"]>; change: () => Promise<ReactResult["change"]> };
          await collect(page);
          const mount = await page.evaluate(() => (window as unknown as { bench: Bench }).bench.mount());
          if (mount.rows !== rows) throw new Error(`mounted ${mount.rows} of ${rows} rows`);
          await collect(page);
          const change = await page.evaluate(() => (window as unknown as { bench: Bench }).bench.change());
          if (!change.confirmed) throw new Error("the server did not confirm the change");
          if (change.title !== change.expectedTitle || !change.text) throw new Error("the change is not on screen");
          if (change.rows !== rows) throw new Error(`the list has ${change.rows} rows after the change`);
          (samples[lib] ??= []).push({ mount, change });
        } catch (error) {
          log(`✖ db react ${lib}: ${String(error).split("\n")[0]}`);
          failures.push(`react ${lib}`);
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  return { samples, copies };
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Check mode                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

const printCheck = (
  libs: DbLib[],
  sizes: number[],
  results: Map<string, CaseResult[]>,
  react: Record<string, ReactResult[]>,
  toldInCall: Record<string, boolean>,
  nodeCopies: string[],
  bundleCopies: Record<string, string[]>,
) => {
  const ms = (v: number) => `${round(v, 3)} ms`;
  for (const size of sizes) {
    for (const lib of libs) {
      const r = results.get(`${lib}@${size}`)?.[0];
      if (!r) {
        log(`db check ${lib} ${size}: no result`);
        continue;
      }
      log(`\ndb check ${lib}, ${number(size)} rows`);
      log(`  load                 ${ms(r.load.ms)}, ${Math.round(r.load.bytesPerRow)} B per row`);
      log(`  first newest 50      ${ms(r.first50.ms)}   ids ${r.fingerprints["newest 50 open"]?.slice(0, 60)}…`);
      log(`  first all open       ${ms(r.firstAll.ms)}`);
      log(
        `  update shown         ${ms(r.update.shownMs)}, confirmed ${ms(r.update.confirmedMs)}, told in call ${r.update.toldInCall}`,
      );
      log(`  changed references   ${r.update.changedRefs}`);
      log(`  delete               ${ms(r.delete.ms)}, told in call ${r.delete.toldInCall}`);
      log(`  join first           ${ms(r.join.firstMs)}, author renamed ${ms(r.join.renameMs)}`);
      log(`  rollback             ${ms(r.rollback.ms)}   row ${r.fingerprints.rollback?.split("|")[1]}`);
      log(`  1000 inserts         shown ${ms(r.bulk.shownMs)}, confirmed ${ms(r.bulk.confirmedMs)}`);
      for (const q of r.queries) {
        log(
          `  ${String(q.count).padEnd(4)} live queries     ${ms(q.ms)}, ${round(q.kbPerQuery, 2)} KB each, ` +
            `${q.affected} showing the row, ${q.told} notifications`,
        );
      }
      const page = react[lib]?.[0];
      if (page) {
        log(
          `  react                mount ${ms(page.mount.ms)} (${page.mount.rows} rows), change ${ms(page.change.ms)}, ` +
            `${page.change.rowRenders} row renders, ${page.change.listRenders} list renders, on screen ${page.change.text}`,
        );
      }
    }
  }
  log(`\ndb check: subscribers told inside the write call ${JSON.stringify(toldInCall)}`);
  log(`db check: @tanstack/db in Node ${JSON.stringify(nodeCopies)}`);
  log(`db check: @tanstack/db in the bundles ${JSON.stringify(bundleCopies)}`);
};
