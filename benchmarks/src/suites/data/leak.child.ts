/**
 * Sends 25 000 requests in rounds of 1000 and records the heap after a full GC at the end of every round.
 * A client that frees what each request allocated stays flat; a growing line is a leak.
 *
 *   node --expose-gc --import tsx leak.child.ts <client|store> <lib> <serverUrl>
 *
 * `client` sends through an HTTP client, `store` through a data layer, which keeps the 1000 users it cycles through
 * in its cache: the heap has to stop growing once all of them were read.
 */
import { gc, report } from "../../shared/harness";

const [kind, lib, serverUrl] = process.argv.slice(2);
let get: (id: number) => Promise<unknown>;
if (kind === "store") {
  const { stores } = await import("./stores");
  const store = await stores[lib](serverUrl);
  get = store.request;
} else {
  const { httpClients } = await import("../runtime/clients");
  const client = await httpClients[lib](serverUrl, { stub: false });
  get = client.get;
}

const ROUNDS = Number(process.env.LEAK_ROUNDS ?? 25);
const PER_ROUND = 1000;
const CONCURRENCY = 20;

await get(1);
await gc();
const start = process.memoryUsage().heapUsed;
const points: [number, number][] = [[0, 0]];

let id = 0;
for (let round = 1; round <= ROUNDS; round += 1) {
  for (let i = 0; i < PER_ROUND; i += CONCURRENCY) {
    await Promise.all(
      Array.from({ length: CONCURRENCY }, () => {
        id = (id % 1000) + 1;
        return get(id);
      }),
    );
  }
  await gc();
  points.push([round * PER_ROUND, (process.memoryUsage().heapUsed - start) / 1024 / 1024]);
}

report({ lib, points });
