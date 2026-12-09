/**
 * Generates the same API in every library's idiomatic style: `resources` resources with list, get, create, update and
 * delete each, so `resources * 5` endpoints. Every resource has its own entity type, like a real backend.
 *
 * Each project gets `api.ts` (definitions), `usage.ts` (calls every endpoint and reads the typed result) and a
 * `tsconfig.json`. The usage file ends with `probe`, the line the editor benchmark types into.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const typeLibs = [
  "hyper-fetch-requests",
  "hyper-fetch-sdk",
  "openapi-fetch",
  "trpc-no-zod",
  "hono",
  "hyper-fetch-zod",
  "trpc",
  "orpc",
  "hono-zod",
] as const;
export type TypeLib = (typeof typeLibs)[number];

export const entity = (k: number) =>
  `export type R${k} = { id: string; name: string; index: ${k}; count: number; tags: string[]; status: "active" | "archived"; meta: { createdAt: string; owner: { id: string; email: string } } };`;

export const zodEntity = (k: number) =>
  `const R${k} = z.object({ id: z.string(), name: z.string(), index: z.literal(${k}), count: z.number(), tags: z.array(z.string()), status: z.enum(["active", "archived"]), meta: z.object({ createdAt: z.string(), owner: z.object({ id: z.string(), email: z.string() }) }) });`;

export const createBody = (k: number) =>
  `{ name: "n", index: ${k}, count: 1, tags: [], status: "active", meta: { createdAt: "", owner: { id: "1", email: "a@b.c" } } }`;

/**
 * Statements that read the typed results, so the checker has to resolve every response type. The expected error
 * proves the result is really typed: if it were `any`, the unused directive would fail the check.
 */
export const reads = (list: string, one: string) => `
  const first: string | undefined = ${list}?.[0]?.name;
  const email: string | undefined = ${one}?.meta.owner.email;
  // @ts-expect-error the response has no such field
  void ${one}?.missingField;
  return [first, email];`;

/**
 * The line the editor benchmark completes on: `text` up to the cursor, the `member` that has to be offered there, and
 * the `rest` of the statement. Every library is probed at the same step: the last one before an endpoint is called
 * (`.send`, `.query`, the procedure, the method, the path).
 */
export type Probe = { text: string; member: string; rest?: string };
type Project = { api: string; usage: string; probe: Probe };

/** HyperFetch requests, one export per endpoint. `types` writes the entity of a resource, by hand or from zod. */
const hyperFetchRequests = (n: number, head: string[], types: (k: number) => string[]): Project => {
  const api = [
    `import { createClient } from "@hyper-fetch/core";`,
    ...head,
    `export const client = createClient({ url: "http://localhost" });`,
  ];
  const usage = [`import * as api from "./api";`];
  for (let k = 0; k < n; k += 1) {
    api.push(
      ...types(k),
      `export const r${k}List = client.createRequest<{ response: R${k}[]; queryParams?: { page?: number; limit?: number } }>()({ endpoint: "/r${k}", method: "GET" });`,
      `export const r${k}Get = client.createRequest<{ response: R${k} }>()({ endpoint: "/r${k}/:id", method: "GET" });`,
      `export const r${k}Create = client.createRequest<{ response: R${k}; payload: Omit<R${k}, "id"> }>()({ endpoint: "/r${k}", method: "POST" });`,
      `export const r${k}Update = client.createRequest<{ response: R${k}; payload: Partial<Omit<R${k}, "id">> }>()({ endpoint: "/r${k}/:id", method: "PATCH" });`,
      `export const r${k}Delete = client.createRequest<{ response: { ok: boolean } }>()({ endpoint: "/r${k}/:id", method: "DELETE" });`,
    );
    usage.push(`export async function use${k}() {
  const list = await api.r${k}List.send({ queryParams: { page: 1 } });
  const one = await api.r${k}Get.send({ params: { id: "1" } });
  await api.r${k}Create.send({ payload: ${createBody(k)} });
  await api.r${k}Update.send({ params: { id: "1" }, payload: { name: "x" } });
  await api.r${k}Delete.send({ params: { id: "1" } });${reads("list.data", "one.data")}
}`);
  }
  return {
    api: api.join("\n"),
    usage: usage.join("\n"),
    probe: { text: `export const probe = api.r${n - 1}Get.`, member: "send" },
  };
};

const generators: Record<TypeLib, (resources: number) => Project> = {
  "hyper-fetch-requests": (n) => hyperFetchRequests(n, [], (k) => [entity(k)]),

  /* The same requests, with the entity types taken from zod schemas, as an app that validates responses writes them */
  "hyper-fetch-zod": (n) =>
    hyperFetchRequests(n, [`import { z } from "zod";`], (k) => [
      zodEntity(k),
      `export type R${k} = z.infer<typeof R${k}>;`,
    ]),

  /* A client typed by a hand-written (or generated) OpenAPI `paths` type */
  "openapi-fetch": (n) => {
    const api = [`import createClient from "openapi-fetch";`];
    const paths: string[] = [];
    const usage = [`import { client } from "./api";`];
    const json = (type: string) => `{ content: { "application/json": ${type} } }`;
    const ok = (type: string) => `responses: { 200: ${json(type)} }`;
    for (let k = 0; k < n; k += 1) {
      api.push(entity(k));
      paths.push(`  "/r${k}": {
    get: { parameters: { query?: { page?: number; limit?: number } }; ${ok(`R${k}[]`)} };
    post: { requestBody: ${json(`Omit<R${k}, "id">`)}; ${ok(`R${k}`)} };
  };
  "/r${k}/{id}": {
    get: { parameters: { path: { id: string } }; ${ok(`R${k}`)} };
    patch: { parameters: { path: { id: string } }; requestBody: ${json(`Partial<Omit<R${k}, "id">>`)}; ${ok(`R${k}`)} };
    delete: { parameters: { path: { id: string } }; ${ok("{ ok: boolean }")} };
  };`);
      usage.push(`export async function use${k}() {
  const list = await client.GET("/r${k}", { params: { query: { page: 1 } } });
  const one = await client.GET("/r${k}/{id}", { params: { path: { id: "1" } } });
  await client.POST("/r${k}", { body: ${createBody(k)} });
  await client.PATCH("/r${k}/{id}", { params: { path: { id: "1" } }, body: { name: "x" } });
  await client.DELETE("/r${k}/{id}", { params: { path: { id: "1" } } });${reads("list.data", "one.data")}
}`);
    }
    api.push(
      `export interface paths {\n${paths.join("\n")}\n}`,
      `export const client = createClient<paths>({ baseUrl: "http://localhost" });`,
    );
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      /* Its endpoints are path strings, so the member list of the last resource is the completion of a path */
      probe: {
        text: `export const probe = client.GET("`,
        member: `/r${last}/{id}`,
        rest: `", { params: { path: { id: "1" } } })`,
      },
    };
  },

  "hyper-fetch-sdk": (n) => {
    const api = [`import { createClient, createSdk, type RequestModel } from "@hyper-fetch/core";`];
    const schema: string[] = [];
    const usage = [`import { sdk } from "./api";`];
    for (let k = 0; k < n; k += 1) {
      api.push(entity(k));
      schema.push(`  r${k}: {
    $get: RequestModel<{ response: R${k}[]; queryParams?: { page?: number; limit?: number } | null; endpoint: "/r${k}" }>;
    $post: RequestModel<{ response: R${k}; payload: Omit<R${k}, "id">; endpoint: "/r${k}" }>;
    $id: {
      $get: RequestModel<{ response: R${k}; endpoint: "/r${k}/:id" }>;
      $patch: RequestModel<{ response: R${k}; payload: Partial<Omit<R${k}, "id">>; endpoint: "/r${k}/:id" }>;
      $delete: RequestModel<{ response: { ok: boolean }; endpoint: "/r${k}/:id" }>;
    };
  };`);
      usage.push(`export async function use${k}() {
  const list = await sdk.r${k}.$get.send({ queryParams: { page: 1 } });
  const one = await sdk.r${k}.$id.$get.send({ params: { id: "1" } });
  await sdk.r${k}.$post.send({ payload: ${createBody(k)} });
  await sdk.r${k}.$id.$patch.send({ params: { id: "1" }, payload: { name: "x" } });
  await sdk.r${k}.$id.$delete.send({ params: { id: "1" } });${reads("list.data", "one.data")}
}`);
    }
    api.push(
      `export type ApiSchema = {\n${schema.join("\n")}\n};`,
      `export const client = createClient({ url: "http://localhost" });`,
      `export const sdk = createSdk<typeof client, ApiSchema>(client);`,
    );
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = sdk.r${last}.$id.$get.`, member: "send" },
    };
  },

  trpc: (n) => {
    const api = [
      `import { initTRPC } from "@trpc/server";`,
      `import { z } from "zod";`,
      `const t = initTRPC.create();`,
    ];
    const routes: string[] = [];
    const usage = [
      `import { createTRPCClient, httpBatchLink } from "@trpc/client";`,
      `import type { AppRouter } from "./api";`,
      `const client = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: "http://localhost" })] });`,
    ];
    for (let k = 0; k < n; k += 1) {
      api.push(zodEntity(k));
      routes.push(`  r${k}: t.router({
    list: t.procedure.input(z.object({ page: z.number().optional(), limit: z.number().optional() }).optional()).query((): z.infer<typeof R${k}>[] => []),
    get: t.procedure.input(z.object({ id: z.string() })).query(({ input }): z.infer<typeof R${k}> => R${k}.parse(input)),
    create: t.procedure.input(R${k}.omit({ id: true })).mutation(({ input }) => ({ ...input, id: "1" })),
    update: t.procedure.input(R${k}.omit({ id: true }).partial().extend({ id: z.string() })).mutation(({ input }): z.infer<typeof R${k}> => R${k}.parse(input)),
    delete: t.procedure.input(z.object({ id: z.string() })).mutation(() => ({ ok: true })),
  }),`);
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.list.query({ page: 1 });
  const one = await client.r${k}.get.query({ id: "1" });
  await client.r${k}.create.mutate(${createBody(k)});
  await client.r${k}.update.mutate({ id: "1", name: "x" });
  await client.r${k}.delete.mutate({ id: "1" });${reads("list", "one")}
}`);
    }
    api.push(
      `export const appRouter = t.router({\n${routes.join("\n")}\n});`,
      `export type AppRouter = typeof appRouter;`,
    );
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${last}.get.`, member: "query" },
    };
  },

  "trpc-no-zod": (n) => {
    const api = [
      `import { initTRPC } from "@trpc/server";`,
      `const t = initTRPC.create();`,
      `const input = <T>() => (value: unknown) => value as T;`,
    ];
    const routes: string[] = [];
    const usage = [
      `import { createTRPCClient, httpBatchLink } from "@trpc/client";`,
      `import type { AppRouter } from "./api";`,
      `const client = createTRPCClient<AppRouter>({ links: [httpBatchLink({ url: "http://localhost" })] });`,
    ];
    for (let k = 0; k < n; k += 1) {
      api.push(entity(k));
      routes.push(`  r${k}: t.router({
    list: t.procedure.input(input<{ page?: number; limit?: number } | undefined>()).query((): R${k}[] => []),
    get: t.procedure.input(input<{ id: string }>()).query(({ input }) => input as unknown as R${k}),
    create: t.procedure.input(input<Omit<R${k}, "id">>()).mutation(({ input }): R${k} => ({ ...input, id: "1" })),
    update: t.procedure.input(input<Partial<Omit<R${k}, "id">> & { id: string }>()).mutation(({ input }) => input as R${k}),
    delete: t.procedure.input(input<{ id: string }>()).mutation(() => ({ ok: true })),
  }),`);
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.list.query({ page: 1 });
  const one = await client.r${k}.get.query({ id: "1" });
  await client.r${k}.create.mutate(${createBody(k)});
  await client.r${k}.update.mutate({ id: "1", name: "x" });
  await client.r${k}.delete.mutate({ id: "1" });${reads("list", "one")}
}`);
    }
    api.push(
      `export const appRouter = t.router({\n${routes.join("\n")}\n});`,
      `export type AppRouter = typeof appRouter;`,
    );
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${last}.get.`, member: "query" },
    };
  },

  orpc: (n) => {
    const api = [`import { os } from "@orpc/server";`, `import { z } from "zod";`];
    const routes: string[] = [];
    const usage = [
      `import { createORPCClient } from "@orpc/client";`,
      `import { RPCLink } from "@orpc/client/fetch";`,
      `import type { RouterClient } from "@orpc/server";`,
      `import type { router } from "./api";`,
      `const client: RouterClient<typeof router> = createORPCClient(new RPCLink({ url: "http://localhost/rpc" }));`,
    ];
    for (let k = 0; k < n; k += 1) {
      api.push(zodEntity(k));
      routes.push(`  r${k}: {
    list: os.input(z.object({ page: z.number().optional(), limit: z.number().optional() }).optional()).handler((): z.infer<typeof R${k}>[] => []),
    get: os.input(z.object({ id: z.string() })).handler(({ input }): z.infer<typeof R${k}> => R${k}.parse(input)),
    create: os.input(R${k}.omit({ id: true })).handler(({ input }) => ({ ...input, id: "1" })),
    update: os.input(R${k}.omit({ id: true }).partial().extend({ id: z.string() })).handler(({ input }): z.infer<typeof R${k}> => R${k}.parse(input)),
    delete: os.input(z.object({ id: z.string() })).handler(() => ({ ok: true })),
  },`);
      usage.push(`export async function use${k}() {
  const list = await client.r${k}.list({ page: 1 });
  const one = await client.r${k}.get({ id: "1" });
  await client.r${k}.create(${createBody(k)});
  await client.r${k}.update({ id: "1", name: "x" });
  await client.r${k}.delete({ id: "1" });${reads("list", "one")}
}`);
    }
    api.push(`export const router = {\n${routes.join("\n")}\n};`);
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${last}.`, member: "get" },
    };
  },

  hono: (n) => {
    const api = [`import { Hono } from "hono";`, `import { validator } from "hono/validator";`];
    const mounts: string[] = [];
    const usage = [
      `import { hc } from "hono/client";`,
      `import type { AppType } from "./api";`,
      `const client = hc<AppType>("http://localhost");`,
    ];
    for (let k = 0; k < n; k += 1) {
      api.push(
        entity(k),
        `const r${k} = new Hono()
  .get("/", validator("query", (v) => v as { page?: string; limit?: string }), (c) => c.json([] as R${k}[]))
  .get("/:id", (c) => c.json({ id: c.req.param("id") } as R${k}))
  .post("/", validator("json", (v) => v as Omit<R${k}, "id">), (c) => c.json({ ...c.req.valid("json"), id: "1" }))
  .patch("/:id", validator("json", (v) => v as Partial<Omit<R${k}, "id">>), (c) => c.json({ ...c.req.valid("json"), id: c.req.param("id") } as R${k}))
  .delete("/:id", (c) => c.json({ ok: true }));`,
      );
      mounts.push(`  .route("/r${k}", r${k})`);
      usage.push(`export async function use${k}() {
  const list = await (await client.r${k}.$get({ query: { page: "1" } })).json();
  const one = await (await client.r${k}[":id"].$get({ param: { id: "1" } })).json();
  await client.r${k}.$post({ json: ${createBody(k)} });
  await client.r${k}[":id"].$patch({ param: { id: "1" }, json: { name: "x" } });
  await client.r${k}[":id"].$delete({ param: { id: "1" } });${reads("list", "one")}
}`);
    }
    api.push(`const app = new Hono()\n${mounts.join("\n")};`, `export type AppType = typeof app;`);
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${last}[":id"].`, member: "$get" },
    };
  },

  "hono-zod": (n) => {
    const api = [
      `import { zValidator } from "@hono/zod-validator";`,
      `import { Hono } from "hono";`,
      `import { z } from "zod";`,
    ];
    const mounts: string[] = [];
    const usage = [
      `import { hc } from "hono/client";`,
      `import type { AppType } from "./api";`,
      `const client = hc<AppType>("http://localhost");`,
    ];
    for (let k = 0; k < n; k += 1) {
      api.push(
        zodEntity(k),
        `const r${k} = new Hono()
  .get("/", zValidator("query", z.object({ page: z.string().optional(), limit: z.string().optional() })), (c) => c.json([] as z.infer<typeof R${k}>[]))
  .get("/:id", (c) => c.json(R${k}.parse({ id: c.req.param("id") })))
  .post("/", zValidator("json", R${k}.omit({ id: true })), (c) => c.json({ ...c.req.valid("json"), id: "1" }))
  .patch("/:id", zValidator("json", R${k}.omit({ id: true }).partial()), (c) => c.json(R${k}.parse(c.req.valid("json"))))
  .delete("/:id", (c) => c.json({ ok: true }));`,
      );
      mounts.push(`  .route("/r${k}", r${k})`);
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
    api.push(`const app = new Hono()\n${mounts.join("\n")};`, `export type AppType = typeof app;`);
    const last = n - 1;
    return {
      api: api.join("\n"),
      usage: usage.join("\n"),
      probe: { text: `export const probe = client.r${last}[":id"].`, member: "$get" },
    };
  },
};

const tsconfig = {
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2023", "DOM"],
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  },
  files: ["api.ts", "usage.ts"],
};

/** Writes the project and returns its folder and the editor probe */
export const generate = (dir: string, lib: TypeLib, resources: number) => {
  const project = generators[lib](resources);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "api.ts"), `${project.api}\n`);
  const { text, member, rest = "" } = project.probe;
  writeFileSync(join(dir, "usage.ts"), `${project.usage}\n${text}${member}${rest};\n`);
  writeFileSync(join(dir, "tsconfig.json"), `${JSON.stringify(tsconfig, null, 2)}\n`);
  return project.probe;
};
