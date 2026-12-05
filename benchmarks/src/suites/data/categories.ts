/**
 * Which libraries are compared with which. Libraries are compared inside their own kind, so every chart has the same
 * transport and the same payload on every row.
 *
 * Timings compare one operation that every row can do. Size, memory once loaded and cold start depend on everything a
 * library brings along, so there TanStack Query, which has a cache and no HTTP client, is shown as the stack an app
 * ships: once with `fetch` and once with axios. HyperFetch gets the same two rows. urql is shown as it comes and with
 * the exchanges that add what the other GraphQL clients have built in.
 */
export type Row = {
  /** Key in `stores` */
  store: string;
  /** Key in `libraries`, for the name and the logo */
  lib: string;
  tag?: string;
};

export type Category = {
  id: "rest" | "graphql";
  name: string;
  /** Rows of the timing charts: one per library */
  libs: string[];
  /** Libraries with a call that writes a result into the cache by hand */
  writable: string[];
  /** Rows of the size, memory and cold start charts */
  stacks: Row[];
};

export const categories: Category[] = [
  {
    id: "rest",
    name: "REST data layers",
    libs: ["hyper-fetch", "tanstack-query", "rtk-query"],
    writable: ["hyper-fetch", "tanstack-query", "rtk-query"],
    stacks: [
      { store: "hyper-fetch", lib: "hyper-fetch", tag: "with fetch" },
      { store: "hyper-fetch-axios", lib: "hyper-fetch-axios", tag: "with axios" },
      { store: "tanstack-query", lib: "tanstack-query", tag: "with fetch" },
      { store: "tanstack-query-axios", lib: "tanstack-query", tag: "with axios" },
      { store: "rtk-query", lib: "rtk-query" },
    ],
  },
  {
    id: "graphql",
    name: "GraphQL clients",
    libs: ["hyper-fetch-graphql", "apollo", "urql"],
    /* urql's document cache has no call that writes a result by hand */
    writable: ["hyper-fetch-graphql", "apollo"],
    stacks: [
      { store: "hyper-fetch-graphql", lib: "hyper-fetch-graphql" },
      { store: "apollo", lib: "apollo" },
      { store: "urql", lib: "urql", tag: "document cache" },
      { store: "urql-graphcache", lib: "urql", tag: "with Graphcache and retry" },
    ],
  },
];
