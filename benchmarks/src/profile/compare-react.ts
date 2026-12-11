/**
 * Times two builds of the hooks against each other in one browser, taking turns, so both run under the same machine
 * load. It is `compare.ts` for `@hyper-fetch/react`: the page and the phases of the `react` suite, for HyperFetch only.
 *
 *   cp -R ../packages/core/dist /tmp/core-before      # before the change
 *   cp -R ../packages/react/dist /tmp/react-before
 *   pnpm exec nx run-many -t build -p core,react      # after it, from the repo root
 *   pnpm exec tsx src/profile/compare-react.ts /tmp/core-before /tmp/react-before
 *
 * Each row is the median of the rounds. The last column is how much faster the current build is (above 1.00) or
 * slower (below): the median of the ratio of each round, because the two builds of a round run right after each
 * other, while the load can change a lot from round to round.
 */
import { type Plugin, build } from "esbuild";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer-core";

import { singleCopies } from "../shared/esbuild";
import { root, startServer } from "../shared/harness";

const [otherCore, otherReact] = process.argv.slice(2);
if (!otherCore || !otherReact) {
  throw new Error("Usage: tsx src/profile/compare-react.ts <dist of another core build> <dist of another react build>");
}

const ROUNDS = Number(process.env.ROUNDS ?? 15);
const count = Number(process.env.REACT_N ?? 1000);
const outDir = join(root, ".generated/profiles/compare-react");
mkdirSync(outDir, { recursive: true });

/** Points the page at the other builds of the two packages. Everything else is bundled the same way. */
const otherBuilds: Plugin = {
  name: "other-builds",
  setup(setup) {
    setup.onResolve({ filter: /^@hyper-fetch\/(core|react)$/ }, (args) => ({
      path: resolve(args.path.endsWith("core") ? otherCore : otherReact, "index.mjs"),
    }));
  },
};

const defaultPage = join(root, "src/suites/react/page/libs/hyper-fetch.tsx");
const pages: Record<string, string> = {
  other: resolve(process.env.OTHER_PAGE ?? defaultPage),
  current: resolve(process.env.CURRENT_PAGE ?? defaultPage),
};

const bundle = async (name: string, plugins: Plugin[]) => {
  await build({
    entryPoints: [pages[name]],
    outfile: join(outDir, `${name}.js`),
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    conditions: ["production"],
    plugins,
    logLevel: "error",
  });
  writeFileSync(
    join(outDir, `${name}.html`),
    `<!doctype html><html><head><meta charset="utf-8"><title>loading</title></head><body><div id="root"></div><script type="module" src="./${name}.js"></script></body></html>`,
  );
};
await bundle("other", [otherBuilds, singleCopies]);
await bundle("current", [singleCopies]);

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
if (!executablePath) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary");

type Timing = { ms: number; calls?: number; rendersPerComponent?: number } | null;
type Bench = Record<string, (...args: number[]) => Promise<Timing>>;

const call = (page: Page, method: string, ...args: number[]) =>
  page.evaluate((m, a) => (window as unknown as { bench: Bench }).bench[m](...a), method, args);

/** Every timed phase starts from a collected heap, as in the suite, so it pays only for what it allocates itself */
const time = async (page: Page, method: string, ...args: number[]) => {
  const cdp = await page.createCDPSession();
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.detach();
  const timing = await call(page, method, ...args);
  if (!timing) throw new Error(`${method} returned nothing`);
  return timing;
};

const open = async (browser: Browser, url: string) => {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.log(`page error: ${error}`));
  await page.goto(url);
  await page.waitForFunction(() => document.title === "ready");
  return page;
};

const phases = [
  "mount, one user",
  "refetch, one user",
  "push into the cache",
  "unmount",
  "mount, 1000 users",
  "refetch, 1000 users",
  "back to a cached screen",
] as const;
type Phase = (typeof phases)[number];
type Sample = Record<Phase, number> & { renders: number; calls: number; refetchRenders: number; pushRenders: number };

/** The phases in the order the suite runs them: two pages per build, a fresh one for each kind of mount */
const runBuild = async (browser: Browser, url: string): Promise<Sample> => {
  let page = await open(browser, url);
  const shared = await time(page, "shared", count);
  const refetchShared = await time(page, "refetch");
  const cacheWrite = await time(page, "cacheWrite", 1);
  const unmount = await time(page, "unmount");
  await page.close();

  page = await open(browser, url);
  const distinct = await time(page, "distinct", count);
  const refetchDistinct = await time(page, "refetch");
  await call(page, "unmount");
  const remount = await time(page, "distinct", count);
  await page.close();

  return {
    "mount, one user": shared.ms,
    "refetch, one user": refetchShared.ms,
    "push into the cache": cacheWrite.ms,
    unmount: unmount.ms,
    "mount, 1000 users": distinct.ms,
    "refetch, 1000 users": refetchDistinct.ms,
    "back to a cached screen": remount.ms,
    renders: shared.rendersPerComponent ?? 0,
    calls: shared.calls ?? 0,
    refetchRenders: refetchShared.rendersPerComponent ?? 0,
    pushRenders: cacheWrite.rendersPerComponent ?? 0,
  };
};

const server = await startServer(outDir);
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-extensions",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ],
});

try {
  const urls = [`${server.url}/static/other.html`, `${server.url}/static/current.html`];
  const samples: Sample[][] = [[], []];
  for (let warmup = 0; warmup < 2; warmup += 1) await runBuild(browser, urls[warmup % 2]);
  for (let round = 0; round < ROUNDS; round += 1) {
    /* The build that goes first changes every round */
    const first = round % 2;
    samples[first].push(await runBuild(browser, urls[first]));
    samples[1 - first].push(await runBuild(browser, urls[1 - first]));
  }

  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(`${count} components, median of ${ROUNDS} rounds, the two builds taking turns:\n`);
  console.log(`  ${"".padEnd(26)}${"other".padStart(10)}${"current".padStart(10)}${"faster".padStart(9)}`);
  for (const phase of phases) {
    const [before, after] = samples.map((build) => median(build.map((sample) => sample[phase])));
    const faster = median(samples[0].map((sample, round) => sample[phase] / samples[1][round][phase]));
    const cell = (value: number) => `${value.toFixed(2)} ms`.padStart(10);
    console.log(`  ${phase.padEnd(26)}${cell(before)}${cell(after)}${`${faster.toFixed(2)}×`.padStart(9)}`);
  }
  const facts = (build: Sample[]) =>
    `${build[0].renders} renders per component, ${build[0].calls} requests, ` +
    `${build[0].refetchRenders} on a refetch, ${build[0].pushRenders} on a cache push`;
  console.log(`\n  mount, one user: other ${facts(samples[0])}; current ${facts(samples[1])}`);
} finally {
  await browser.close();
  server.stop();
}
process.exit(0);
