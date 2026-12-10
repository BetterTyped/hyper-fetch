import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const resultsDir = join(root, "results");
export const imagesDir = join(root, "images");

/* ------------------------------------------------------------------------------------------------------------------ */
/* Result format                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

export type Better = "lower" | "higher";

export type Entry = {
  /** Library id from `libraries.ts` */
  lib: string;
  value: number;
  /** Text printed next to the bar, defaults to the formatted value */
  label?: string;
  /** Smaller grey text under the library name */
  detail?: string;
  /** What this row runs with, when it differs from the library's usual tag: "with fetch", "fetch adapter" */
  tag?: string;
  /** Half of the range between the fastest and the slowest round, as a percentage of the value: 4 is "±4%" */
  spread?: number;
  /** `false` keeps the row in the results and the standings without drawing it */
  chart?: false;
  /**
   * `false` draws the row and keeps it in the results, but never as the best other library: not in the standings, not
   * in a chart's "faster than" callout. For a row that does a smaller job than the others, like SWR outside React.
   */
  compare?: false;
};

/** One bar chart */
export type BarMetric = {
  kind: "bar";
  id: string;
  eyebrow: string;
  title: string;
  subtitle?: string;
  unit: string;
  better: Better;
  entries: Entry[];
  note?: string;
};

/** Bars in groups: one row per library, one bar per group (for example per API size) */
export type GroupedMetric = {
  kind: "grouped";
  id: string;
  eyebrow: string;
  title: string;
  subtitle?: string;
  unit: string;
  better: Better;
  /** Names of the bars inside every row, e.g. "100 endpoints" */
  groups: string[];
  /** `values` and `labels` follow the order of `groups` */
  entries: { lib: string; values: number[]; labels: string[]; tag?: string; compare?: false }[];
  note?: string;
};

export type Metric = BarMetric | GroupedMetric;

export type SuiteResult = {
  suite: string;
  date: string;
  env: Env;
  metrics: Metric[];
  /** Raw numbers for anyone who wants to dig deeper */
  raw?: unknown;
};

export type Env = {
  node: string;
  cpu: string;
  cores: number;
  memoryGb: number;
  platform: string;
  /** 1 minute load average when the suite finished: above the core count, timings are not trustworthy */
  load: number;
  versions: Record<string, string>;
};

export const env = (): Env => ({
  node: process.version,
  cpu: cpus()[0]?.model ?? "unknown",
  cores: cpus().length,
  memoryGb: Math.round(totalmem() / 1024 ** 3),
  platform: `${process.platform} ${process.arch}`,
  load: Math.round(loadavg()[0] * 10) / 10,
  versions: versions(),
});

/** Installed versions of every library in the comparison */
export const versions = () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const out: Record<string, string> = {};
  for (const name of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]) {
    try {
      const file = join(root, "node_modules", name, "package.json");
      out[name] = JSON.parse(readFileSync(file, "utf8")).version;
    } catch {
      /* not installed */
    }
  }
  return out;
};

export const saveResult = (result: Omit<SuiteResult, "date" | "env">) => {
  mkdirSync(resultsDir, { recursive: true });
  const full: SuiteResult = { ...result, date: new Date().toISOString(), env: env() };
  writeFileSync(join(resultsDir, `${result.suite}.json`), `${JSON.stringify(full, null, 2)}\n`);
  return full;
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Statistics                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

export const median = (values: number[]) => percentile(values, 50);

export const percentile = (values: number[], p: number) => {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (p / 100) * (sorted.length - 1);
  const low = Math.floor(index);
  const high = Math.ceil(index);
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
};

export const round = (value: number, digits = 2) => Number(value.toFixed(digits));

/**
 * One number for a set of rounds, and how far a typical round was from it: the median absolute deviation, in percent.
 * A range would report the one round another program disturbed instead of how repeatable the measurement is.
 * The median is the default; `Math.min` and `Math.max` keep the best round where the noise can only make a result worse.
 */
export const summarize = (values: number[], reduce: (values: number[]) => number = median) => {
  const usable = values.filter((value) => Number.isFinite(value));
  const value = reduce(usable);
  const middle = median(usable);
  const spread =
    usable.length > 1 && value ? (median(usable.map((v) => Math.abs(v - middle))) / Math.abs(value)) * 100 : undefined;
  return { value, spread: spread === undefined ? undefined : round(spread, 1) };
};

/** "8.4 ms", "320 ms", "16.7 s" */
export const formatMs = (ms: number) => {
  if (ms >= 10_000) return `${round(ms / 1000, 1)} s`;
  if (ms >= 1000) return `${round(ms / 1000, 2)} s`;
  return `${round(ms, ms < 100 ? 1 : 0)} ms`;
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Processes                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

export type Server = {
  url: string;
  port: number;
  hits: () => Promise<number>;
  reset: () => Promise<void>;
  stop: () => void;
};

/** Starts the local server in its own process */
export const startServer = (staticDir?: string): Promise<Server> =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(root, "src/shared/server.ts"), "0", staticDir ?? ""],
      {
        cwd: root,
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const match = chunk.match(/READY (\d+)/);
      if (!match) return;
      const port = Number(match[1]);
      const url = `http://127.0.0.1:${port}`;
      resolvePromise({
        url,
        port,
        hits: async () => ((await (await fetch(`${url}/__hits`)).json()) as { hits: number }).hits,
        reset: async () => {
          await fetch(`${url}/__reset`);
        },
        stop: () => child.kill(),
      });
    });
    child.on("error", reject);
  });

/**
 * Runs a TypeScript file in a fresh Node process and returns what it printed after `RESULT `. A fresh process per
 * library keeps JIT state, heap and globals from leaking between libraries.
 */
export const runChild = <T>(file: string, args: string[] = [], nodeArgs: string[] = []): Promise<T> =>
  new Promise((resolvePromise, reject) => {
    /* One copy of axios and graphql for every library, as in an app: see single-copies.hook.mjs */
    const singleCopies = join(root, "src/shared/single-copies.register.mjs");
    const child = spawn(process.execPath, [...nodeArgs, "--import", singleCopies, "--import", "tsx", file, ...args], {
      cwd: root,
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, NODE_ENV: "production" },
    });
    let out = "";
    /* A library that never settles must not stall the whole run */
    const timer = setTimeout(() => child.kill("SIGKILL"), Number(process.env.CHILD_TIMEOUT ?? 600_000));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = out.split("\n").find((l) => l.startsWith("RESULT "));
      if (code !== 0 || !line) {
        reject(new Error(`${file} ${args.join(" ")} exited with ${code}\n${out.slice(-2000)}`));
        return;
      }
      resolvePromise(JSON.parse(line.slice("RESULT ".length)) as T);
    });
  });

/**
 * Called by a child process to hand its result back. Exits right after: some libraries keep timers alive (cache
 * garbage collection), which would hold the process open for minutes.
 */
export const report = (value: unknown) => {
  process.stdout.write(`RESULT ${JSON.stringify(value)}\n`, () => process.exit(0));
};

export const log = (...parts: unknown[]) => {
  process.stderr.write(`${parts.join(" ")}\n`);
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Forces a full garbage collection. Needs `--expose-gc`. */
export const gc = async () => {
  const collect = (globalThis as { gc?: () => void }).gc;
  if (!collect) throw new Error("Run with --expose-gc");
  for (let i = 0; i < 4; i += 1) {
    collect();
    // Let FinalizationRegistry callbacks and weak refs settle between passes
    await sleep(5);
  }
};
