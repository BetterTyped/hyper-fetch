/**
 * Splits one HyperFetch `send()` into stages and prints what each costs, next to the same read done with plain
 * `fetch`. A CPU profile says which function is hot; this says how long each part of the way takes, also the parts
 * spent between functions: promise hops, closures and garbage collection.
 *
 * Four things are printed. The time of each stage in microseconds. Then what a `send()` creates and waits for:
 * the promises it makes and the turns of the microtask queue that pass, by stage, and the bytes it allocates. Then
 * the place every promise is created in, and the functions that allocate the most, from the sampling heap profiler
 * with collected objects kept in the count.
 *
 *   pnpm exec tsx src/profile/stages.ts
 */
import { createHook } from "node:async_hooks";
import { Session } from "node:inspector/promises";
import { basename } from "node:path";

import type { User } from "../shared/fixtures";
import { installStubFetch } from "../shared/stub-fetch";

installStubFetch();
const stubFetch = globalThis.fetch;
const { createClient } = await import("@hyper-fetch/core");

const client = createClient({ url: "http://stub.local", mode: "client" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });

const stages = [
  "send() until the dispatcher gets the request",
  "dispatcher until the adapter is called",
  "adapter until fetch is called",
  "fetch (in memory)",
  "adapter: body, parsing, response",
  "dispatcher: events, cache, resolving send()",
] as const;

/* Marks of the request in progress. Requests run one after another, so one set is enough. */
const MARKS = stages.length + 1;
const times = new Float64Array(MARKS);
const promiseMarks = new Int32Array(MARKS);
const turnMarks = new Int32Array(MARKS);
let promises = 0;
let turns = 0;

const mark = (index: number) => {
  times[index] = performance.now();
  promiseMarks[index] = promises;
  turnMarks[index] = turns;
};

const dispatcher = client.fetchDispatcher;
const { add } = dispatcher;
dispatcher.add = ((request) => {
  mark(1);
  return add(request);
}) as typeof add;

const { adapter } = client;
const adapterFetch = adapter.fetch.bind(adapter);
adapter.fetch = (async (...args: Parameters<typeof adapterFetch>) => {
  mark(2);
  const response = await adapterFetch(...args);
  mark(5);
  return response;
}) as typeof adapter.fetch;

globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
  mark(3);
  const response = await stubFetch(...args);
  mark(4);
  return response;
}) as typeof fetch;

const WARMUP = 20_000;
const RUNS = 60_000;
const samples = stages.map(() => new Float64Array(RUNS));
const totals = new Float64Array(RUNS);

const send = (i: number) => getUser.send({ params: { userId: (i % 1000) + 1 } });
/* The same read with nothing around it: what the stub and the JSON parsing cost on their own */
const plainRead = async (i: number) => (await stubFetch(`http://stub.local/users/${(i % 1000) + 1}`)).json();

const one = async (i: number, record: number) => {
  mark(0);
  await send(i);
  mark(6);
  if (record < 0) return;
  for (let stage = 0; stage < stages.length; stage += 1) samples[stage][record] = times[stage + 1] - times[stage];
  totals[record] = times[6] - times[0];
};

for (let i = 0; i < WARMUP; i += 1) await one(i, -1);
for (let i = 0; i < RUNS; i += 1) await one(i, i);

const plain = new Float64Array(RUNS);
for (let i = 0; i < WARMUP; i += 1) await plainRead(i);
for (let i = 0; i < RUNS; i += 1) {
  const start = performance.now();
  await plainRead(i);
  plain[i] = performance.now() - start;
}

const median = (values: ArrayLike<number>) => Array.from(values).sort((a, b) => a - b)[Math.floor(values.length / 2)];
const total = median(totals) * 1000;

console.log(`One send(), median of ${RUNS.toLocaleString("en-US")} runs:\n`);
stages.forEach((stage, index) => {
  const value = median(samples[index]) * 1000;
  console.log(`  ${value.toFixed(2).padStart(6)} µs  ${((value / total) * 100).toFixed(0).padStart(3)}%  ${stage}`);
});
console.log(`  ${total.toFixed(2).padStart(6)} µs  100%  whole send(), with the six marks\n`);
console.log(`  ${(median(plain) * 1000).toFixed(2).padStart(6)} µs        plain fetch + json() of the same response`);

/*
 * Promises and turns of the microtask queue. A turn is counted by a microtask that queues itself again for as long
 * as the request is in flight: every time it runs, everything queued before it has run once. It can only count a way
 * that never leaves the microtask queue, so it stops at a limit instead of holding the process when a timer is waited
 * for.
 */
const COUNTED = 500;
const TURN_LIMIT = 10_000;
let ticking = false;
let turnsLeft = 0;
const tick = () => {
  turns += 1;
  turnsLeft -= 1;
  if (ticking && turnsLeft > 0) queueMicrotask(tick);
};
const counted = async (run: () => Promise<unknown>) => {
  ticking = true;
  turnsLeft = TURN_LIMIT;
  queueMicrotask(tick);
  await run();
  ticking = false;
  /* Lets the last tick run, so it is not counted for the next request */
  await new Promise((resolve) => setImmediate(resolve));
};

const promiseHook = createHook({
  init: (_id, type) => {
    if (type === "PROMISE") promises += 1;
  },
});

const stagePromises = stages.map(() => new Int32Array(COUNTED));
const stageTurns = stages.map(() => new Int32Array(COUNTED));
const sendPromises = new Int32Array(COUNTED);
const sendTurns = new Int32Array(COUNTED);
const plainPromises = new Int32Array(COUNTED);
const plainTurns = new Int32Array(COUNTED);

promiseHook.enable();
for (let i = 0; i < COUNTED; i += 1) {
  await counted(async () => {
    mark(0);
    await send(i);
    mark(6);
  });
  for (let stage = 0; stage < stages.length; stage += 1) {
    stagePromises[stage][i] = promiseMarks[stage + 1] - promiseMarks[stage];
    stageTurns[stage][i] = turnMarks[stage + 1] - turnMarks[stage];
  }
  sendPromises[i] = promiseMarks[6] - promiseMarks[0];
  sendTurns[i] = turnMarks[6] - turnMarks[0];
}
for (let i = 0; i < COUNTED; i += 1) {
  let promisesBefore = 0;
  let turnsBefore = 0;
  await counted(async () => {
    promisesBefore = promises;
    turnsBefore = turns;
    await plainRead(i);
    plainPromises[i] = promises - promisesBefore;
    plainTurns[i] = turns - turnsBefore;
  });
}
promiseHook.disable();

/*
 * Where the promises come from: the stack of every promise created during a send(), reduced to its first frame outside
 * of Node and of this file. A promise created by the engine while it runs the microtask queue has no such frame: an
 * `async` function that returns a promise, and a promise resolved with another one, each make one of those.
 */
const TRACED = 50;
const origins = new Map<string, number>();
let tracing = false;
const originHook = createHook({
  init: (_id, type) => {
    if (type !== "PROMISE" || !tracing) return;
    const frames = (new Error().stack ?? "").split("\n").slice(1);
    /* `new Promise` is a frame of its own, with no file: the one below it is the code that called it */
    const frame = frames.find(
      (line) => !line.includes("node:") && !line.includes("stages.ts") && !line.includes("(<anonymous>)"),
    );
    const found = frame?.match(/at (?:async )?(?:(.+?) \()?(?:.*[/\\])?([^/\\]+?):(\d+):\d+\)?$/);
    const place = found ? `${found[1] ?? "(anonymous)"}  ${found[2]}:${found[3]}` : "(the microtask queue)";
    origins.set(place, (origins.get(place) ?? 0) + 1);
  },
});
originHook.enable();
for (let i = 0; i < TRACED; i += 1) {
  tracing = true;
  await send(i);
  tracing = false;
  await new Promise((resolve) => setImmediate(resolve));
}
originHook.disable();

/*
 * Bytes allocated, from the sampling heap profiler. Objects that were collected in the meantime stay in the count, so
 * the total is what was allocated and not what is alive. It is an estimate from samples, good to a few percent.
 */
type HeapNode = {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children?: HeapNode[];
};

const ALLOCATED = 5000;
const allocations = async (run: (i: number) => Promise<unknown>) => {
  const session = new Session();
  session.connect();
  await session.post("HeapProfiler.enable");
  await session.post("HeapProfiler.startSampling", {
    samplingInterval: 256,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  for (let i = 0; i < ALLOCATED; i += 1) await run(i);
  const { profile } = (await session.post("HeapProfiler.stopSampling")) as { profile: { head: HeapNode } };
  session.disconnect();

  const byFunction = new Map<string, number>();
  let bytes = 0;
  const walk = (node: HeapNode) => {
    if (node.selfSize) {
      const { functionName, url, lineNumber } = node.callFrame;
      const place = url ? `${basename(url)}:${lineNumber + 1}` : "native";
      const name = `${functionName || "(anonymous)"}  ${place}`;
      byFunction.set(name, (byFunction.get(name) ?? 0) + node.selfSize);
      bytes += node.selfSize;
    }
    node.children?.forEach(walk);
  };
  walk(profile.head);

  return {
    bytes: bytes / ALLOCATED,
    top: [...byFunction].sort((a, b) => b[1] - a[1]).map(([name, size]) => [name, size / ALLOCATED] as const),
  };
};

const sendAllocations = await allocations(send);
const plainAllocations = await allocations(plainRead);

const row = (label: string, a: string, b: string) =>
  console.log(`  ${label.padEnd(30)}${a.padStart(10)}${b.padStart(22)}`);
const whole = (value: number) => Math.round(value).toLocaleString("en-US");

console.log(`\nWhat one send() creates and waits for:\n`);
row("", "send()", "plain fetch + json()");
row("promises created", whole(median(sendPromises)), whole(median(plainPromises)));
row("turns of the microtask queue", whole(median(sendTurns)), whole(median(plainTurns)));
row("bytes allocated", whole(sendAllocations.bytes), whole(plainAllocations.bytes));

console.log(`\nBy stage:\n`);
console.log(`  ${"promises".padStart(8)}${"turns".padStart(7)}`);
stages.forEach((stage, index) => {
  const created = whole(median(stagePromises[index])).padStart(8);
  console.log(`  ${created}${whole(median(stageTurns[index])).padStart(7)}  ${stage}`);
});

console.log(`\nPromises of one send(), by the place that creates them:\n`);
[...origins]
  .sort((a, b) => b[1] - a[1])
  .forEach(([place, count]) => {
    console.log(`  ${(count / TRACED).toFixed(count % TRACED ? 1 : 0).padStart(6)}  ${place}`);
  });

console.log(`\nBytes allocated per send(), by the function that allocates:\n`);
sendAllocations.top.slice(0, 25).forEach(([name, size]) => {
  console.log(`  ${whole(size).padStart(6)}  ${name}`);
});
