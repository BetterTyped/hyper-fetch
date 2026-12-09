/**
 * Measures one HTTP client in a fresh process.
 *
 *   tsx runtime.child.ts <lib> <network|stub> <serverUrl>
 */
import { Bench } from "tinybench";

import { median, report } from "../../shared/harness";
import { installStubFetch } from "../../shared/stub-fetch";

const [lib, mode, serverUrl] = process.argv.slice(2);
const stub = mode === "stub";
if (stub) installStubFetch();

const { httpClients } = await import("./clients");
const client = await httpClients[lib](stub ? "http://stub.local" : serverUrl, { stub });

/* Every client must return the same data before it is timed */
const one = await client.get(7);
const many = await client.list(10);
const created = await client.post({ name: "check" });
if (one?.id !== 7 || many?.length !== 10 || created?.name !== "check") {
  throw new Error(`${lib} returned wrong data: ${JSON.stringify({ one, many: many?.length, created })}`);
}

let id = 0;
const nextId = () => {
  id = (id % 1000) + 1;
  return id;
};

const bench = new Bench({ time: 2000, warmupTime: 500, warmupIterations: 100 });
bench
  .add("get", async () => {
    await client.get(nextId());
  })
  .add("post", async () => {
    await client.post({ name: "Maciej" });
  })
  .add("list", async () => {
    await client.list(100);
  });

await bench.warmup();
await bench.run();

const task = (name: string) => {
  const result = bench.getTask(name)?.result;
  if (!result) throw new Error(`${lib}: no result for ${name}`);
  if (result.error) throw result.error;
  return {
    hz: result.hz,
    mean: result.mean,
    p75: result.p75,
    p99: result.p99,
    rme: result.rme,
    samples: result.samples.length,
  };
};

/* Many requests in flight at once: how fast does the client drain a burst */
const BURST = 200;
const burst = async () => {
  const start = performance.now();
  await Promise.all(Array.from({ length: BURST }, () => client.get(nextId())));
  return performance.now() - start;
};
for (let i = 0; i < 10; i += 1) await burst();
const bursts: number[] = [];
for (let i = 0; i < 40; i += 1) bursts.push(await burst());

report({
  lib,
  mode,
  get: task("get"),
  post: task("post"),
  list: task("list"),
  burst: { size: BURST, medianMs: median(bursts), rps: (BURST / median(bursts)) * 1000 },
});
