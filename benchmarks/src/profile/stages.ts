/**
 * Splits one HyperFetch `send()` into stages and prints what each costs in microseconds, next to the same read done
 * with plain `fetch`. A CPU profile says which function is hot; this says how long each part of the way takes, also
 * the parts spent between functions: promise hops, closures and garbage collection.
 *
 *   pnpm exec tsx src/profile/stages.ts
 */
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
const marks = new Float64Array(stages.length + 1);

const dispatcher = client.fetchDispatcher;
const { add } = dispatcher;
dispatcher.add = ((request) => {
  marks[1] = performance.now();
  return add(request);
}) as typeof add;

const { adapter } = client;
const adapterFetch = adapter.fetch.bind(adapter);
adapter.fetch = (async (...args: Parameters<typeof adapterFetch>) => {
  marks[2] = performance.now();
  const response = await adapterFetch(...args);
  marks[5] = performance.now();
  return response;
}) as typeof adapter.fetch;

globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
  marks[3] = performance.now();
  const response = await stubFetch(...args);
  marks[4] = performance.now();
  return response;
}) as typeof fetch;

const WARMUP = 20_000;
const RUNS = 60_000;
const samples = stages.map(() => new Float64Array(RUNS));
const totals = new Float64Array(RUNS);

const one = async (i: number, record: number) => {
  marks[0] = performance.now();
  await getUser.send({ params: { userId: (i % 1000) + 1 } });
  marks[6] = performance.now();
  if (record < 0) return;
  for (let stage = 0; stage < stages.length; stage += 1) samples[stage][record] = marks[stage + 1] - marks[stage];
  totals[record] = marks[6] - marks[0];
};

for (let i = 0; i < WARMUP; i += 1) await one(i, -1);
for (let i = 0; i < RUNS; i += 1) await one(i, i);

/* The same read with nothing around it: what the stub and the JSON parsing cost on their own */
const plain = new Float64Array(RUNS);
const plainRead = async (i: number) => (await stubFetch(`http://stub.local/users/${(i % 1000) + 1}`)).json();
for (let i = 0; i < WARMUP; i += 1) await plainRead(i);
for (let i = 0; i < RUNS; i += 1) {
  const start = performance.now();
  await plainRead(i);
  plain[i] = performance.now() - start;
}

const median = (values: Float64Array) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] * 1000;
const total = median(totals);

console.log(`One send(), median of ${RUNS.toLocaleString("en-US")} runs:\n`);
stages.forEach((stage, index) => {
  const value = median(samples[index]);
  console.log(`  ${value.toFixed(2).padStart(6)} µs  ${((value / total) * 100).toFixed(0).padStart(3)}%  ${stage}`);
});
console.log(`  ${total.toFixed(2).padStart(6)} µs  100%  whole send(), with the six marks\n`);
console.log(`  ${median(plain).toFixed(2).padStart(6)} µs        plain fetch + json() of the same response`);
