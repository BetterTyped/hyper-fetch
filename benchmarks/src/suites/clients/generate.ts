/**
 * Generates a backend in tRPC, oRPC, Hono and Elysia, and for each of them the two clients that can call it: the one
 * the framework ships and HyperFetch's `createSdk` typed from the same backend. Like the `types` suite, an API has
 * `resources` resources with list, get, create, update and delete each. For the one call, a third client is the one
 * the framework ships inside TanStack Query, the way apps call it.
 *
 * The clients of a backend import the same file:
 *
 *   <dir>/api.ts               the backend, written the way its docs show
 *   <dir>/handler.ts           the backend's own fetch handler, for the one call measurement
 *   <dir>/<lib>/usage.ts       the client, and code that calls every endpoint and reads the typed result
 *   <dir>/<lib>/call.ts        one read through that client, for the one call measurement
 *   <dir>/<lib>/tsconfig.json
 *
 * The handlers answer with real rows, so the code that is type checked is the code that is timed.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

import { root } from "../../shared/harness";
import { type Probe, createBody, reads, zodEntity } from "../types/generate";
import { CREATED_AT } from "./row";

export const backends = ["trpc", "orpc", "hono", "elysia"] as const;
export type Backend = (typeof backends)[number];

/** Per backend: the client it ships first, HyperFetch on the same backend second. Both are measured for types. */
export const clientsOf = {
  trpc: ["trpc-client", "hyper-fetch-trpc"],
  orpc: ["orpc-client", "hyper-fetch-orpc"],
  hono: ["hono-client", "hyper-fetch-hono"],
  elysia: ["eden", "hyper-fetch-elysia"],
} as const satisfies Record<Backend, readonly [string, string]>;
type TypedLib = (typeof clientsOf)[Backend][number];

/**
 * Per backend: the client it ships, called through TanStack Query's `fetchQuery`. That is how apps use these clients,
 * and it gives them the cache HyperFetch has. Its types are the shipped client's, so only the one call measures it.
 */
export const queryClientOf = {
  trpc: "trpc-tanstack-query",
  orpc: "orpc-tanstack-query",
  hono: "hono-tanstack-query",
  elysia: "eden-tanstack-query",
} as const satisfies Record<Backend, string>;
type QueryLib = (typeof queryClientOf)[Backend];

export type ClientLib = TypedLib | QueryLib;

/** Every client of a backend in the one call: the shipped one, HyperFetch, and the shipped one in TanStack Query */
export const callClientsOf = (backend: Backend): ClientLib[] => [...clientsOf[backend], queryClientOf[backend]];

export const clientLibs = backends.flatMap(callClientsOf);
export const backendOf = (lib: ClientLib) => backends.find((backend) => callClientsOf(backend).includes(lib))!;

/* ------------------------------------------------------------------------------------------------------------------ */
/* Backends                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/** `expectedRow` inside a generated backend, with the literal types its entity asks for */
const row = `const row = <Index extends number>(index: Index, id: string) => ({ id, name: \`name-\${id}\`, index, count: 1, tags: ["a", "b"], status: "active" as const, meta: { createdAt: "${CREATED_AT}", owner: { id: "1", email: "a@b.c" } } });`;

/** The entity as an Elysia schema: `t` is what its docs validate with */
const typeboxEntity = (k: number) =>
  `const R${k} = t.Object({ id: t.String(), name: t.String(), index: t.Literal(${k}), count: t.Number(), tags: t.Array(t.String()), status: t.Union([t.Literal("active"), t.Literal("archived")]), meta: t.Object({ createdAt: t.String(), owner: t.Object({ id: t.String(), email: t.String() }) }) });`;

type BackendFiles = { api: string; handler: string };

const backendFiles: Record<Backend, (resources: number) => BackendFiles> = {
  trpc: (n) => {
    const api = [
      `import { initTRPC } from "@trpc/server";`,
      `import { z } from "zod";`,
      `const t = initTRPC.create();`,
      row,
    ];
    const routes: string[] = [];
    for (let k = 0; k < n; k += 1) {
      api.push(zodEntity(k));
      routes.push(`  r${k}: t.router({
    list: t.procedure.input(z.object({ page: z.number().optional(), limit: z.number().optional() }).optional()).query((): z.infer<typeof R${k}>[] => [row(${k}, "1")]),
    get: t.procedure.input(z.object({ id: z.string() })).query(({ input }): z.infer<typeof R${k}> => row(${k}, input.id)),
    create: t.procedure.input(R${k}.omit({ id: true })).mutation(({ input }) => ({ ...input, id: "1" })),
    update: t.procedure.input(R${k}.omit({ id: true }).partial().extend({ id: z.string() })).mutation(({ input }): z.infer<typeof R${k}> => ({ ...row(${k}, input.id), ...input })),
    delete: t.procedure.input(z.object({ id: z.string() })).mutation(() => ({ ok: true })),
  }),`);
    }
    api.push(
      `export const appRouter = t.router({\n${routes.join("\n")}\n});`,
      `export type AppRouter = typeof appRouter;`,
    );
    return {
      api: api.join("\n"),
      handler: [
        `import { fetchRequestHandler } from "@trpc/server/adapters/fetch";`,
        `import { appRouter } from "./api";`,
        `export const handle = (request: Request): Promise<Response> => fetchRequestHandler({ endpoint: "/trpc", req: request, router: appRouter });`,
      ].join("\n"),
    };
  },

  orpc: (n) => {
    const api = [`import { os } from "@orpc/server";`, `import { z } from "zod";`, row];
    const routes: string[] = [];
    for (let k = 0; k < n; k += 1) {
      api.push(zodEntity(k));
      routes.push(`  r${k}: {
    list: os.input(z.object({ page: z.number().optional(), limit: z.number().optional() }).optional()).handler((): z.infer<typeof R${k}>[] => [row(${k}, "1")]),
    get: os.input(z.object({ id: z.string() })).handler(({ input }): z.infer<typeof R${k}> => row(${k}, input.id)),
    create: os.input(R${k}.omit({ id: true })).handler(({ input }) => ({ ...input, id: "1" })),
    update: os.input(R${k}.omit({ id: true }).partial().extend({ id: z.string() })).handler(({ input }): z.infer<typeof R${k}> => ({ ...row(${k}, input.id), ...input })),
    delete: os.input(z.object({ id: z.string() })).handler(() => ({ ok: true })),
  },`);
    }
    api.push(`export const router = {\n${routes.join("\n")}\n};`);
    return {
      api: api.join("\n"),
      handler: [
        `import { RPCHandler } from "@orpc/server/fetch";`,
        `import { router } from "./api";`,
        `const handler = new RPCHandler(router);`,
        `export const handle = async (request: Request): Promise<Response> => {`,
        `  const { response } = await handler.handle(request, { prefix: "/rpc" });`,
        `  return response ?? new Response("Not found", { status: 404 });`,
        `};`,
      ].join("\n"),
    };
  },

  hono: (n) => {
    const api = [
      `import { zValidator } from "@hono/zod-validator";`,
      `import { Hono } from "hono";`,
      `import { z } from "zod";`,
      row,
    ];
    const mounts: string[] = [];
    for (let k = 0; k < n; k += 1) {
      api.push(
        zodEntity(k),
        `const r${k} = new Hono()
  .get("/", zValidator("query", z.object({ page: z.string().optional(), limit: z.string().optional() })), (c) => c.json<z.infer<typeof R${k}>[]>([row(${k}, "1")]))
  .get("/:id", (c) => c.json<z.infer<typeof R${k}>>(row(${k}, c.req.param("id"))))
  .post("/", zValidator("json", R${k}.omit({ id: true })), (c) => c.json({ ...c.req.valid("json"), id: "1" }))
  .patch("/:id", zValidator("json", R${k}.omit({ id: true }).partial()), (c) => c.json<z.infer<typeof R${k}>>({ ...row(${k}, c.req.param("id")), ...c.req.valid("json") }))
  .delete("/:id", (c) => c.json({ ok: true }));`,
      );
      mounts.push(`  .route("/r${k}", r${k})`);
    }
    api.push(`export const app = new Hono()\n${mounts.join("\n")};`, `export type AppType = typeof app;`);
    return {
      api: api.join("\n"),
      handler: [
        `import { app } from "./api";`,
        `export const handle = async (request: Request): Promise<Response> => app.fetch(request);`,
      ].join("\n"),
    };
  },

  elysia: (n) => {
    const api = [`import { Elysia, t } from "elysia";`, row];
    const mounts: string[] = [];
    for (let k = 0; k < n; k += 1) {
      api.push(
        typeboxEntity(k),
        `const r${k} = new Elysia({ prefix: "/r${k}" })
  .get("/", (): (typeof R${k}.static)[] => [row(${k}, "1")], { query: t.Object({ page: t.Optional(t.Numeric()), limit: t.Optional(t.Numeric()) }) })
  .get("/:id", ({ params }): typeof R${k}.static => row(${k}, params.id))
  .post("/", ({ body }) => ({ ...body, id: "1" }), { body: t.Omit(R${k}, ["id"]) })
  .patch("/:id", ({ params, body }): typeof R${k}.static => ({ ...row(${k}, params.id), ...body }), { body: t.Partial(t.Omit(R${k}, ["id"])) })
  .delete("/:id", () => ({ ok: true }));`,
      );
      mounts.push(`  .use(r${k})`);
    }
    /*
     * Elysia's type for one instance with 100 `.use` calls in a row is deeper than TypeScript allows (TS2589), so the
     * resources are mounted in modules of 10, the way a large Elysia app is split. Both clients read the same app.
     */
    const modules: string[] = [];
    for (let start = 0; start < n; start += 10) {
      api.push(`const m${start / 10} = new Elysia()\n${mounts.slice(start, start + 10).join("\n")};`);
      modules.push(`  .use(m${start / 10})`);
    }
    api.push(`export const app = new Elysia()\n${modules.join("\n")};`, `export type App = typeof app;`);
    return {
      api: api.join("\n"),
      handler: [
        `import { app } from "./api";`,
        `export const handle = (request: Request): Promise<Response> => app.handle(request);`,
      ].join("\n"),
    };
  },
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Clients                                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * `usage` calls every endpoint, `probe` is the line the editor completes on, at the last step before an endpoint is
 * called, and `call` reads one row of the first resource by id.
 */
type ClientFiles = { usage: string; probe: Probe; call: string };

const callFile = (name: string, read: string) =>
  [`import { ${name} } from "./usage";`, `export const get = async (id: string) => ${read};`].join("\n");

const typedFiles: Record<TypedLib, (resources: number) => ClientFiles> = {
  "trpc-client": (n) => {
    /*
     * `httpLink` sends one request per call, as HyperFetch's adapter does. The batch link the tRPC docs start with
     * waits for a timer before it sends, so one call through it would time the timer.
     */
    const usage = [
      `import { createTRPCClient, httpLink } from "@trpc/client";`,
      `import type { AppRouter } from "../api";`,
      `export const client = createTRPCClient<AppRouter>({ links: [httpLink({ url: "http://localhost/trpc" })] });`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.list.query({ page: 1 });
  const one = await client.r${k}.get.query({ id: "1" });
  await client.r${k}.create.mutate(${createBody(k)});
  await client.r${k}.update.mutate({ id: "1", name: "x" });
  await client.r${k}.delete.mutate({ id: "1" });${reads("list", "one")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${n - 1}.get.`, member: "query" },
      call: callFile("client", `client.r0.get.query({ id })`),
    };
  },

  "hyper-fetch-trpc": (n) => {
    const usage = [
      `import { createClient, createSdk } from "@hyper-fetch/core";`,
      `import { TrpcAdapter, type TrpcSchema } from "@hyper-fetch/trpc";`,
      `import type { AppRouter } from "../api";`,
      `const client = createClient({ url: "http://localhost/trpc", mode: "client" }).setAdapter(TrpcAdapter());`,
      `export const sdk = createSdk<typeof client, TrpcSchema<AppRouter>>(client, { camelCaseToKebabCase: false });`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  /* An input that may be left out is set with \`setPayload\`: \`send\` takes the payload only when it is required */
  const list = await sdk.r${k}.list.$query.setPayload({ page: 1 }).send();
  const one = await sdk.r${k}.get.$query.send({ payload: { id: "1" } });
  await sdk.r${k}.create.$mutation.send({ payload: ${createBody(k)} });
  await sdk.r${k}.update.$mutation.send({ payload: { id: "1", name: "x" } });
  await sdk.r${k}.delete.$mutation.send({ payload: { id: "1" } });${reads("list.data", "one.data")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = sdk.r${n - 1}.get.$query.`, member: "send" },
      call: callFile("sdk", `(await sdk.r0.get.$query.send({ payload: { id } })).data`),
    };
  },

  "orpc-client": (n) => {
    const usage = [
      `import { createORPCClient } from "@orpc/client";`,
      `import { RPCLink } from "@orpc/client/fetch";`,
      `import type { RouterClient } from "@orpc/server";`,
      `import type { router } from "../api";`,
      `export const client: RouterClient<typeof router> = createORPCClient(new RPCLink({ url: "http://localhost/rpc" }));`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.list({ page: 1 });
  const one = await client.r${k}.get({ id: "1" });
  await client.r${k}.create(${createBody(k)});
  await client.r${k}.update({ id: "1", name: "x" });
  await client.r${k}.delete({ id: "1" });${reads("list", "one")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${n - 1}.`, member: "get" },
      call: callFile("client", `client.r0.get({ id })`),
    };
  },

  "hyper-fetch-orpc": (n) => {
    const usage = [
      `import { createClient, createSdk } from "@hyper-fetch/core";`,
      `import { OrpcAdapter, type OrpcSchema } from "@hyper-fetch/orpc";`,
      `import type { router } from "../api";`,
      `const client = createClient({ url: "http://localhost/rpc", mode: "client" }).setAdapter(OrpcAdapter());`,
      `export const sdk = createSdk<typeof client, OrpcSchema<typeof router>>(client, { camelCaseToKebabCase: false });`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  /* An input that may be left out is set with \`setPayload\`: \`send\` takes the payload only when it is required */
  const list = await sdk.r${k}.list.$query.setPayload({ page: 1 }).send();
  const one = await sdk.r${k}.get.$query.send({ payload: { id: "1" } });
  await sdk.r${k}.create.$mutation.send({ payload: ${createBody(k)} });
  await sdk.r${k}.update.$mutation.send({ payload: { id: "1", name: "x" } });
  await sdk.r${k}.delete.$mutation.send({ payload: { id: "1" } });${reads("list.data", "one.data")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = sdk.r${n - 1}.get.$query.`, member: "send" },
      call: callFile("sdk", `(await sdk.r0.get.$query.send({ payload: { id } })).data`),
    };
  },

  "hono-client": (n) => {
    const usage = [
      `import { hc } from "hono/client";`,
      `import type { AppType } from "../api";`,
      `export const client = hc<AppType>("http://localhost");`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  /* A route with a zod validator can also answer 400 with the parse error, so the result is read when it is ok */
  const listResponse = await client.r${k}.$get({ query: { page: "1" } });
  const list = listResponse.ok ? await listResponse.json() : undefined;
  const one = await (await client.r${k}[":id"].$get({ param: { id: "1" } })).json();
  await client.r${k}.$post({ json: ${createBody(k)} });
  await client.r${k}[":id"].$patch({ param: { id: "1" }, json: { name: "x" } });
  await client.r${k}[":id"].$delete({ param: { id: "1" } });${reads("list", "one")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${n - 1}[":id"].`, member: "$get" },
      call: callFile("client", `(await client.r0[":id"].$get({ param: { id } })).json()`),
    };
  },

  "hyper-fetch-hono": (n) => {
    const usage = [
      `import { createClient, createSdk } from "@hyper-fetch/core";`,
      `import type { HonoSchema } from "@hyper-fetch/hono";`,
      `import type { AppType } from "../api";`,
      `const client = createClient({ url: "http://localhost", mode: "client" });`,
      `export const sdk = createSdk<typeof client, HonoSchema<AppType>>(client);`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  /* \`data\` is typed as the list or the 400 body of the zod validator, so the list is read when it is one */
  const listResponse = await sdk.r${k}.$get.send({ queryParams: { page: "1" } });
  const list = Array.isArray(listResponse.data) ? listResponse.data : undefined;
  const one = await sdk.r${k}.$id.$get.send({ params: { id: "1" } });
  await sdk.r${k}.$post.send({ payload: ${createBody(k)} });
  await sdk.r${k}.$id.$patch.send({ params: { id: "1" }, payload: { name: "x" } });
  await sdk.r${k}.$id.$delete.send({ params: { id: "1" } });${reads("list", "one.data")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = sdk.r${n - 1}.$id.$get.`, member: "send" },
      call: callFile("sdk", `(await sdk.r0.$id.$get.send({ params: { id } })).data`),
    };
  },

  eden: (n) => {
    const usage = [
      `import { treaty } from "@elysiajs/eden";`,
      `import type { App } from "../api";`,
      `export const client = treaty<App>("http://localhost");`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.get({ query: { page: 1 } });
  const one = await client.r${k}({ id: "1" }).get();
  await client.r${k}.post(${createBody(k)});
  await client.r${k}({ id: "1" }).patch({ name: "x" });
  await client.r${k}({ id: "1" }).delete();${reads("list.data", "one.data")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${n - 1}({ id: "1" }).`, member: "get" },
      call: callFile("client", `(await client.r0({ id }).get()).data`),
    };
  },

  "hyper-fetch-elysia": (n) => {
    const usage = [
      `import { createClient, createSdk } from "@hyper-fetch/core";`,
      `import type { ElysiaSchema } from "@hyper-fetch/elysia";`,
      `import type { App } from "../api";`,
      `const client = createClient({ url: "http://localhost", mode: "client" });`,
      `export const sdk = createSdk<typeof client, ElysiaSchema<App>>(client);`,
    ];
    for (let k = 0; k < n; k += 1) {
      usage.push(`export async function use${k}() {
  const list = await sdk.r${k}.$get.send({ queryParams: { page: 1 } });
  const one = await sdk.r${k}.$id.$get.send({ params: { id: "1" } });
  await sdk.r${k}.$post.send({ payload: ${createBody(k)} });
  await sdk.r${k}.$id.$patch.send({ params: { id: "1" }, payload: { name: "x" } });
  await sdk.r${k}.$id.$delete.send({ params: { id: "1" } });${reads("list.data", "one.data")}
}`);
    }
    return {
      usage: usage.join("\n"),
      probe: { text: `export const probe = sdk.r${n - 1}.$id.$get.`, member: "send" },
      call: callFile("sdk", `(await sdk.r0.$id.$get.send({ params: { id } })).data`),
    };
  },
};

/**
 * The shipped client inside a `QueryClient`, the way TanStack Query's docs pair it with a typed client: the call goes
 * through `fetchQuery` with `staleTime: 0`, so it reaches the backend every time and lands in the cache, as a
 * HyperFetch `send` does.
 */
const withQuery =
  (shipped: TypedLib, read: string) =>
  (n: number): ClientFiles => {
    const files = typedFiles[shipped](n);
    return {
      usage: [
        `import { QueryClient } from "@tanstack/query-core";`,
        files.usage,
        `export const queryClient = new QueryClient();`,
      ].join("\n"),
      probe: files.probe,
      call: callFile(
        "client, queryClient",
        `queryClient.fetchQuery({ queryKey: ["r0", "get", id], queryFn: async () => ${read}, staleTime: 0 })`,
      ),
    };
  };

const clientFiles: Record<ClientLib, (resources: number) => ClientFiles> = {
  ...typedFiles,
  "trpc-tanstack-query": withQuery("trpc-client", `client.r0.get.query({ id })`),
  "orpc-tanstack-query": withQuery("orpc-client", `client.r0.get({ id })`),
  "hono-tanstack-query": withQuery("hono-client", `(await client.r0[":id"].$get({ param: { id } })).json()`),
  "eden-tanstack-query": withQuery("eden", `(await client.r0({ id }).get()).data`),
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* One copy of each backend package                                                                                   */
/* ------------------------------------------------------------------------------------------------------------------ */

const compilerOptions = {
  target: "ES2022",
  module: "ESNext",
  moduleResolution: "Bundler",
  lib: ["ES2023", "DOM"],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
};

/**
 * What the declaration files of the linked HyperFetch packages import from a backend. A linked package resolves
 * them from its own folder in the monorepo, in another version than the one the backend file gets from this folder.
 * Two copies make the checker do the work twice, and `HonoSchema` gives `{}` for an app of the other copy.
 */
const SHARED = [
  "@trpc/server",
  "@orpc/client",
  "@orpc/client/standard",
  "@orpc/server",
  "hono",
  "hono/hono-base",
  "hono/router",
  "elysia",
];

/**
 * `paths` that send those imports, from any file, to the file an import written in this folder resolves to. It is
 * the same fix `tsconfig.json` has for graphql, resolved through each package's `exports`.
 */
export const singleCopyPaths = () => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const paths: Record<string, string[]> = {};
  for (const specifier of SHARED) {
    const resolved = ts.resolveModuleName(specifier, join(root, "src/run.ts"), options, ts.sys).resolvedModule;
    if (!resolved) throw new Error(`${specifier} is not installed in ${root}`);
    paths[specifier] = [resolved.resolvedFileName];
  }
  return paths;
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Files                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Writes the backend of a project folder, emptying the folder first */
export const generateBackend = (dir: string, backend: Backend, resources: number) => {
  const files = backendFiles[backend](resources);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "api.ts"), `${files.api}\n`);
  writeFileSync(join(dir, "handler.ts"), `${files.handler}\n`);
};

/**
 * Writes one client next to the backend in `dir` and returns its folder and the editor probe. The handler and the
 * one call file are a part of the project only `withCall`, so they add nothing to the type measurements.
 */
export const generateClient = (dir: string, lib: ClientLib, resources: number, withCall = false) => {
  const files = clientFiles[lib](resources);
  const folder = join(dir, lib);
  mkdirSync(folder, { recursive: true });
  const { text, member, rest = "" } = files.probe;
  writeFileSync(join(folder, "usage.ts"), `${files.usage}\n${text}${member}${rest};\n`);
  writeFileSync(join(folder, "call.ts"), `${files.call}\n`);
  const tsconfig = {
    compilerOptions: { ...compilerOptions, paths: singleCopyPaths() },
    files: ["../api.ts", "usage.ts", ...(withCall ? ["../handler.ts", "call.ts"] : [])],
  };
  writeFileSync(join(folder, "tsconfig.json"), `${JSON.stringify(tsconfig, null, 2)}\n`);
  return { dir: folder, probe: files.probe };
};
