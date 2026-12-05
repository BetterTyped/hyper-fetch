/**
 * The same three calls written the idiomatic way for every HTTP client: read one user, read a list, create a user.
 * Each client is imported lazily so a child process loads only the library it measures.
 *
 * An HTTP client is what HyperFetch calls an adapter, so its rows call the adapter and nothing above it: no dispatcher,
 * queue, cache or deduplication. `request.send()` is timed against the libraries that have those, in the data suite.
 */
import type { ClientInstance, RequestInstance } from "@hyper-fetch/core";

import type { User } from "../../shared/fixtures";

/**
 * Runs a request through the adapter alone, the way the dispatcher calls it: an abort controller for the request, the
 * adapter, and the controller removed again.
 */
const adapterOnly = (client: ClientInstance) => {
  let count = 0;
  return async (request: RequestInstance) => {
    count += 1;
    const requestId = `bench-${count}`;
    client.requestManager.addAbortController(request.abortKey, requestId);
    const response = await client.adapter.fetch(request, requestId);
    client.requestManager.removeAbortController(request.abortKey, requestId);
    return response;
  };
};

export type HttpClient = {
  get: (id: number) => Promise<User>;
  list: (limit: number) => Promise<User[]>;
  post: (body: { name: string }) => Promise<User>;
};

export type ClientFactory = (url: string, options: { stub: boolean }) => Promise<HttpClient>;

const json = async <T>(response: Response) => (await response.json()) as T;

export const httpClients: Record<string, ClientFactory> = {
  fetch: async (url) => ({
    get: async (id) => json(await fetch(`${url}/users/${id}`)),
    list: async (limit) => json(await fetch(`${url}/users?limit=${limit}`)),
    post: async (body) =>
      json(
        await fetch(`${url}/users`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
  }),

  "hyper-fetch": async (url) => {
    const { createClient } = await import("@hyper-fetch/core");
    const client = createClient({ url });
    const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
    const getUsers = client.createRequest<{ response: User[]; queryParams: { limit: number } }>()({
      endpoint: "/users",
    });
    const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({
      endpoint: "/users",
      method: "POST",
    });
    const call = adapterOnly(client);
    return {
      get: async (id) => (await call(getUser.setParams({ userId: id }))).data as User,
      list: async (limit) => (await call(getUsers.setQueryParams({ limit }))).data as User[],
      post: async (body) => (await call(createUser.setPayload(body))).data as User,
    };
  },

  "hyper-fetch-axios": async (url) => {
    const { createClient } = await import("@hyper-fetch/core");
    const { AxiosAdapter } = await import("@hyper-fetch/axios");
    const client = createClient({ url }).setAdapter(AxiosAdapter);
    const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });
    const getUsers = client.createRequest<{ response: User[]; queryParams: { limit: number } }>()({
      endpoint: "/users",
    });
    const createUser = client.createRequest<{ response: User; payload: { name: string } }>()({
      endpoint: "/users",
      method: "POST",
    });
    const call = adapterOnly(client);
    return {
      get: async (id) => (await call(getUser.setParams({ userId: id }))).data as User,
      list: async (limit) => (await call(getUsers.setQueryParams({ limit }))).data as User[],
      post: async (body) => (await call(createUser.setPayload(body))).data as User,
    };
  },

  axios: async (url, { stub }) => {
    const { default: axios } = await import("axios");
    // With a stubbed transport axios has to go through fetch too, otherwise it would use Node's http module
    const instance = axios.create({ baseURL: url, ...(stub ? { adapter: "fetch" as const } : {}) });
    return {
      get: async (id) => (await instance.get<User>(`/users/${id}`)).data,
      list: async (limit) => (await instance.get<User[]>("/users", { params: { limit } })).data,
      post: async (body) => (await instance.post<User>("/users", body)).data,
    };
  },

  ky: async (url) => {
    const { default: ky } = await import("ky");
    const api = ky.create({ baseUrl: url, retry: 0 });
    return {
      get: async (id) => api.get(`users/${id}`).json<User>(),
      list: async (limit) => api.get("users", { searchParams: { limit } }).json<User[]>(),
      post: async (body) => api.post("users", { json: body }).json<User>(),
    };
  },

  ofetch: async (url) => {
    const { ofetch } = await import("ofetch");
    const api = ofetch.create({ baseURL: url, retry: 0 });
    return {
      get: async (id) => api<User>(`/users/${id}`),
      list: async (limit) => api<User[]>("/users", { query: { limit } }),
      post: async (body) => api<User>("/users", { method: "POST", body }),
    };
  },

  wretch: async (url) => {
    const { default: wretch } = await import("wretch");
    const { default: QueryStringAddon } = await import("wretch/addons/queryString");
    const api = wretch(url).addon(QueryStringAddon);
    return {
      get: async (id) => api.get(`/users/${id}`).json<User>(),
      list: async (limit) => api.query({ limit }).get("/users").json<User[]>(),
      post: async (body) => api.post(body, "/users").json<User>(),
    };
  },

  got: async (url) => {
    const { default: got } = await import("got");
    const api = got.extend({ prefixUrl: url, retry: { limit: 0 } });
    return {
      get: async (id) => api.get(`users/${id}`).json<User>(),
      list: async (limit) => api.get("users", { searchParams: { limit } }).json<User[]>(),
      post: async (body) => api.post("users", { json: body }).json<User>(),
    };
  },
};

/** Clients that can run over the stubbed `fetch`. got only speaks Node's http module. */
export const stubbable = Object.keys(httpClients).filter((id) => id !== "got" && id !== "hyper-fetch-axios");
