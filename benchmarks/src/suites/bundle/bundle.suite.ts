import { build } from "esbuild";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import { singleCopies } from "../../shared/esbuild";
import { type BarMetric, log, root, round, saveResult } from "../../shared/harness";

/**
 * What each library adds to a browser bundle for the same small app, minified and compressed the way a CDN serves it.
 * React itself is left out of every bundle, so only the library is counted.
 */
/** `chart: false` keeps a measurement in `results/bundle.json` without drawing it */
type Entry = { lib: string; code: string; tag?: string; chart?: false };

const USER = "type User = { id: number; name: string };";

const http: Entry[] = [
  {
    lib: "hyper-fetch",
    /* The only row here with more than an HTTP client in it, so the chart says so */
    tag: "with cache and request queues",
    code: `import { createClient } from "@hyper-fetch/core";
${USER}
const client = createClient({ url: "/api" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({ endpoint: "/users", method: "POST" });
export const run = async () => [await getUser.send({ params: { userId: 1 } }), await createUser.send({ payload: { name: "a" } })];`,
  },
  {
    lib: "axios",
    code: `import axios from "axios";
${USER}
const api = axios.create({ baseURL: "/api" });
export const run = async () => [await api.get<User>("/users/1"), await api.post<User>("/users", { name: "a" })];`,
  },
  {
    lib: "ky",
    code: `import ky from "ky";
${USER}
const api = ky.create({ baseUrl: "/api/" });
export const run = async () => [await api.get("users/1").json<User>(), await api.post("users", { json: { name: "a" } }).json<User>()];`,
  },
  {
    lib: "ofetch",
    code: `import { ofetch } from "ofetch";
${USER}
const api = ofetch.create({ baseURL: "/api" });
export const run = async () => [await api<User>("/users/1"), await api<User>("/users", { method: "POST", body: { name: "a" } })];`,
  },
  {
    lib: "wretch",
    code: `import wretch from "wretch";
${USER}
const api = wretch("/api");
export const run = async () => [await api.get("/users/1").json<User>(), await api.post({ name: "a" }, "/users").json<User>()];`,
  },
];

/* The same job without React: a client with a cache and deduplication, reading and creating a user */
const data: Entry[] = [
  {
    lib: "hyper-fetch",
    tag: "with fetch",
    code: `import { createClient } from "@hyper-fetch/core";
${USER}
const client = createClient({ url: "/api" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({ endpoint: "/users", method: "POST" });
export const run = async () => [await getUser.send({ params: { userId: 1 } }), await createUser.send({ payload: { name: "a" } })];`,
  },
  {
    lib: "hyper-fetch-axios",
    tag: "with axios",
    code: `import { AxiosAdapter } from "@hyper-fetch/axios";
import { createClient } from "@hyper-fetch/core";
${USER}
const client = createClient({ url: "/api" }).setAdapter(AxiosAdapter);
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({ endpoint: "/users", method: "POST" });
export const run = async () => [await getUser.send({ params: { userId: 1 } }), await createUser.send({ payload: { name: "a" } })];`,
  },
  {
    lib: "tanstack-query",
    tag: "with axios",
    code: `import { MutationObserver, QueryClient } from "@tanstack/query-core";
import axios from "axios";
${USER}
const api = axios.create({ baseURL: "/api" });
const queryClient = new QueryClient();
const create = new MutationObserver(queryClient, { mutationFn: async (body: { name: string }) => (await api.post<User>("/users", body)).data });
export const run = async () => [
  await queryClient.fetchQuery({ queryKey: ["user", 1], queryFn: async () => (await api.get<User>("/users/1")).data }),
  await create.mutate({ name: "a" }),
];`,
  },
  {
    lib: "tanstack-query",
    tag: "with fetch",
    code: `import { MutationObserver, QueryClient } from "@tanstack/query-core";
${USER}
const queryClient = new QueryClient();
const create = new MutationObserver(queryClient, { mutationFn: async (body: { name: string }): Promise<User> => (await fetch("/api/users", { method: "POST", body: JSON.stringify(body) })).json() });
export const run = async () => [
  await queryClient.fetchQuery({ queryKey: ["user", 1], queryFn: async (): Promise<User> => (await fetch("/api/users/1")).json() }),
  await create.mutate({ name: "a" }),
];`,
  },
  {
    lib: "rtk-query",
    tag: "with fetchBaseQuery",
    code: `import { configureStore } from "@reduxjs/toolkit";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query";
${USER}
const api = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: "/api" }),
  endpoints: (build) => ({
    getUser: build.query<User, number>({ query: (id) => "/users/" + id }),
    createUser: build.mutation<User, { name: string }>({ query: (body) => ({ url: "/users", method: "POST", body }) }),
  }),
});
const store = configureStore({ reducer: { [api.reducerPath]: api.reducer }, middleware: (d) => d().concat(api.middleware) });
export const run = async () => [
  await store.dispatch(api.endpoints.getUser.initiate(1)),
  await store.dispatch(api.endpoints.createUser.initiate({ name: "a" })),
];`,
  },
];

const react: Entry[] = [
  {
    lib: "hyper-fetch",
    tag: "with fetch",
    code: `import { createClient } from "@hyper-fetch/core";
import { useFetch, useSubmit } from "@hyper-fetch/react";
${USER}
const client = createClient({ url: "/api" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({ endpoint: "/users", method: "POST" });
export const App = () => {
  const { data } = useFetch(getUser.setParams({ userId: 1 }));
  const { submit } = useSubmit(createUser);
  return <button onClick={() => submit({ payload: { name: "a" } })}>{data?.name}</button>;
};`,
  },
  {
    lib: "hyper-fetch-axios",
    tag: "with axios",
    code: `import { AxiosAdapter } from "@hyper-fetch/axios";
import { createClient } from "@hyper-fetch/core";
import { useFetch, useSubmit } from "@hyper-fetch/react";
${USER}
const client = createClient({ url: "/api" }).setAdapter(AxiosAdapter);
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({ endpoint: "/users", method: "POST" });
export const App = () => {
  const { data } = useFetch(getUser.setParams({ userId: 1 }));
  const { submit } = useSubmit(createUser);
  return <button onClick={() => submit({ payload: { name: "a" } })}>{data?.name}</button>;
};`,
  },
  {
    lib: "tanstack-query",
    tag: "with fetch",
    code: `import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
${USER}
const queryClient = new QueryClient();
const Inner = () => {
  const { data } = useQuery({ queryKey: ["user", 1], queryFn: async (): Promise<User> => (await fetch("/api/users/1")).json() });
  const { mutate } = useMutation({ mutationFn: async (body: { name: string }) => (await fetch("/api/users", { method: "POST", body: JSON.stringify(body) })).json() });
  return <button onClick={() => mutate({ name: "a" })}>{data?.name}</button>;
};
export const App = () => <QueryClientProvider client={queryClient}><Inner /></QueryClientProvider>;`,
  },
  {
    lib: "swr",
    tag: "with fetch",
    code: `import useSWR from "swr";
import useSWRMutation from "swr/mutation";
${USER}
const fetcher = async (url: string): Promise<User> => (await fetch(url)).json();
export const App = () => {
  const { data } = useSWR("/api/users/1", fetcher);
  const { trigger } = useSWRMutation("/api/users", async (url: string, { arg }: { arg: { name: string } }) => (await fetch(url, { method: "POST", body: JSON.stringify(arg) })).json());
  return <button onClick={() => trigger({ name: "a" })}>{data?.name}</button>;
};`,
  },
  {
    lib: "rtk-query",
    tag: "with fetchBaseQuery",
    code: `import { configureStore } from "@reduxjs/toolkit";
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { Provider } from "react-redux";
${USER}
const api = createApi({
  baseQuery: fetchBaseQuery({ baseUrl: "/api" }),
  endpoints: (build) => ({
    getUser: build.query<User, number>({ query: (id) => "/users/" + id }),
    createUser: build.mutation<User, { name: string }>({ query: (body) => ({ url: "/users", method: "POST", body }) }),
  }),
});
const store = configureStore({ reducer: { [api.reducerPath]: api.reducer }, middleware: (d) => d().concat(api.middleware) });
const Inner = () => {
  const { data } = api.useGetUserQuery(1);
  const [create] = api.useCreateUserMutation();
  return <button onClick={() => create({ name: "a" })}>{data?.name}</button>;
};
export const App = () => <Provider store={store}><Inner /></Provider>;`,
  },
  {
    lib: "tanstack-query",
    tag: "with axios",
    code: `import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import axios from "axios";
${USER}
const api = axios.create({ baseURL: "/api" });
const queryClient = new QueryClient();
const Inner = () => {
  const { data } = useQuery({ queryKey: ["user", 1], queryFn: async () => (await api.get<User>("/users/1")).data });
  const { mutate } = useMutation({ mutationFn: async (body: { name: string }) => (await api.post<User>("/users", body)).data });
  return <button onClick={() => mutate({ name: "a" })}>{data?.name}</button>;
};
export const App = () => <QueryClientProvider client={queryClient}><Inner /></QueryClientProvider>;`,
  },
  {
    lib: "swr",
    tag: "with axios",
    code: `import axios from "axios";
import useSWR from "swr";
import useSWRMutation from "swr/mutation";
${USER}
const api = axios.create({ baseURL: "/api" });
export const App = () => {
  const { data } = useSWR("/users/1", async (url: string) => (await api.get<User>(url)).data);
  const { trigger } = useSWRMutation("/users", async (url: string, { arg }: { arg: { name: string } }) => (await api.post<User>(url, arg)).data);
  return <button onClick={() => trigger({ name: "a" })}>{data?.name}</button>;
};`,
  },
];

const reactGraphql: Entry[] = [
  {
    lib: "hyper-fetch-graphql",
    code: `import { createClient } from "@hyper-fetch/core";
import { GraphqlAdapter } from "@hyper-fetch/graphql";
import { useFetch, useSubmit } from "@hyper-fetch/react";
import { gql } from "graphql-tag";
const client = createClient({ url: "/graphql" }).setAdapter(GraphqlAdapter());
const getUser = client.createRequest<{ response: { user: { id: string; name: string } }; payload: { id: number } }>()({
  endpoint: gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`,
});
const createUser = client.createRequest<{ response: { createUser: { id: string; name: string } }; payload: { name: string } }>()({
  endpoint: gql\`mutation CreateUser($name: String!) { createUser(name: $name) { id name } }\`,
});
export const App = () => {
  const { data } = useFetch(getUser.setPayload({ id: 1 }));
  const { submit } = useSubmit(createUser);
  return <button onClick={() => submit({ payload: { name: "a" } })}>{data?.user.name}</button>;
};`,
  },
  {
    lib: "apollo",
    code: `import { ApolloClient, HttpLink, InMemoryCache, gql } from "@apollo/client";
import { ApolloProvider, useMutation, useQuery } from "@apollo/client/react";
const client = new ApolloClient({ link: new HttpLink({ uri: "/graphql" }), cache: new InMemoryCache() });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
const CREATE = gql\`mutation CreateUser($name: String!) { createUser(name: $name) { id name } }\`;
const Inner = () => {
  const { data } = useQuery<{ user: { id: string; name: string } }>(GET, { variables: { id: 1 } });
  const [create] = useMutation(CREATE);
  return <button onClick={() => create({ variables: { name: "a" } })}>{data?.user.name}</button>;
};
export const App = () => <ApolloProvider client={client}><Inner /></ApolloProvider>;`,
  },
  {
    lib: "urql",
    tag: "with Graphcache and retry",
    code: `import { cacheExchange } from "@urql/exchange-graphcache";
import { retryExchange } from "@urql/exchange-retry";
import { Client, Provider, fetchExchange, gql, useMutation, useQuery } from "urql";
const client = new Client({ url: "/graphql", exchanges: [cacheExchange({}), retryExchange({}), fetchExchange] });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
const CREATE = gql\`mutation CreateUser($name: String!) { createUser(name: $name) { id name } }\`;
const Inner = () => {
  const [{ data }] = useQuery<{ user: { id: string; name: string } }>({ query: GET, variables: { id: 1 } });
  const [, create] = useMutation(CREATE);
  return <button onClick={() => create({ name: "a" })}>{data?.user.name}</button>;
};
export const App = () => <Provider value={client}><Inner /></Provider>;`,
  },
  {
    lib: "urql",
    tag: "document cache",
    code: `import { Client, Provider, cacheExchange, fetchExchange, gql, useMutation, useQuery } from "urql";
const client = new Client({ url: "/graphql", exchanges: [cacheExchange, fetchExchange] });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
const CREATE = gql\`mutation CreateUser($name: String!) { createUser(name: $name) { id name } }\`;
const Inner = () => {
  const [{ data }] = useQuery<{ user: { id: string; name: string } }>({ query: GET, variables: { id: 1 } });
  const [, create] = useMutation(CREATE);
  return <button onClick={() => create({ name: "a" })}>{data?.user.name}</button>;
};
export const App = () => <Provider value={client}><Inner /></Provider>;`,
  },
];

const graphql: Entry[] = [
  {
    lib: "hyper-fetch-graphql",
    code: `import { createClient } from "@hyper-fetch/core";
import { GraphqlAdapter } from "@hyper-fetch/graphql";
import { gql } from "graphql-tag";
const client = createClient({ url: "/graphql" }).setAdapter(GraphqlAdapter());
const getUser = client.createRequest<{ response: { user: { id: string; name: string } }; payload: { id: number } }>()({
  endpoint: gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`,
});
export const run = () => getUser.send({ payload: { id: 1 } });`,
  },
  {
    lib: "apollo",
    code: `import { ApolloClient, HttpLink, InMemoryCache, gql } from "@apollo/client";
const client = new ApolloClient({ link: new HttpLink({ uri: "/graphql" }), cache: new InMemoryCache() });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
export const run = () => client.query({ query: GET, variables: { id: 1 } });`,
  },
  {
    lib: "urql",
    tag: "with Graphcache and retry",
    code: `import { Client, fetchExchange, gql } from "@urql/core";
import { cacheExchange } from "@urql/exchange-graphcache";
import { retryExchange } from "@urql/exchange-retry";
const client = new Client({ url: "/graphql", exchanges: [cacheExchange({}), retryExchange({}), fetchExchange] });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
export const run = () => client.query(GET, { id: 1 }).toPromise();`,
  },
  {
    lib: "urql",
    tag: "document cache",
    code: `import { Client, cacheExchange, fetchExchange, gql } from "@urql/core";
const client = new Client({ url: "/graphql", exchanges: [cacheExchange, fetchExchange] });
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
export const run = () => client.query(GET, { id: 1 }).toPromise();`,
  },
  {
    lib: "graphql-request",
    /* A request helper with no cache: recorded for reference, not a row a client with a cache belongs next to */
    tag: "no cache",
    chart: false,
    code: `import { GraphQLClient, gql } from "graphql-request";
const client = new GraphQLClient("/graphql");
const GET = gql\`query GetUser($id: ID!) { user(id: $id) { id name } }\`;
export const run = () => client.request(GET, { id: 1 });`,
  },
];

const measure = async ({ lib, code, tag, chart }: Entry, loader: "ts" | "tsx") => {
  const result = await build({
    stdin: { contents: code, loader, resolveDir: root, sourcefile: `${lib}.${loader}` },
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    treeShaking: true,
    metafile: true,
    define: { "process.env.NODE_ENV": '"production"' },
    /* Production builds of libraries that ship dev and prod variants (Apollo), as Vite and webpack pick them */
    conditions: ["production"],
    external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client"],
    plugins: [singleCopies],
    logLevel: "silent",
  });
  const bytes = result.outputFiles[0].contents;
  const gzip = gzipSync(bytes, { level: 9 }).length;
  const brotli = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  /* Which packages the bytes come from, before compression, so every bar can be traced to what is inside it */
  const packages: Record<string, number> = {};
  for (const [file, { bytesInOutput }] of Object.entries(Object.values(result.metafile.outputs)[0].inputs)) {
    const name =
      file.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules)/)?.[1] ??
      file.match(/packages\/([^/]+)\//)?.[1] ??
      "app";
    packages[name] = (packages[name] ?? 0) + bytesInOutput;
  }
  return { lib, tag, charted: chart !== false, minified: bytes.length, gzip, brotli, packages };
};

const kb = (bytes: number) => round(bytes / 1024, 1);

export const runBundle = async () => {
  const groups = [
    {
      id: "http",
      items: http,
      /* Core is a client with a cache and queues, so its row is in the data layer chart. Plain HTTP clients are
         measured here because the stacks above are built from them. */
      chart: false,
      loader: "ts" as const,
      eyebrow: "Bundle size",
      title: "HTTP client in the browser bundle",
      subtitle: "One GET and one POST, minified and gzipped",
    },
    {
      id: "data",
      items: data,
      loader: "ts" as const,
      eyebrow: "Bundle size",
      title: "Data layer in the bundle, without React",
      subtitle: "Cached read and create of a user, with fetch and with axios, minified and gzipped",
    },
    {
      id: "react",
      items: react,
      loader: "tsx" as const,
      eyebrow: "Bundle size",
      title: "React data fetching stack in the bundle",
      subtitle: "A component that reads and writes a user, with fetch and with axios, minified and gzipped",
    },
    {
      id: "react-graphql",
      items: reactGraphql,
      loader: "tsx" as const,
      eyebrow: "Bundle size",
      title: "React data fetching over GraphQL in the bundle",
      subtitle: "A component with one query and one mutation, minified and gzipped, React excluded",
    },
    {
      id: "graphql",
      items: graphql,
      loader: "ts" as const,
      eyebrow: "Bundle size",
      title: "GraphQL client in the bundle",
      subtitle: "One typed query with a gql document, outside React, minified and gzipped",
    },
  ];

  const metrics: BarMetric[] = [];
  const raw: Record<string, unknown> = {};
  for (const group of groups) {
    const sizes = [];
    for (const item of group.items) {
      log(`bundle ${group.id} ${item.lib}`);
      sizes.push(await measure(item, group.loader));
    }
    raw[group.id] = sizes;
    if ("chart" in group && group.chart === false) continue;
    metrics.push({
      kind: "bar",
      id: `bundle-${group.id}`,
      eyebrow: group.eyebrow,
      title: group.title,
      subtitle: group.subtitle,
      unit: "KB",
      better: "lower",
      entries: sizes
        .filter((s) => s.charted)
        .map((s) => ({
          lib: s.lib,
          tag: s.tag,
          /* Only the size that goes over the wire is drawn: the uncompressed size next to a name reads as the result */
          value: kb(s.gzip),
          label: `${kb(s.gzip)} KB`,
        })),
    });
  }
  return saveResult({ suite: "bundle", metrics, raw });
};
