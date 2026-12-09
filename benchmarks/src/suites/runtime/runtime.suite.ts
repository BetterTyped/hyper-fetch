import { join } from "node:path";

import {
  type BarMetric,
  formatMs,
  log,
  root,
  round,
  runChild,
  saveResult,
  startServer,
  summarize,
} from "../../shared/harness";
import { httpClients, stubbable } from "./clients";

type Task = { hz: number; mean: number; p75: number; p99: number; rme: number; samples: number };
type ChildResult = {
  lib: string;
  mode: string;
  get: Task;
  post: Task;
  list: Task;
  burst: { size: number; medianMs: number; rps: number };
};

const child = join(root, "src/suites/runtime/runtime.child.ts");

/**
 * HTTP clients head to head. Two modes:
 * - `stub`: `fetch` answers from memory, so the time is the library's own overhead per request.
 * - `network`: a real local server in another process, so the time is what an app sees end to end.
 *
 * Every library runs in its own process, `ROUNDS` times in alternating order, and the median round is kept.
 */
export const runRuntime = async (filter: string[] = []) => {
  const rounds = Number(process.env.ROUNDS ?? 3);
  const libs = Object.keys(httpClients).filter((id) => !filter.length || filter.includes(id));
  const server = await startServer();
  const results: Record<string, ChildResult[]> = {};

  try {
    for (let round_ = 0; round_ < rounds; round_ += 1) {
      const order = round_ % 2 ? [...libs].reverse() : libs;
      for (const lib of order) {
        for (const mode of ["stub", "network"] as const) {
          if (mode === "stub" && !stubbable.includes(lib)) continue;
          log(`runtime ${round_ + 1}/${rounds} ${mode} ${lib}`);
          const result = await runChild<ChildResult>(child, [lib, mode, server.url]);
          (results[`${mode}:${lib}`] ??= []).push(result);
        }
      }
    }
  } finally {
    server.stop();
  }

  return saveResult({ suite: "runtime", metrics: buildRuntimeMetrics(results), raw: results });
};

/** The charts of the runtime suite from the rounds of every library, so stored rounds can be charted again */
export const buildRuntimeMetrics = (results: Record<string, ChildResult[]>): BarMetric[] => {
  /* With a stubbed transport axios runs on its fetch adapter, in Node its default is the http module */
  const tags: Record<string, string> = {
    "stub:axios": "fetch adapter",
    /* HyperFetch is on these charts as an HTTP client: its adapter, called without the request pipeline */
    "stub:hyper-fetch": "HTTP adapter",
    "network:hyper-fetch": "HTTP adapter",
  };
  const pick = (mode: string, read: (r: ChildResult) => number) =>
    Object.entries(results)
      .filter(([key]) => key.startsWith(`${mode}:`))
      .map(([key, runs]) => ({ lib: key.split(":")[1], tag: tags[key], ...summarize(runs.map(read)) }));
  const us = (entries: ReturnType<typeof pick>) =>
    entries.map((e) => ({ ...e, value: round(e.value * 1000, 1), label: `${round(e.value * 1000, 1)} µs` }));

  return [
    {
      kind: "bar",
      id: "runtime-overhead-get",
      eyebrow: "Library overhead",
      title: "Cost of one GET request",
      subtitle: "Time each client adds on top of the network, per request, with fetch answering from memory",
      unit: "µs",
      better: "lower",
      entries: us(pick("stub", (r) => r.get.mean)),
    },
    {
      kind: "bar",
      id: "runtime-overhead-post",
      eyebrow: "Library overhead",
      title: "Cost of one POST with a JSON body",
      subtitle: "Serializing the body, sending and parsing the reply, with fetch answering from memory",
      unit: "µs",
      better: "lower",
      entries: us(pick("stub", (r) => r.post.mean)),
    },
    {
      kind: "bar",
      id: "runtime-overhead-list",
      eyebrow: "Library overhead",
      title: "Reading a 100 item list",
      subtitle: "A 45 KB JSON response read and parsed, with fetch answering from memory",
      unit: "µs",
      better: "lower",
      entries: us(pick("stub", (r) => r.list.mean)),
    },
    /*
     * There is no chart of sequential requests over real HTTP: one request after another waits on the local server and
     * the loopback, which vary more between rounds (up to 30%) than the clients differ, so the chart ranked lucky rounds.
     * The cost of a client is `runtime-overhead-get`, and a burst keeps the server busy enough to show the client.
     */
    {
      kind: "bar",
      id: "runtime-network-burst",
      eyebrow: "Real HTTP",
      title: "200 requests in flight at once",
      subtitle: "Time to settle a burst of 200 parallel GET requests against a local server",
      unit: "ms",
      better: "lower",
      entries: pick("network", (r) => r.burst.medianMs).map((e) => ({
        ...e,
        value: round(e.value, 1),
        label: formatMs(e.value),
      })),
    },
  ];
};
