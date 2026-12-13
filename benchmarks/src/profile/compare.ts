/**
 * Times two builds of `@hyper-fetch/core` against each other in one process, taking turns, so both run under the same
 * machine load. It answers "did this change help" on a busy machine, where two separate runs can't.
 *
 *   cp -R ../packages/core/dist /tmp/core-before     # before the change
 *   pnpm exec nx run core:build                      # after it, from the repo root
 *   pnpm exec tsx src/profile/compare.ts /tmp/core-before
 *
 * A second path times that build as the current one instead of the linked `@hyper-fetch/core`, for a build made in
 * another worktree:
 *
 *   pnpm exec tsx src/profile/compare.ts /tmp/core-before ../.claude/worktrees/<topic>/packages/core/dist
 *
 * `fetch` answers from memory. Each row is the median of the rounds. The last column is how much faster the current
 * build is (above 1.00) or slower (below): the median of the ratio of each round, because the two builds of a round
 * run right after each other, while the load can change a lot from round to round.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { User } from "../shared/fixtures";
import { user } from "../shared/fixtures";
import { cacheEntry } from "../shared/hf-cache";
import { installStubFetch } from "../shared/stub-fetch";

type Core = typeof import("@hyper-fetch/core");
type Scenario = { name: string; unit: string; run: () => Promise<number> };

const [otherPath, currentPath] = process.argv.slice(2);
if (!otherPath) {
  throw new Error("Usage: tsx src/profile/compare.ts <dist of the build before> [dist of the current build]");
}

installStubFetch();

const ROUNDS = Number(process.env.ROUNDS ?? 30);

/* Two sets of the same users: equal data in different objects, like the bodies of two responses */
const sameUsers = Array.from({ length: 1000 }, (_, i) => user(i + 1));
const equalUsers = Array.from({ length: 1000 }, (_, i) => user(i + 1));

const scenarios = (core: Core): Scenario[] => {
  const client = core.createClient({ url: "http://stub.local", mode: "client" });
  const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
  let id = 0;
  let adapterCalls = 0;
  let sharedId = 5000;
  const nextId = () => {
    id = (id % 1000) + 1;
    return id;
  };
  const check = (user: User | null | undefined, expected: number) => {
    if (user?.id !== expected) throw new Error(`Read ${expected} returned ${JSON.stringify(user)?.slice(0, 120)}`);
  };

  return [
    {
      name: "setParams, number id",
      unit: "ns",
      run: async () => {
        const COUNT = 200_000;
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          getUser.setParams({ userId: nextId() });
        }
        return ((performance.now() - start) / COUNT) * 1e6;
      },
    },
    {
      name: "setParams, string id",
      unit: "ns",
      run: async () => {
        const COUNT = 200_000;
        const start = performance.now();
        let endpoint = "";
        for (let i = 0; i < COUNT; i += 1) {
          endpoint = getUser.setParams({ userId: `user-${nextId()}` }).endpoint;
        }
        if (!endpoint.startsWith("/users/user-")) throw new Error(`setParams built ${endpoint}`);
        return ((performance.now() - start) / COUNT) * 1e6;
      },
    },
    {
      name: "send(), one after another",
      unit: "µs",
      run: async () => {
        const COUNT = 2000;
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          const userId = nextId();
          check((await getUser.send({ params: { userId } })).data, userId);
        }
        return ((performance.now() - start) / COUNT) * 1000;
      },
    },
    {
      name: "the HTTP adapter alone",
      unit: "µs",
      run: async () => {
        const COUNT = 2000;
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          const userId = nextId();
          const request = getUser.setParams({ userId });
          adapterCalls += 1;
          const requestId = `compare-${adapterCalls}`;
          client.requestManager.addAbortController(request.abortKey, requestId);
          const response = await client.adapter.fetch(request, requestId);
          client.requestManager.removeAbortController(request.abortKey, requestId);
          check(response.data as User, userId);
        }
        return ((performance.now() - start) / COUNT) * 1000;
      },
    },
    {
      name: "200 different requests at once",
      unit: "ms",
      run: async () => {
        const ids = Array.from({ length: 200 }, nextId);
        const start = performance.now();
        const responses = await Promise.all(ids.map((userId) => getUser.send({ params: { userId } })));
        const ms = performance.now() - start;
        responses.forEach((response, index) => check(response.data, ids[index]));
        return ms;
      },
    },
    {
      name: "1000 identical reads at once",
      unit: "ms",
      run: async () => {
        sharedId += 1;
        const userId = sharedId;
        const start = performance.now();
        const responses = await Promise.all(
          Array.from({ length: 1000 }, () => getUser.send({ params: { userId }, cachePolicy: "cache-first" })),
        );
        const ms = performance.now() - start;
        responses.forEach((response) => check(response.data, userId));
        return ms;
      },
    },
    {
      /* The way the data suite writes: the same object written again, so nothing differs */
      name: "cache.set, the same data",
      unit: "µs",
      run: async () => {
        const COUNT = 20_000;
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          const userId = nextId();
          client.cache.set(
            getUser.setParams({ userId }),
            cacheEntry(sameUsers[userId - 1], client.adapter.defaultExtra),
          );
        }
        return ((performance.now() - start) / COUNT) * 1000;
      },
    },
    {
      /* A refetch: a new object equal to the cached one, so the cache keeps the old references */
      name: "cache.set, equal new data",
      unit: "µs",
      run: async () => {
        const COUNT = 20_000;
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          const userId = nextId();
          const data = (i & 1 ? sameUsers : equalUsers)[userId - 1];
          client.cache.set(getUser.setParams({ userId }), cacheEntry(data, client.adapter.defaultExtra));
        }
        return ((performance.now() - start) / COUNT) * 1000;
      },
    },
    {
      name: "a read answered from the cache",
      unit: "µs",
      run: async () => {
        const COUNT = 2000;
        const userId = 9000;
        check((await getUser.send({ params: { userId } })).data, userId);
        const start = performance.now();
        for (let i = 0; i < COUNT; i += 1) {
          check((await getUser.send({ params: { userId }, cachePolicy: "cache-first" })).data, userId);
        }
        return ((performance.now() - start) / COUNT) * 1000;
      },
    },
  ];
};

const current = scenarios(
  currentPath
    ? ((await import(pathToFileURL(resolve(currentPath, "index.mjs")).href)) as Core)
    : await import("@hyper-fetch/core"),
);
const other = scenarios((await import(pathToFileURL(resolve(otherPath, "index.mjs")).href)) as Core);

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

console.log(`Median of ${ROUNDS} rounds, the two builds taking turns:\n`);
console.log(`  ${"".padEnd(32)}${"other".padStart(10)}${"current".padStart(10)}${"faster".padStart(9)}`);

for (let index = 0; index < current.length; index += 1) {
  const pair = [other[index], current[index]];
  const samples: number[][] = [[], []];
  for (let warmup = 0; warmup < 6; warmup += 1) await pair[warmup % 2].run();
  for (let round = 0; round < ROUNDS; round += 1) {
    /* The build that goes first changes every round */
    const first = round % 2;
    samples[first].push(await pair[first].run());
    samples[1 - first].push(await pair[1 - first].run());
  }
  const [before, after] = samples.map(median);
  const faster = median(samples[0].map((value, round) => value / samples[1][round]));
  const { name, unit } = current[index];
  const cell = (value: number) => `${value.toFixed(2)} ${unit}`.padStart(10);
  console.log(`  ${name.padEnd(32)}${cell(before)}${cell(after)}${`${faster.toFixed(2)}×`.padStart(9)}`);
}
