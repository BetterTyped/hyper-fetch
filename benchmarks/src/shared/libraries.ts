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
  "hyper-fetch-axios": {
    name: "HyperFetch",
    tag: "axios adapter",
    logo: "integration-hyper-fetch.svg",
    color: "#f5a623",
    ours: true,
  },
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
  "graphql-request": { name: "graphql-request", logo: "integration-graphql.svg", color: "#e10098" },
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
};

/** Unknown ids (like operation names in the internals chart) render as plain HyperFetch rows without a logo */
export const library = (id: string): Library & { plain?: boolean } =>
  libraries[id] ?? { name: id, color: "#f5a623", ours: true, plain: true };
