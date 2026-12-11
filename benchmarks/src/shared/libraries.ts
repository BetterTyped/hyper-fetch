/**
 * Display names, colors and logos of every library in the charts.
 * `logo` is a file in `documentation/static/img`, `icon` a Simple Icons slug. Libraries with neither get a monogram.
 */
export type Library = {
  name: string;
  /** Second line under the name, e.g. the adapter */
  tag?: string;
  logo?: string;
  icon?: string;
  /** Brand color used for the monogram and line charts */
  color: string;
  ours?: boolean;
};

export const libraries: Record<string, Library> = {
  "hyper-fetch": { name: "HyperFetch", logo: "integration-hyper-fetch.svg", color: "#f5a623", ours: true },
  "hyper-fetch-graphql": {
    name: "HyperFetch",
    tag: "GraphQL adapter",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  "hyper-fetch-sdk": {
    name: "HyperFetch",
    tag: "createSdk",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  "hyper-fetch-requests": {
    name: "HyperFetch",
    tag: "createRequest",
    logo: "integration-hyper-fetch.svg",
    color: "#fbbf24",
    ours: true,
  },
  fetch: { name: "fetch", tag: "native, no library", color: "#a1a1aa", icon: "javascript" },
  axios: { name: "axios", logo: "integration-axios.svg", color: "#5a29e4" },
  ky: { name: "ky", color: "#ec4899" },
  ofetch: { name: "ofetch", color: "#22c55e" },
  wretch: { name: "wretch", color: "#38bdf8" },
  got: { name: "got", color: "#f97316" },
  /* Neither has an HTTP client, so every row says which one it was given */
  "tanstack-query": {
    name: "TanStack Query",
    tag: "with fetch",
    logo: "integration-tanstack-query.svg",
    color: "#ef4444",
  },
  swr: { name: "SWR", tag: "with fetch", logo: "integration-swr-dark.svg", color: "#e4e4e7" },
  "rtk-query": { name: "RTK Query", icon: "redux", color: "#764abc" },
  apollo: { name: "Apollo Client", icon: "apollographql", color: "#a78bfa" },
  urql: { name: "urql", color: "#60a5fa" },
  "hyper-fetch-zod": {
    name: "HyperFetch",
    tag: "createRequest, z.infer",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  "openapi-fetch": { name: "openapi-fetch", tag: "paths type", logo: "integration-openapi.svg", color: "#6ba539" },
  trpc: { name: "tRPC", tag: "zod inputs", logo: "integration-trpc.svg", color: "#398ccb" },
  "trpc-no-zod": { name: "tRPC", tag: "typed validators", logo: "integration-trpc.svg", color: "#7dd3fc" },
  orpc: { name: "oRPC", tag: "zod inputs", logo: "integration-orpc-dark.svg", color: "#a3e635" },
  hono: { name: "Hono RPC", tag: "typed validators", logo: "integration-hono.svg", color: "#ff5b11" },
  "hono-zod": { name: "Hono RPC", tag: "zod validators", logo: "integration-hono.svg", color: "#ff5b11" },
  /* The clients suite: the client a backend ships, and HyperFetch typed from the same backend */
  "trpc-client": { name: "tRPC", tag: "createTRPCClient", logo: "integration-trpc.svg", color: "#398ccb" },
  "hyper-fetch-trpc": {
    name: "HyperFetch",
    tag: "tRPC adapter",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  "orpc-client": { name: "oRPC", tag: "createORPCClient", logo: "integration-orpc-dark.svg", color: "#a3e635" },
  "hyper-fetch-orpc": {
    name: "HyperFetch",
    tag: "oRPC adapter",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  "hono-client": { name: "Hono RPC", tag: "hc", logo: "integration-hono.svg", color: "#ff5b11" },
  "hyper-fetch-hono": {
    name: "HyperFetch",
    tag: "HonoSchema",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
  eden: { name: "Eden", tag: "treaty", logo: "integration-elysia.svg", color: "#a855f7" },
  /* The one call of the clients suite: the shipped client inside TanStack Query, the way apps call it. The logo is
     TanStack Query's, so the row reads apart from the bare client's next to it */
  "trpc-tanstack-query": {
    name: "tRPC + TanStack Query",
    tag: "fetchQuery",
    logo: "integration-tanstack-query.svg",
    color: "#ef4444",
  },
  "orpc-tanstack-query": {
    name: "oRPC + TanStack Query",
    tag: "fetchQuery",
    logo: "integration-tanstack-query.svg",
    color: "#ef4444",
  },
  "hono-tanstack-query": {
    name: "Hono + TanStack Query",
    tag: "fetchQuery",
    logo: "integration-tanstack-query.svg",
    color: "#ef4444",
  },
  "eden-tanstack-query": {
    name: "Eden + TanStack Query",
    tag: "fetchQuery",
    logo: "integration-tanstack-query.svg",
    color: "#ef4444",
  },
  /* The db suite: TanStack DB without indexes is how it is installed, and with them is how it can be set up */
  "hyper-fetch-db": { name: "HyperFetch DB", logo: "integration-hyper-fetch.svg", color: "#f5a623", ours: true },
  "tanstack-db": {
    name: "TanStack DB",
    tag: "no indexes, its default",
    logo: "integration-tanstack-dark.svg",
    color: "#fb923c",
  },
  "tanstack-db-indexed": {
    name: "TanStack DB",
    tag: "with indexes",
    logo: "integration-tanstack-dark.svg",
    color: "#fdba74",
  },
  "hyper-fetch-elysia": {
    name: "HyperFetch",
    tag: "ElysiaSchema",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
};

/** Unknown ids (like operation names in the internals chart) render as plain HyperFetch rows without a logo */
export const library = (id: string): Library & { plain?: boolean } =>
  libraries[id] ?? { name: id, color: "#f5a623", ours: true, plain: true };
