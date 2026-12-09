/**
 * HyperFetch's hot paths in isolation. Not a comparison: a baseline to catch regressions and pick what to optimize.
 */
import { Bench } from "tinybench";

import { type User, user } from "../../shared/fixtures";
import { report } from "../../shared/harness";
import { cacheEntry } from "../../shared/hf-cache";
import { installStubFetch } from "../../shared/stub-fetch";

installStubFetch();
const { createClient } = await import("@hyper-fetch/core");

const client = createClient({ url: "http://stub.local", mode: "client" });
const getUser = client.createRequest<{ response: User; queryParams?: { include?: string[]; page?: number } }>()({
  endpoint: "/users/:userId",
});
const updateUser = client.createRequest<{ response: User; payload: Partial<User> }>()({
  endpoint: "/users/:userId",
  method: "PATCH",
});
const data = user(1);
const extra = client.adapter.defaultExtra;

/* A cache with 1000 entries for the read and invalidate cases */
for (let id = 1; id <= 1000; id += 1) client.cache.set(getUser.setParams({ userId: id }), cacheEntry(user(id), extra));
const cached = getUser.setParams({ userId: 500 });

let id = 0;
const next = () => {
  id = (id % 1000) + 1;
  return id;
};

const bench = new Bench({ time: 1000, warmupTime: 200 });
bench
  .add("createRequest", () => {
    client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
  })
  .add("setParams", () => {
    getUser.setParams({ userId: next() });
  })
  .add("setQueryParams", () => {
    getUser.setQueryParams({ include: ["posts", "comments"], page: next() });
  })
  .add("setPayload", () => {
    updateUser.setPayload({ name: "a" });
  })
  .add("3 setters chained", () => {
    updateUser.setParams({ userId: next() }).setPayload({ name: "a" }).setHeaders({ "x-id": "1" });
  })
  .add("cache key with query", () => {
    void getUser.setQueryParams({ include: ["posts"], page: next() }).cacheKey;
  })
  .add("toJSON", () => {
    getUser.toJSON();
  })
  .add("cache.get", () => {
    client.cache.get(cached.cacheKey);
  })
  .add("cache.set", () => {
    client.cache.set(getUser.setParams({ userId: next() }), cacheEntry(data, extra));
  })
  .add("cache.update", () => {
    client.cache.update(cached, { data });
  })
  .add("send (network-only)", async () => {
    await getUser.send({ params: { userId: next() } });
  })
  .add("send (cache-first hit)", async () => {
    await cached.send({ cachePolicy: "cache-first" });
  })
  .add("invalidate 1 of 1000", () => {
    client.cache.invalidate(cached);
  });

await bench.warmup();
await bench.run();

report(
  bench.tasks.map((task) => {
    const result = task.result!;
    if (result.error) throw result.error;
    return { name: task.name, hz: result.hz, mean: result.mean, p99: result.p99, rme: result.rme };
  }),
);
