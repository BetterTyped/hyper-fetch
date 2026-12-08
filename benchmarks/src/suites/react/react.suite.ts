import { build } from "esbuild";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";

import { singleCopies } from "../../shared/esbuild";
import {
  type Entry,
  type Metric,
  formatMs,
  log,
  root,
  round,
  saveResult,
  startServer,
  summarize,
} from "../../shared/harness";

/**
 * Hooks are compared inside their own kind: the same transport, the same payload and the same job on every row.
 * Every library sends its requests with `fetch`, which the page answers from memory.
 */
const categories = [
  { id: "rest", name: "React hooks · REST", libs: ["hyper-fetch", "tanstack-query", "swr", "rtk-query"] },
  { id: "graphql", name: "React hooks · GraphQL", libs: ["hyper-fetch-graphql", "apollo", "urql"] },
];

export const reactLibs = categories.flatMap((category) => category.libs);

const outDir = join(root, ".generated/react");

const bundle = async (lib: string) => {
  mkdirSync(outDir, { recursive: true });
  await build({
    entryPoints: [join(root, "src/suites/react/page/libs", `${lib}.tsx`)],
    outfile: join(outDir, `${lib}.js`),
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    /* Production builds of libraries that ship dev and prod variants (Apollo), as Vite and webpack pick them */
    conditions: ["production"],
    plugins: [singleCopies],
    logLevel: "error",
  });
  writeFileSync(
    join(outDir, `${lib}.html`),
    `<!doctype html><html><head><meta charset="utf-8"><title>loading</title></head><body><div id="root"></div><script type="module" src="./${lib}.js"></script></body></html>`,
  );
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

type Timing = { ms: number; calls?: number; rendersPerComponent?: number } | null;
type Bench = Record<string, (...args: number[]) => Promise<Timing>>;

const failures: string[] = [];

/** 6000 mounts: 85 bytes a mount, far above what a collection leaves behind by chance */
const LEAK_LIMIT_KB = 512;

/** A scenario that fails or times out is logged and left out of its chart, instead of aborting the suite */
const call = async (page: Page, method: string, ...args: number[]): Promise<Timing> => {
  try {
    return (await page.evaluate(
      (m, a) => (window as unknown as { bench: Bench }).bench[m](...a),
      method,
      args,
    )) as Timing;
  } catch (error) {
    const label = `${new URL(page.url()).pathname.split("/").pop()} ${method}`;
    log(`✖ ${label}: ${String(error).split("\n")[0]}`);
    failures.push(label);
    return null;
  }
};

/**
 * A phase is timed once per page, so a collection that the phases before it made due would be charged to this one, and
 * a library that allocates less in one phase would look slower in the next. Every timed phase starts from a collected
 * heap instead, and pays only for what it allocates itself.
 */
const timePhase = async (page: Page, method: string, ...args: number[]): Promise<Timing> => {
  const cdp = await page.createCDPSession();
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.detach();
  return call(page, method, ...args);
};

const open = async (browser: Browser, url: string) => {
  const page = await browser.newPage();
  page.on("pageerror", (error) => log(`page error: ${error}`));
  await page.goto(url);
  await page.waitForFunction(() => document.title === "ready");
  return page;
};

export const runReact = async (filter: string[] = []) => {
  const libs = reactLibs.filter((id) => !filter.length || filter.includes(id));
  const count = Number(process.env.REACT_N ?? 1000);
  const reps = Number(process.env.ROUNDS ?? 3) * 2 + 1;

  for (const lib of libs) {
    log(`react bundle ${lib}`);
    await bundle(lib);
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
  const samples: Record<string, Record<string, Timing[]>> = {};
  const memory: Record<string, [number, number][]> = {};

  try {
    for (let rep = 0; rep < reps; rep += 1) {
      const order = rep % 2 ? [...libs].reverse() : libs;
      for (const lib of order) {
        log(`react ${lib} ${rep + 1}/${reps}`);
        const url = `${server.url}/static/${lib}.html`;
        const add = (name: string, value: Timing) => {
          ((samples[lib] ??= {})[name] ??= []).push(value);
        };

        let page = await open(browser, url);
        add("shared", await timePhase(page, "shared", count));
        add("refetchShared", await timePhase(page, "refetch"));
        add("cacheWrite", await timePhase(page, "cacheWrite", 1));
        add("unmount", await timePhase(page, "unmount"));
        await page.close();

        page = await open(browser, url);
        add("distinct", await timePhase(page, "distinct", count));
        add("refetchDistinct", await timePhase(page, "refetch"));
        await call(page, "unmount");
        add("remount", await timePhase(page, "distinct", count));
        await page.close();
      }
    }

    /* Mount and unmount the same 500 components 15 times: the heap should stop growing after the first cycle */
    for (const lib of libs) {
      log(`react memory ${lib}`);
      const page = await open(browser, `${server.url}/static/${lib}.html`);
      const cdp = await page.createCDPSession();
      const heap = async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.send("HeapProfiler.collectGarbage");
        return (await cdp.send("Runtime.getHeapUsage")).usedSize / 1024 / 1024;
      };
      const base = await heap();
      const points: [number, number][] = [[0, 0]];
      for (let cycle = 1; cycle <= 15; cycle += 1) {
        await call(page, "distinct", 500);
        await call(page, "unmount");
        points.push([cycle, round((await heap()) - base, 3)]);
      }
      memory[lib] = points;
      await page.close();
    }
  } finally {
    await browser.close();
    server.stop();
  }

  type Key = "ms" | "calls" | "rendersPerComponent";
  const value = (lib: string, name: string, key: Key = "ms") => {
    const runs = (samples[lib]?.[name] ?? []).filter((t): t is NonNullable<Timing> => t !== null);
    return runs.length ? summarize(runs.map((t) => t[key] ?? Number.NaN)) : undefined;
  };
  const entries = (ids: string[], name: string, key: Key) =>
    ids.flatMap((lib): Entry[] => {
      const result = value(lib, name, key);
      if (!result) return [];
      const renders = value(lib, name, "rendersPerComponent")?.value;
      const requests = round(result.value, 0);
      return [
        {
          lib,
          value: round(result.value, 2),
          label:
            key === "ms"
              ? formatMs(result.value)
              : key === "calls"
                ? `${requests} ${requests === 1 ? "request" : "requests"}`
                : `${round(result.value, 2)}`,
          detail:
            key === "ms" && renders !== undefined && Number.isFinite(renders)
              ? `${round(renders, 2)} ${round(renders, 2) === 1 ? "render" : "renders"}`
              : undefined,
          spread: key === "ms" ? result.spread : undefined,
        },
      ];
    });

  const metrics: Metric[] = [];
  /* Counts do not depend on the transport, so these two charts hold both kinds */
  const counted: [string, string, string, string, Key][] = [
    [
      "react-requests-shared",
      `Requests for ${count} components`,
      `Requests sent when ${count} components that read the same user mount together`,
      "shared",
      "calls",
    ],
    [
      "react-renders",
      "Renders per component",
      `Renders per component from mount until its data shows, ${count} different users`,
      "distinct",
      "rendersPerComponent",
    ],
  ];
  for (const [id, title, subtitle, name, key] of counted) {
    metrics.push({
      kind: "bar",
      id,
      eyebrow: "React hooks",
      title,
      subtitle,
      unit: key === "calls" ? "requests" : "renders",
      better: "lower",
      entries: entries(libs, name, key),
    });
  }

  const timed: [string, string, string, string][] = [
    [
      "react-mount-shared",
      `${count} components, one resource`,
      `Mounting ${count} components that read the same user, until all of them show it`,
      "shared",
    ],
    [
      "react-mount-distinct",
      `${count} components, ${count} resources`,
      `Mounting ${count} components that each read a different user, until all show their data`,
      "distinct",
    ],
    [
      "react-remount",
      "Coming back to a cached screen",
      `Remounting ${count} components whose data is already cached, until all show it`,
      "remount",
    ],
    [
      "react-refetch-shared",
      `Refetching ${count} subscribers`,
      `Invalidate a user read by ${count} components, until all show the new version`,
      "refetchShared",
    ],
    [
      "react-refetch-distinct",
      `Refetching ${count} queries`,
      `Invalidate ${count} different users on screen, until all show the new version`,
      "refetchDistinct",
    ],
    [
      "react-cache-write",
      "Pushing new data to the screen",
      `Write a user into the cache by hand, until ${count} components show it, as a websocket push does`,
      "cacheWrite",
    ],
    [
      "react-unmount",
      `Unmounting ${count} components`,
      `Time to unmount ${count} components and clean up their subscriptions`,
      "unmount",
    ],
  ];
  for (const category of categories) {
    const ids = category.libs.filter((lib) => libs.includes(lib));
    for (const [id, title, subtitle, name] of timed) {
      const rows = entries(ids, name, "ms");
      if (rows.length > 1) {
        metrics.push({
          kind: "bar",
          id: `${id}-${category.id}`,
          eyebrow: category.name,
          title,
          subtitle,
          unit: "ms",
          better: "lower",
          entries: rows,
        });
      }
    }
  }

  /*
   * A check, not a chart: over 60 cycles every library levels off, and what is left between cycle 3 and 15 is tens of
   * KB that would only rank noise. A library passes under `LEAK_LIMIT_KB` and fails the suite above it.
   */
  const leak = libs
    .filter((lib) => (memory[lib]?.length ?? 0) > 15)
    .map((lib) => {
      const kb = round((memory[lib][15][1] - memory[lib][3][1]) * 1024, 0);
      const passed = kb < LEAK_LIMIT_KB;
      log(`react leak ${lib}: ${kb} KB over 12 remounts of 500 components, ${passed ? "passes" : "FAILS"}`);
      if (!passed) failures.push(`leak ${lib}: ${kb} KB`);
      return { lib, kb, passed };
    });

  return saveResult({ suite: "react", metrics, raw: { samples, memory, leak, failures: [...new Set(failures)] } });
};
