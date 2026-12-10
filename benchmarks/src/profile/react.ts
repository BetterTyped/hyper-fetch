import { build } from "esbuild";
/**
 * CPU profile of the React benchmark page in Chrome: which functions a library spends its time in while 1000
 * components mount, come back to a cached screen, refetch, get data pushed into the cache and unmount. The page is
 * bundled unminified so the names are readable.
 *
 *   pnpm exec tsx src/profile/react.ts                         # hyper-fetch, distinct mount
 *   pnpm exec tsx src/profile/react.ts hyper-fetch unmount 40  # library, scenario, top functions
 *
 * Scenarios: shared, distinct, remount, refetch, cacheWrite, unmount. Each is prepared the way the `react` suite
 * reaches it, and only the scenario itself runs under the profiler.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import puppeteer from "puppeteer-core";

import { singleCopies } from "../shared/esbuild";
import { root, startServer } from "../shared/harness";
import { type Profile, printProfile } from "./summary";

const [lib = "hyper-fetch", scenario = "distinct", topArg = "30"] = process.argv.slice(2);
const count = Number(process.env.REACT_N ?? 1000);
const outDir = join(root, ".generated/profiles/react");
mkdirSync(outDir, { recursive: true });

await build({
  // PAGE profiles a page of your own, named `lib` in the output
  entryPoints: [process.env.PAGE ? resolve(process.env.PAGE) : join(root, "src/suites/react/page/libs", `${lib}.tsx`)],
  outfile: join(outDir, `${lib}.js`),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  conditions: ["production"],
  plugins: [singleCopies],
  logLevel: "error",
});
writeFileSync(
  join(outDir, `${lib}.html`),
  `<!doctype html><html><head><meta charset="utf-8"><title>loading</title></head><body><div id="root"></div><script type="module" src="./${lib}.js"></script></body></html>`,
);

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
if (!executablePath) throw new Error("Set CHROME_PATH to a Chrome or Chromium binary");

/* esbuild marks where every module starts in an unminified bundle, which gives each line of it a package */
const packageOf = (path: string) => {
  if (path.startsWith("src/")) return "benchmark page";
  const hyperFetch = path.match(/packages\/([^/]+)\/dist/);
  if (hyperFetch) return `@hyper-fetch/${hyperFetch[1].replace(/^adapter-/, "")}`;
  return path
    .split("node_modules/")
    .at(-1)!
    .split("/")
    .slice(0, path.includes("node_modules/@") ? 2 : 1)
    .join("/");
};
const markers = readFileSync(join(outDir, `${lib}.js`), "utf8")
  .split("\n")
  .flatMap((text, index) =>
    /^\/\/ \S+\.(m?js|tsx?)$/.test(text) ? [{ line: index + 1, name: packageOf(text.slice(3)) }] : [],
  );
const fileOf = (url: string, line: number) =>
  url.endsWith(`${lib}.js`) ? markers.findLast((marker) => marker.line <= line)?.name : undefined;

type Bench = Record<string, (...args: number[]) => Promise<{ ms: number } | null>>;

const server = await startServer(outDir);
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-extensions"],
});
try {
  const page = await browser.newPage();
  await page.goto(`${server.url}/static/${lib}.html`);
  await page.waitForFunction(() => document.title === "ready");
  const run = (method: string, ...args: number[]) =>
    page.evaluate((m, a) => (window as unknown as { bench: Bench }).bench[m](...a), method, args);

  /* Everything a scenario needs to exist first runs before the profiler starts */
  const isMount = scenario === "shared" || scenario === "distinct";
  if (scenario === "cacheWrite") await run("shared", count);
  else if (!isMount) await run("distinct", count);
  /* Coming back to a cached screen: the same components mount again with their data in the cache */
  if (scenario === "remount") await run("unmount");
  const profiled = scenario === "remount" ? "distinct" : scenario;
  const args = profiled === "shared" || profiled === "distinct" ? [count] : profiled === "cacheWrite" ? [1] : [];

  const cdp = await page.createCDPSession();
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  await cdp.send("Profiler.start");
  const timing = await run(profiled, ...args);
  const { profile } = await cdp.send("Profiler.stop");

  console.log(`${lib} ${scenario}: ${timing?.ms.toFixed(1)} ms for ${count} components (under the profiler)`);
  /* The library is everything in the bundle which is not React, the scheduler or the page of the benchmark */
  const isLibrary = (group: string) =>
    group.startsWith("@") || !["react", "react-dom", "scheduler", "benchmark page", "(native)"].includes(group);
  printProfile(profile as unknown as Profile, Number(topArg), fileOf, (group) => isLibrary(group));
  const file = join(outDir, `${lib}-${scenario}.cpuprofile`);
  writeFileSync(file, JSON.stringify(profile));
  console.log(`\nProfile: ${file}`);
} finally {
  await browser.close();
  server.stop();
}
process.exit(0);
