/**
 * Where HyperFetch stands in every metric of the last run, as a Markdown table: its value, its place, and the gap to
 * the best library (or its lead over the runner-up when it is first).
 *
 *   pnpm standings
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { type SuiteResult, resultsDir } from "./shared/harness";
import { libraries } from "./shared/libraries";

if (!existsSync(resultsDir)) throw new Error("No results yet: run pnpm bench first");

const order = ["runtime", "startup", "data", "react", "types", "bundle"];
const isOurs = (lib: string) => lib.startsWith("hyper-fetch");
const AXIOS = "with axios";
const name = (lib: string) => libraries[lib]?.name ?? lib;
const times = (ratio: number) => `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}×`;

const rows: string[] = [];
for (const suite of order) {
  const file = join(resultsDir, `${suite}.json`);
  if (!existsSync(file)) continue;
  const result = JSON.parse(readFileSync(file, "utf8")) as SuiteResult;

  for (const metric of result.metrics) {
    /* A metric measured at several sizes is judged at the largest one */
    const entries =
      metric.kind === "bar"
        ? metric.entries
        : metric.entries.map((entry) => ({
            lib: entry.lib,
            tag: entry.tag,
            value: entry.values.at(-1)!,
            label: entry.labels.at(-1)!,
          }));
    const sorted = [...entries].sort((a, b) => (metric.better === "lower" ? a.value - b.value : b.value - a.value));
    const title = metric.kind === "grouped" ? `${metric.title}, at ${metric.groups.at(-1)}` : metric.title;

    const withAxios = (entry: { lib: string; tag?: string }) => (entry.tag ?? libraries[entry.lib]?.tag) === AXIOS;
    for (const ours of sorted.filter((entry) => isOurs(entry.lib))) {
      /*
       * The comparison is with other libraries: plain fetch is the floor, and HyperFetch's own variants do not count.
       * A stack built on axios is judged against the other stacks built on axios, and the rest against the rest.
       * The place is the place among those rows.
       */
      const rivals = sorted.filter((entry) => !isOurs(entry.lib) && entry.lib !== "fetch");
      const alike = rivals.filter((entry) => withAxios(entry) === withAxios(ours));
      /* The axios adapter is axios with HyperFetch around it, so axios is what it is measured against */
      const wrapped = ours.lib === "hyper-fetch-axios" ? rivals.filter((entry) => entry.lib === "axios") : [];
      const others = wrapped.length ? wrapped : rivals.some(withAxios) && alike.length ? alike : rivals;
      if (!others.length) continue;
      const place =
        others.filter((entry) => (metric.better === "lower" ? entry.value < ours.value : entry.value > ours.value))
          .length + 1;
      const best = others[0];
      const ratio = (a: number, b: number) => (Math.min(a, b) > 0 ? Math.max(a, b) / Math.min(a, b) : Number.NaN);
      const rivalTag = best.tag ?? libraries[best.lib]?.tag;
      const rival = `${name(best.lib)}${rivalTag ? ` ${rivalTag}` : ""}`;
      const gap = ratio(ours.value, best.value);
      let verdict: string;
      /* Closer than 5% is inside the noise of a run */
      if (ours.value === best.value || gap < 1.05) verdict = `level with ${rival} (${best.label})`;
      else if (place === 1) verdict = `**leads** ${rival} (${best.label}) by ${times(gap)}`;
      else verdict = `${times(gap)} behind ${rival} (${best.label})`;
      const variant = ours.tag ?? (ours.lib === "hyper-fetch" ? undefined : (libraries[ours.lib]?.tag ?? ours.lib));
      const label = variant ? ` (${variant})` : "";
      rows.push(
        `| \`${metric.id}\` | ${title}${label} | ${ours.label} | ${place} of ${others.length + 1} | ${verdict} |`,
      );
    }
  }
}

console.log("| Chart | What | HyperFetch | Place | Against the best other library |");
console.log("| --- | --- | --- | --- | --- |");
console.log(rows.join("\n"));
