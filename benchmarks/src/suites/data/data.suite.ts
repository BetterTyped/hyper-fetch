import { join } from "node:path";

import {
  type Entry,
  type Metric,
  formatMs,
  log,
  median,
  root,
  round,
  runChild,
  saveResult,
  startServer,
  summarize,
} from "../../shared/harness";
import { httpClients } from "../runtime/clients";
import { categories } from "./categories";

const dataChild = join(root, "src/suites/data/data.child.ts");
const leakChild = join(root, "src/suites/data/leak.child.ts");
const GC = ["--expose-gc"];

type Timed = { lib: string; mean: number };
type Leak = { lib: string; points: [number, number][] };
type LeakCheck = { lib: string; kb: number; passed: boolean };

/** 50 bytes a request: far above what a collection leaves behind by chance, far below one leaked response */
const LEAK_LIMIT_KB = 1024;

/**
 * Rows that do a smaller job than the others in these charts. SWR keeps its retries, deduplication and revalidation in
 * `useSWR`, so outside React it is its cache around `fetch`: drawn with that said under its name, and never the best
 * other library HyperFetch is measured against. In the React suite it is a full competitor.
 */
const smallerJob: Record<string, Pick<Entry, "detail" | "compare">> = {
  swr: { detail: "cache and fetch, no request pipeline", compare: false },
};
const marked = (entry: Entry): Entry => ({ ...entry, ...smallerJob[entry.lib] });

/** Growth once the client is warm: heap at request 25 000 minus heap at request 5000 */
const growth = (points: [number, number][]) => (points.at(-1)![1] - points[5][1]) * 1024;

/**
 * Data layers outside React: the cost of a request, deduplication, cache reads and writes, and memory.
 * Every measurement runs in a fresh process, `ROUNDS` times, with the libraries of a chart taking turns in alternating
 * order; the median is kept.
 */
export const runData = async (filter: string[] = []) => {
  const rounds = Number(process.env.ROUNDS ?? 3);
  const wanted = (id: string) => !filter.length || filter.includes(id);
  const only = (ids: string[]) => ids.filter(wanted);
  const server = await startServer();

  const failures: string[] = [];
  /*
   * The rows of one chart take turns, round by round and in alternating order: a busy minute of the machine then lands
   * on every row, where rounds run back to back would put it on one. A library that fails is left out of that chart and
   * listed in `raw.failures`, instead of aborting the suite.
   */
  const repeat = async <T>(scenario: string, ids: string[], run: (id: string) => Promise<T>) => {
    const out = new Map<string, T[]>(ids.map((id) => [id, []]));
    const failed = new Set<string>();
    for (let i = 0; i < rounds; i += 1) {
      for (const id of i % 2 ? [...ids].reverse() : ids) {
        if (failed.has(id)) continue;
        log(`data ${scenario} ${id} ${i + 1}/${rounds}`);
        try {
          out.get(id)!.push(await run(id));
        } catch (error) {
          log(`✖ ${scenario} ${id}: ${String(error).slice(0, 800)}`);
          failures.push(`${scenario} ${id}`);
          failed.add(id);
          out.set(id, []);
        }
      }
    }
    return out;
  };

  const raw: Record<string, unknown> = {};
  const metrics: Metric[] = [];
  /* tinybench reports a mean in milliseconds */
  const us = (lib: string, means: number[]): Entry => {
    const { value, spread } = summarize(means.map((ms) => ms * 1000));
    return marked({ lib, value: round(value, 2), label: `${round(value, 2)} µs`, spread });
  };
  /*
   * A check, not a chart: run for 100 000 requests, every library here levels off, and what is left between request
   * 5000 and 25 000 is a few hundred KB that changes order from run to run. Ranking it would rank noise, so a library
   * passes under `LEAK_LIMIT_KB` and fails the suite above it. The heap of an idle process moves by tens of KB between
   * two collections, so the median of the runs is judged.
   */
  const leaked = async (kind: "client" | "store", libs: string[]): Promise<LeakCheck[]> => {
    const all = await repeat("leak", libs, (lib) => runChild<Leak>(leakChild, [kind, lib, server.url], GC));
    const checks: LeakCheck[] = [];
    for (const [lib, runs] of all) {
      if (!runs.length) continue;
      const kb = round(median(runs.map((run) => growth(run.points))), 0);
      const passed = kb < LEAK_LIMIT_KB;
      log(`data leak ${lib}: ${kb} KB over 20 000 requests, ${passed ? "passes" : "FAILS"}`);
      if (!passed) failures.push(`leak ${lib}: ${kb} KB`);
      checks.push({ lib, kb, passed });
    }
    return checks;
  };

  try {
    const dedupRequests: Entry[] = [];

    for (const category of categories) {
      const bar = (id: string, eyebrow: string, title: string, subtitle: string, unit: string, entries: Entry[]) => {
        if (entries.length) {
          metrics.push({
            kind: "bar",
            id: `${id}-${category.id}`,
            eyebrow: `${category.name} · ${eyebrow}`,
            title,
            subtitle,
            unit,
            better: "lower",
            entries,
          });
        }
      };
      const timed = async (scenario: string, libs: string[]) => {
        const entries: Entry[] = [];
        const all = await repeat(scenario, only(libs), (lib) =>
          runChild<Timed>(dataChild, [lib, scenario, server.url], GC),
        );
        for (const [lib, runs] of all) {
          if (runs.length)
            entries.push(
              us(
                lib,
                runs.map((r) => r.mean),
              ),
            );
        }
        raw[`${scenario}-${category.id}`] = entries;
        return entries;
      };

      /* One request */
      bar(
        "data-request",
        "requests",
        "Cost of one request",
        "One read that reaches the server and lands in the cache, with fetch answering from memory",
        "µs",
        await timed("request", category.libs),
      );

      /* Many different requests at once */
      const burst: Entry[] = [];
      const bursts = await repeat("burst", only(category.libs), (lib) =>
        runChild<{ samples: number[] }>(dataChild, [lib, "burst", server.url], GC),
      );
      for (const [lib, runs] of bursts) {
        if (!runs.length) continue;
        const { value, spread } = summarize(runs.map((r) => median(r.samples)));
        burst.push(marked({ lib, value: round(value, 2), label: formatMs(value), spread }));
      }
      raw[`burst-${category.id}`] = burst;
      bar(
        "data-burst",
        "requests",
        "200 different requests at once",
        "Time to settle 200 parallel reads of 200 different users, with fetch answering from memory",
        "ms",
        burst,
      );

      /* Deduplication */
      const dedupTime: Entry[] = [];
      const dedups = await repeat("dedup", only(category.libs), (lib) =>
        runChild<{ samples: { ms: number; requests: number }[] }>(dataChild, [lib, "dedup", server.url], GC),
      );
      for (const [lib, runs] of dedups) {
        if (!runs.length) continue;
        const samples = runs.flatMap((r) => r.samples);
        const requests = summarize(samples.map((s) => s.requests)).value;
        const time = summarize(samples.map((s) => s.ms));
        dedupRequests.push(
          marked({
            lib,
            value: requests,
            label: `${requests.toLocaleString("en-US")} ${requests === 1 ? "request" : "requests"}`,
          }),
        );
        dedupTime.push(marked({ lib, value: round(time.value, 1), label: formatMs(time.value), spread: time.spread }));
      }
      raw[`dedup-${category.id}`] = dedupTime;
      bar(
        "data-dedup-time",
        "deduplication",
        "Time to answer 1000 identical reads",
        "1000 callers ask for the same user in the same tick, until every caller has the data",
        "ms",
        dedupTime,
      );

      /* Cache reads and writes */
      bar(
        "data-cache-read",
        "cache",
        "Reading data that is already cached",
        "One cache-first read of a user that is in the cache. A read that reaches the server fails the run.",
        "µs",
        await timed("cache-read", category.libs),
      );
      bar(
        "data-cache-write",
        "cache",
        "Writing a response into the cache",
        "One user put into the cache by hand, as a websocket push does",
        "µs",
        await timed("cache-write", category.writable),
      );

      /* Memory per cached entry */
      const retained: Entry[] = [];
      const kept = await repeat("retained", only(category.libs), (lib) =>
        runChild<{ bytesPerEntry: number }>(dataChild, [lib, "retained", server.url], GC),
      );
      for (const [lib, runs] of kept) {
        if (!runs.length) continue;
        const { value, spread } = summarize(runs.map((r) => r.bytesPerEntry / 1024));
        retained.push(marked({ lib, value: round(value, 2), label: `${round(value, 2)} KB`, spread }));
      }
      raw[`retained-${category.id}`] = retained;
      bar(
        "memory-per-entry",
        "memory",
        "Heap kept per cached response",
        "Heap growth after reading 5000 different users, divided by 5000, after a full GC",
        "KB",
        retained,
      );

      /* Footprint: everything a library loads counts, so the rows are whole stacks */
      const footprint: Entry[] = [];
      const stacks = category.stacks.filter((r) => wanted(r.store) || wanted(r.lib));
      const loaded = await repeat(
        "footprint",
        stacks.map((r) => r.store),
        (store) => runChild<{ bytes: number }>(dataChild, [store, "footprint", server.url], GC),
      );
      for (const row of stacks) {
        const runs = loaded.get(row.store) ?? [];
        if (!runs.length) continue;
        const { value, spread } = summarize(runs.map((r) => r.bytes / 1024 / 1024));
        footprint.push(
          marked({ lib: row.lib, tag: row.tag, value: round(value, 2), label: `${round(value, 2)} MB`, spread }),
        );
      }
      raw[`footprint-${category.id}`] = footprint;
      bar(
        "memory-footprint",
        "memory",
        "Heap used once the library is loaded",
        "Heap after importing the library and creating its client, before the first request",
        "MB",
        footprint,
      );

      /* Leaks: the cache holds the 1000 users the requests cycle through, and nothing else may pile up */
      raw[`leak-${category.id}`] = await leaked("store", only(category.libs));
    }

    /* How many requests reach the server does not depend on the transport, so this one chart holds both kinds */
    raw.dedupRequests = dedupRequests;
    if (dedupRequests.length) {
      metrics.unshift({
        kind: "bar",
        id: "data-dedup-requests",
        eyebrow: "Deduplication",
        title: "1000 reads of one resource at once",
        subtitle: "Requests that reached the server when 1000 callers ask for the same user in the same tick",
        unit: "requests",
        better: "lower",
        entries: dedupRequests,
      });
    }

    /* The same check for the HTTP clients: none of them keeps a cache, so the heap has nothing to hold on to */
    raw.leakHttp = await leaked("client", only(Object.keys(httpClients)));
  } finally {
    server.stop();
  }

  raw.failures = failures;
  return saveResult({ suite: "data", metrics, raw });
};
