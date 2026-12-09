/**
 * Measures one data layer in a fresh process.
 *
 *   node --expose-gc --import tsx data.child.ts <lib> <scenario> <serverUrl>
 *
 * Scenarios: request, burst, dedup, cache-read, cache-write, retained, footprint
 */
import { Bench } from "tinybench";

import type { User } from "../../shared/fixtures";
import { gc, report } from "../../shared/harness";
import { installStubFetch, stubStats } from "../../shared/stub-fetch";

const [lib, scenario, realServerUrl] = process.argv.slice(2);
/* `request` times the library alone: `fetch` answers from memory, and it is replaced before the library loads */
const stubbed = scenario === "request" || scenario === "burst";
if (stubbed) installStubFetch();
const serverUrl = stubbed ? "http://stub.local" : realServerUrl;

const hits = async () => ((await (await fetch(`${serverUrl}/__hits`)).json()) as { hits: number }).hits;
const reset = () => fetch(`${serverUrl}/__reset`);
const heap = () => process.memoryUsage().heapUsed;

const check = (user: User | undefined, id: number) => {
  if (user?.id !== id) throw new Error(`${lib} read ${id} returned ${JSON.stringify(user)?.slice(0, 200)}`);
};

if (scenario === "footprint") {
  /* Heap a library holds once imported and set up, before any request */
  await gc();
  const before = heap();
  const { stores } = await import("./stores");
  const store = await stores[lib](serverUrl);
  await gc();
  const after = heap();
  check(await store.read(1), 1);
  report({ lib, bytes: after - before });
  /* report() exits once the result is written */
  await new Promise(() => {});
}

const { stores } = await import("./stores");
const store = await stores[lib](serverUrl);

if (scenario === "request") {
  /* One read that has to reach the server: send, parse, store in the cache, hand the data back */
  for (let id = 1; id <= 50; id += 1) check(await store.request(id), id);
  let id = 0;
  const bench = new Bench({ time: 2000, warmupTime: 500, warmupIterations: 100 });
  bench.add("request", async () => {
    id = (id % 1000) + 1;
    await store.request(id);
  });
  await bench.warmup();
  const before = stubStats.calls;
  await bench.run();
  const result = bench.tasks[0].result!;
  const sent = stubStats.calls - before;
  /* A layer that answered from its cache would look fast for the wrong reason */
  if (sent < result.samples.length)
    throw new Error(`${lib} sent ${sent} requests for ${result.samples.length} reads: some came from the cache`);
  check(await store.request(7), 7);
  report({ lib, mean: result.mean, hz: result.hz, p99: result.p99, rme: result.rme });
} else if (scenario === "burst") {
  /* 200 different requests in flight at once: what queues and bookkeeping cost when nothing can be shared */
  const BURST = 200;
  let id = 0;
  const burst = async () => {
    const ids = Array.from({ length: BURST }, () => {
      id = (id % 1000) + 1;
      return id;
    });
    const before = stubStats.calls;
    const start = performance.now();
    const users = await Promise.all(ids.map((value) => store.request(value)));
    const ms = performance.now() - start;
    users.forEach((user, index) => check(user, ids[index]));
    if (stubStats.calls - before < BURST) throw new Error(`${lib} sent ${stubStats.calls - before} of ${BURST}`);
    return ms;
  };
  for (let i = 0; i < 10; i += 1) await burst();
  const samples: number[] = [];
  for (let i = 0; i < 40; i += 1) samples.push(await burst());
  report({ lib, samples });
} else if (scenario === "dedup") {
  /* 1000 components ask for the same user at the same moment */
  check(await store.read(999), 999);
  /* Warmed up like the burst above: the first rounds of a process time code that is not optimized yet */
  const WARMUP = 10;
  const ROUNDS = 40;
  const samples: { ms: number; requests: number }[] = [];
  for (let round = 0; round < WARMUP + ROUNDS; round += 1) {
    const id = 2000 + round;
    await reset();
    const start = performance.now();
    const results = await Promise.all(Array.from({ length: 1000 }, () => store.read(id)));
    const ms = performance.now() - start;
    results.forEach((r) => check(r, id));
    const sample = { ms, requests: await hits() };
    /* A client that sends all 1000 opens 1000 sockets: repeating it runs the machine out of local ports */
    if (sample.requests > 100) {
      samples.push(sample);
      break;
    }
    if (round >= WARMUP) samples.push(sample);
  }
  report({ lib, samples });
} else if (scenario === "cache-read") {
  /* Data is already cached: how long does a read take */
  for (let id = 1; id <= 100; id += 1) check(await store.read(id), id);
  await reset();
  let id = 0;
  const bench = new Bench({ time: 1500, warmupTime: 300 });
  bench.add("read", async () => {
    id = (id % 100) + 1;
    await store.read(id);
  });
  await bench.warmup();
  await bench.run();
  const requests = await hits();
  if (requests > 0) throw new Error(`${lib} went to the network ${requests} times for cached data`);
  const result = bench.tasks[0].result!;
  report({ lib, mean: result.mean, hz: result.hz, p99: result.p99, rme: result.rme });
} else if (scenario === "cache-write") {
  if (!store.write) throw new Error(`${lib} has no write`);
  const write = store.write;
  const { user } = await import("../../shared/fixtures");
  const data = Array.from({ length: 1000 }, (_, i) => user(i + 1));
  let id = 0;
  const bench = new Bench({ time: 1500, warmupTime: 300 });
  bench.add("write", () => {
    id = (id % 1000) + 1;
    write(id, data[id - 1]);
  });
  await bench.warmup();
  await bench.run();
  /* What was written has to be what a read returns, without a request */
  await reset();
  check(await store.read(5), 5);
  const requests = await hits();
  if (requests > 0) throw new Error(`${lib} went to the network ${requests} times for data written to its cache`);
  const result = bench.tasks[0].result!;
  report({ lib, mean: result.mean, hz: result.hz, p99: result.p99, rme: result.rme });
} else if (scenario === "retained") {
  /* Heap kept per cached entry once 5000 different users were read */
  const COUNT = 5000;
  check(await store.read(1), 1);
  await gc();
  const before = heap();
  for (let id = 1; id <= COUNT; id += 50) {
    await Promise.all(Array.from({ length: 50 }, (_, i) => store.read(id + i)));
  }
  await gc();
  const after = heap();
  report({ lib, bytesPerEntry: (after - before) / COUNT });
} else {
  throw new Error(`Unknown scenario ${scenario}`);
}
