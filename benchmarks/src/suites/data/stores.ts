/**
 * Data layers with a cache, written the idiomatic way for each library, outside React. Every one of them sends its
 * requests with `fetch` to the same server, so the rows differ only in the library:
 * - `read(id)` returns cached data when there is some, otherwise fetches (and deduplicates concurrent reads).
 * - `request(id)` always goes to the server, stores the answer in the cache and returns it.
 * - `write(id, user)` puts data in the cache without a request.
 */
import type { User } from "../../shared/fixtures";
import { cacheEntry } from "../../shared/hf-cache";

export type DataStore = {
  read: (id: number) => Promise<User>;
  request: (id: number) => Promise<User>;
  write?: (id: number, user: User) => void;
};

export type StoreFactory = (url: string) => Promise<DataStore>;

const USER_FIELDS = `id version name username email phone website
  address { street suite city zipcode geo { lat lng } }
  company { name catchPhrase bs } tags`;

export const stores: Record<string, StoreFactory> = {
  "hyper-fetch": async (url) => {
    const { createClient } = await import("@hyper-fetch/core");
    // Node defaults to server mode, which caches nothing. Browsers run in client mode.
    const client = createClient({ url, mode: "client" });
    const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
    return {
      read: async (id) => (await getUser.send({ params: { userId: id }, cachePolicy: "cache-first" })).data as User,
      request: async (id) => (await getUser.send({ params: { userId: id } })).data as User,
      write: (id, user) => {
        client.cache.set(getUser.setParams({ userId: id }), cacheEntry(user, client.adapter.defaultExtra));
      },
    };
  },

  "tanstack-query": async (url) => {
    const { QueryClient } = await import("@tanstack/query-core");
    const queryClient = new QueryClient();
    const queryFn = async (id: number) => (await (await fetch(`${url}/users/${id}`)).json()) as User;
    return {
      read: (id) => queryClient.fetchQuery({ queryKey: ["user", id], queryFn: () => queryFn(id), staleTime: Infinity }),
      request: (id) => queryClient.fetchQuery({ queryKey: ["user", id], queryFn: () => queryFn(id), staleTime: 0 }),
      write: (id, user) => {
        queryClient.setQueryData(["user", id], user);
      },
    };
  },

  /*
   * SWR reads data with `useSWR`, so outside a component it is driven with the calls it has for that: `preload` starts
   * a request and shares it between the callers of a key, `mutate` writes a result into the cache, and the cache is the
   * default one a hook would read. `preload` does nothing where there is no `window`, so this process gets one.
   */
  swr: async (url) => {
    (globalThis as { window?: unknown }).window ??= globalThis;
    const { SWRConfig, mutate, preload } = await import("swr");
    const { cache } = SWRConfig.defaultValue;
    const key = (id: number) => `/users/${id}`;
    const queryFn = async (path: string) => (await (await fetch(`${url}${path}`)).json()) as User;
    const request = async (path: string) => (await mutate(path, queryFn(path), { revalidate: false })) as User;
    return {
      read: async (id) => (cache.get(key(id))?.data as User | undefined) ?? (await preload(key(id), request)),
      request: (id) => request(key(id)),
      write: (id, user) => {
        void mutate(key(id), user, { revalidate: false });
      },
    };
  },

  "rtk-query": async (url) => {
    const { configureStore } = await import("@reduxjs/toolkit");
    const { createApi, fetchBaseQuery } = await import("@reduxjs/toolkit/query");
    const api = createApi({
      baseQuery: fetchBaseQuery({ baseUrl: url }),
      endpoints: (build) => ({ getUser: build.query<User, number>({ query: (id) => `/users/${id}` }) }),
    });
    const store = configureStore({
      reducer: { [api.reducerPath]: api.reducer },
      middleware: (getDefault) => getDefault().concat(api.middleware),
    });
    return {
      read: async (id) => {
        const subscription = store.dispatch(api.endpoints.getUser.initiate(id));
        const data = await subscription.unwrap();
        subscription.unsubscribe();
        return data;
      },
      request: async (id) => {
        const subscription = store.dispatch(api.endpoints.getUser.initiate(id, { forceRefetch: true }));
        const data = await subscription.unwrap();
        subscription.unsubscribe();
        return data;
      },
      write: (id, user) => {
        store.dispatch(api.util.upsertQueryData("getUser", id, user));
      },
    };
  },

  apollo: async (url) => {
    const { ApolloClient, InMemoryCache, HttpLink, gql } = await import("@apollo/client");
    const client = new ApolloClient({ link: new HttpLink({ uri: `${url}/graphql` }), cache: new InMemoryCache() });
    const query = gql`query GetUser($id: ID!) { user(id: $id) { ${USER_FIELDS} } }`;
    return {
      read: async (id) =>
        ((await client.query({ query, variables: { id }, fetchPolicy: "cache-first" })).data as { user: User }).user,
      request: async (id) =>
        ((await client.query({ query, variables: { id }, fetchPolicy: "network-only" })).data as { user: User }).user,
      write: (id, user) => {
        client.cache.writeQuery({ query, variables: { id }, data: { user: withTypename(user) } });
      },
    };
  },

  urql: async (url) => {
    const { Client, cacheExchange, fetchExchange, gql } = await import("@urql/core");
    const client = new Client({ url: `${url}/graphql`, exchanges: [cacheExchange, fetchExchange] });
    const query = gql`query GetUser($id: ID!) { user(id: $id) { ${USER_FIELDS} } }`;
    return {
      read: async (id) =>
        ((await client.query(query, { id }, { requestPolicy: "cache-first" }).toPromise()).data as { user: User }).user,
      request: async (id) =>
        ((await client.query(query, { id }, { requestPolicy: "network-only" }).toPromise()).data as { user: User })
          .user,
    };
  },

  /* urql with a normalized cache, optimistic updates and retries: what Apollo Client and HyperFetch have built in */
  "urql-graphcache": async (url) => {
    const { Client, fetchExchange, gql } = await import("@urql/core");
    const { cacheExchange } = await import("@urql/exchange-graphcache");
    const { retryExchange } = await import("@urql/exchange-retry");
    const client = new Client({
      url: `${url}/graphql`,
      exchanges: [cacheExchange({}), retryExchange({}), fetchExchange],
    });
    const query = gql`query GetUser($id: ID!) { user(id: $id) { ${USER_FIELDS} } }`;
    return {
      read: async (id) =>
        ((await client.query(query, { id }, { requestPolicy: "cache-first" }).toPromise()).data as { user: User }).user,
      request: async (id) =>
        ((await client.query(query, { id }, { requestPolicy: "network-only" }).toPromise()).data as { user: User })
          .user,
    };
  },

  "hyper-fetch-graphql": async (url) => {
    const { createClient } = await import("@hyper-fetch/core");
    const { GraphqlAdapter } = await import("@hyper-fetch/graphql");
    const { default: gql } = await import("graphql-tag");
    const client = createClient({ url: `${url}/graphql`, mode: "client" }).setAdapter(GraphqlAdapter());
    const getUser = client.createRequest<{ response: { user: User }; payload: { id: number } }>()({
      endpoint: gql`query GetUser($id: ID!) { user(id: $id) { ${USER_FIELDS} } }`,
    });
    return {
      read: async (id) => (await getUser.send({ payload: { id }, cachePolicy: "cache-first" })).data?.user as User,
      request: async (id) => (await getUser.send({ payload: { id } })).data?.user as User,
      write: (id, user) => {
        client.cache.set(getUser.setPayload({ id }), cacheEntry({ user }, client.adapter.defaultExtra));
      },
    };
  },
};

const withTypename = (u: User) => ({
  ...u,
  __typename: "User",
  address: { ...u.address, __typename: "Address", geo: { ...u.address.geo, __typename: "Geo" } },
  company: { ...u.company, __typename: "Company" },
});
