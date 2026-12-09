import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  type BarMetric,
  type SuiteResult,
  log,
  median,
  resultsDir,
  root,
  round,
  runChild,
  saveResult,
} from "../../shared/harness";

type Op = { name: string; hz: number; mean: number; p99: number; rme: number };

/**
 * HyperFetch's own hot paths. Prints the change against the previous `results/internals.json`, so a slower commit
 * shows up before it ships.
 */
export const runInternals = async () => {
  const rounds = Number(process.env.ROUNDS ?? 3);
  const runs: Op[][] = [];
  for (let i = 0; i < rounds; i += 1) {
    log(`internals ${i + 1}/${rounds}`);
    runs.push(await runChild<Op[]>(join(root, "src/suites/internals/internals.child.ts")));
  }
  const ops = runs[0].map((op) => ({ ...op, mean: median(runs.map((r) => r.find((o) => o.name === op.name)!.mean)) }));

  const previousFile = join(resultsDir, "internals.json");
  const previous = existsSync(previousFile)
    ? (JSON.parse(readFileSync(previousFile, "utf8")) as SuiteResult)
    : undefined;
  const before = new Map(((previous?.raw as Op[] | undefined) ?? []).map((op) => [op.name, op.mean]));
  for (const op of ops) {
    const old = before.get(op.name);
    const change = old ? ` (${op.mean > old ? "+" : ""}${round(((op.mean - old) / old) * 100, 1)}%)` : "";
    log(`  ${op.name.padEnd(24)} ${`${round(op.mean * 1000, 3)} µs`.padStart(14)}${change}`);
  }

  const metric: BarMetric = {
    kind: "bar",
    id: "internals",
    eyebrow: "Inside HyperFetch",
    title: "Cost of the hot paths",
    subtitle: "Time per call of the operations every request goes through",
    unit: "µs",
    better: "lower",
    entries: ops.map((op) => ({
      lib: op.name,
      value: round(op.mean * 1000, 3),
      label: `${round(op.mean * 1000, op.mean < 0.001 ? 3 : 2)} µs`,
    })),
  };
  return saveResult({ suite: "internals", metrics: [metric], raw: ops });
};
