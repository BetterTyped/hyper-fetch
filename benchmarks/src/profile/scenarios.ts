/**
 * Loops of one HyperFetch operation, run under the V8 CPU profiler by `profile.ts`.
 *
 *   node --cpu-prof --import tsx src/profile/scenarios.ts <scenario>
 */
import { type User, user } from "../shared/fixtures";
import { startServer } from "../shared/harness";
import { cacheEntry } from "../shared/hf-cache";
import { installStubFetch } from "../shared/stub-fetch";

const scenario = process.argv[2];
/* `:network` scenarios talk to the real local server, the others to a fetch that answers from memory */
const server = scenario.endsWith(":network") ? await startServer() : undefined;
if (!server) installStubFetch();
const { createClient } = await import("@hyper-fetch/core");

const mode = scenario.endsWith(":server") ? "server" : "client";
const client = createClient({ url: server?.url ?? "http://stub.local", mode });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const extra = client.adapter.defaultExtra;
const data = user(1);

const loop = async (seconds: number, fn: (i: number) => unknown) => {
  const end = performance.now() + seconds * 1000;
  let i = 0;
  while (performance.now() < end) {
    for (let k = 0; k < 50; k += 1) {
      i += 1;
      await fn(i);
    }
  }
  return i;
};

const scenarios: Record<string, () => Promise<number>> = {
  /* One request after another */
  send: () => loop(4, (i) => getUser.send({ params: { userId: (i % 1000) + 1 } })),
  "send:server": () => loop(4, (i) => getUser.send({ params: { userId: (i % 1000) + 1 } })),
  "send:network": () => loop(6, (i) => getUser.send({ params: { userId: (i % 1000) + 1 } })),
  /* The same loop with plain fetch, to compare the profiles */
  "fetch:network": () => loop(6, async (i) => (await fetch(`${server!.url}/users/${(i % 1000) + 1}`)).json()),
  /* 1000 callers ask for the same user in one tick */
  dedup: () =>
    loop(4, (i) =>
      Promise.all(
        Array.from({ length: 1000 }, () => getUser.send({ params: { userId: i }, cachePolicy: "cache-first" })),
      ),
    ),
  /* 200 different requests in flight */
  burst: () =>
    loop(4, (i) =>
      Promise.all(Array.from({ length: 200 }, (_, k) => getUser.send({ params: { userId: ((i + k) % 1000) + 1 } }))),
    ),
  "cache.set": () =>
    loop(3, (i) => client.cache.set(getUser.setParams({ userId: (i % 1000) + 1 }), cacheEntry(data, extra))),
  "cache-first": async () => {
    await getUser.send({ params: { userId: 1 } });
    return loop(3, () => getUser.send({ params: { userId: 1 }, cachePolicy: "cache-first" }));
  },
  setParams: () => loop(3, (i) => getUser.setParams({ userId: i })),
  /* A cached GraphQL query read again, the way the data suite reads it */
  "graphql-cache-first": async () => {
    const { GraphqlAdapter } = await import("@hyper-fetch/graphql");
    const { default: gql } = await import("graphql-tag");
    const graphql = createClient({ url: "http://stub.local/graphql", mode: "client" }).setAdapter(GraphqlAdapter());
    const query = graphql.createRequest<{ response: { user: User }; payload: { id: number } }>()({
      endpoint: gql`
        query GetUser($id: ID!) {
          user(id: $id) {
            id
            name
            email
          }
        }
      `,
    });
    await query.send({ payload: { id: 1 } });
    return loop(3, () => query.send({ payload: { id: 1 }, cachePolicy: "cache-first" }));
  },
};

const run = scenarios[scenario];
if (!run) throw new Error(`Unknown scenario ${scenario}. One of: ${Object.keys(scenarios).join(", ")}`);
const start = performance.now();
const iterations = await run();
server?.stop();
process.stderr.write(
  `${scenario}: ${iterations} iterations, ${(((performance.now() - start) / iterations) * 1000).toFixed(2)} µs each\n`,
);
process.exit(0);
