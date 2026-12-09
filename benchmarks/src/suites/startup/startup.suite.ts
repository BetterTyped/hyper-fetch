import { join } from "node:path";

import { type BarMetric, log, root, round, runChild, saveResult, startServer, summarize } from "../../shared/harness";
import { categories } from "../data/categories";

type Sample = { loadMs: number; firstRequestMs: number };

/**
 * Cold start: what a CLI, a serverless function or a test file pays before its first response.
 * Loading a library costs what everything in it costs, so the rows are whole stacks, as in the size charts.
 * Every sample is a fresh Node process; the median of `ROUNDS * 5` processes is kept.
 */
export const runStartup = async (filter: string[] = []) => {
  const samples = Number(process.env.ROUNDS ?? 3) * 5;
  const wanted = (id: string) => !filter.length || filter.includes(id);
  const rows = categories.flatMap((category) => category.stacks.filter((r) => wanted(r.store) || wanted(r.lib)));
  const server = await startServer();
  const results: Record<string, Sample[]> = {};
  try {
    for (let i = 0; i < samples; i += 1) {
      for (const row of i % 2 ? [...rows].reverse() : rows) {
        log(`startup ${row.store} ${i + 1}/${samples}`);
        (results[row.store] ??= []).push(
          await runChild(join(root, "src/suites/startup/startup.child.ts"), [row.store, server.url]),
        );
      }
    }
  } finally {
    server.stop();
  }

  const metrics: BarMetric[] = [];
  for (const category of categories) {
    const entries = (read: (sample: Sample) => number) =>
      category.stacks
        .filter((row) => results[row.store]?.length)
        .map((row) => {
          const { value, spread } = summarize(results[row.store].map(read));
          return { lib: row.lib, tag: row.tag, value: round(value, 1), label: `${round(value, 1)} ms`, spread };
        });
    if (!entries((s) => s.loadMs).length) continue;
    metrics.push(
      {
        kind: "bar",
        id: `startup-load-${category.id}`,
        eyebrow: `${category.name} · cold start`,
        title: "Import and set up the client",
        subtitle: "Time to load the library and create its client in a fresh Node process",
        unit: "ms",
        better: "lower",
        entries: entries((s) => s.loadMs),
      },
      {
        kind: "bar",
        id: `startup-first-request-${category.id}`,
        eyebrow: `${category.name} · cold start`,
        title: "Import to first response",
        subtitle: "Load the library, create its client and finish the first read, in a fresh Node process",
        unit: "ms",
        better: "lower",
        entries: entries((s) => s.loadMs + s.firstRequestMs),
      },
    );
  }
  return saveResult({ suite: "startup", metrics, raw: results });
};
