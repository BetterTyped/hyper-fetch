/**
 * Times one read through one client in a fresh process, with the backend's own fetch handler answering in the same
 * process: tRPC's `fetchRequestHandler`, oRPC's `RPCHandler`, `app.fetch` for Hono and `app.handle` for Elysia.
 *
 *   tsx clients.child.ts <lib> <project dir> [check]
 *
 * `check` only proves that the client returns the expected row, without timing it.
 */
import { deepStrictEqual } from "node:assert";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Bench } from "tinybench";

import { report } from "../../shared/harness";
import { expectedRow } from "./row";

const [lib, dir, mode] = process.argv.slice(2);

/*
 * Every client sends through the global `fetch`, so it is replaced before any client is loaded: some capture it when
 * they are created. The request goes straight into the handler, without a socket, so what is timed is the client and
 * the backend, the same backend for every row of a chart.
 */
const { handle } = (await import(pathToFileURL(join(dir, "handler.ts")).href)) as {
  handle: (request: Request) => Promise<Response>;
};
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
  handle(new Request(input, init))) as typeof fetch;

const { get } = (await import(pathToFileURL(join(dir, lib, "call.ts")).href)) as {
  get: (id: string) => Promise<unknown>;
};

/*
 * Every client of a backend must return the same row before it is timed. It is compared as JSON: Eden turns a string
 * that reads as a date into a `Date` by default, and that is part of what its row costs.
 */
const ids = ["1", "7", "abc"];
for (const id of ids) {
  const row = await get(id);
  try {
    deepStrictEqual(JSON.parse(JSON.stringify(row)), expectedRow(0, id));
  } catch {
    throw new Error(`${lib} returned ${JSON.stringify(row)} for id ${id}`);
  }
}
if (mode === "check") report({ lib, checked: ids.length });
else {
  let id = 0;
  const nextId = () => {
    id = (id % 1000) + 1;
    return String(id);
  };

  const bench = new Bench({ time: 2000, warmupTime: 500, warmupIterations: 100 });
  bench.add("call", async () => {
    await get(nextId());
  });
  await bench.warmup();
  await bench.run();

  const result = bench.getTask("call")?.result;
  if (!result) throw new Error(`${lib}: no result`);
  if (result.error) throw result.error;
  report({
    lib,
    call: {
      hz: result.hz,
      mean: result.mean,
      p75: result.p75,
      p99: result.p99,
      rme: result.rme,
      samples: result.samples.length,
    },
  });
}
