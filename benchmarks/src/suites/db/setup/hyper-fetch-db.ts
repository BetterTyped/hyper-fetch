/**
 * `@hyper-fetch/db` as its guides set it up: requests of a client, collections that load and write through them, and a
 * db. Used by the Node store and by the React page.
 *
 * The client gets an adapter that answers from the in-process server instead of `fetch`. It is the public way to plug
 * in a transport (`new Adapter().setFetcher`); `request.setMock()` would add about 40 ms to every request. Its payload
 * mapper hands the payload over as it is, as TanStack DB's handlers hand theirs to the server, instead of turning it
 * into JSON that the server would have to parse back.
 */
import { Adapter, Client, defaultMapper } from "@hyper-fetch/core";
import { type TransactionWrite, collection, createDb, rowType } from "@hyper-fetch/db";

import type { Issue, User } from "../fixture";
import { type Server, tick } from "../server";

const idOf = (endpoint: string) => Number(endpoint.slice(endpoint.lastIndexOf("/") + 1));

/** Routes a request to the server the way an HTTP server routes a path */
const route = (server: Server, method: string, endpoint: string, payload: unknown): unknown => {
  if (method === "GET" && endpoint === "/issues") return server.listIssues();
  if (method === "GET" && endpoint === "/users") return server.listUsers();
  if (method === "POST" && endpoint === "/issues/bulk") {
    const { mutations } = payload as { mutations: TransactionWrite[] };
    return server.insertIssues(mutations.map((mutation) => mutation.values as Issue));
  }
  if (method === "PATCH" && endpoint.startsWith("/issues/")) {
    return server.updateIssue(idOf(endpoint), payload as Partial<Issue>);
  }
  if (method === "DELETE" && endpoint.startsWith("/issues/")) {
    server.deleteIssue(idOf(endpoint));
    return null;
  }
  if (method === "PATCH" && endpoint.startsWith("/users/")) {
    return server.updateUser(idOf(endpoint), payload as Partial<User>);
  }
  throw new Error(`No route for ${method} ${endpoint}`);
};

export const createHyperFetchDb = (server: Server) => {
  const adapter = new Adapter<
    Record<string, never>,
    "GET" | "POST" | "PATCH" | "DELETE",
    number,
    Record<string, never>
  >({
    name: "in-process",
    defaultMethod: "GET",
    defaultExtra: {},
    systemErrorStatus: 0,
    systemErrorExtra: {},
  })
    .setPayloadMapper(defaultMapper)
    .setFetcher(({ request, payload, onSuccess, onError }) => {
      void tick().then(() => {
        try {
          const data = route(server, request.method, request.endpoint, payload);
          onSuccess({ data, status: 200, extra: {} });
        } catch (error) {
          onError({ error, status: 500, extra: {} });
        }
      });
    });

  /* Browsers run in client mode on their own; Node would pick server mode, which caches nothing */
  const client = new Client({ url: "http://bench.local", mode: "client" }).setAdapter(adapter);
  const getIssues = client.createRequest<{ response: Issue[] }>()({ endpoint: "/issues" });
  const getUsers = client.createRequest<{ response: User[] }>()({ endpoint: "/users" });
  const updateIssue = client.createRequest<{ response: Issue; payload: Partial<Issue> }>()({
    endpoint: "/issues/:id",
    method: "PATCH",
  });
  const deleteIssue = client.createRequest<{ response: null }>()({ endpoint: "/issues/:id", method: "DELETE" });
  const insertIssues = client.createRequest<{ response: Issue[]; payload: { mutations: TransactionWrite[] } }>()({
    endpoint: "/issues/bulk",
    method: "POST",
  });
  const updateUser = client.createRequest<{ response: User; payload: Partial<User> }>()({
    endpoint: "/users/:id",
    method: "PATCH",
  });

  const issue = collection(rowType<Issue>(), { key: "id" })
    .load(getIssues)
    .mutate({
      update: { request: updateIssue, map: (id, changes) => ({ params: { id }, payload: changes }) },
      delete: { request: deleteIssue, map: (id) => ({ params: { id } }) },
    });
  const user = collection(rowType<User>(), { key: "id" })
    .load(getUsers)
    .mutate({ update: { request: updateUser, map: (id, changes) => ({ params: { id }, payload: changes }) } });

  /* Many inserts in one request is a named transaction: `db.transaction("insertIssues", ...)` */
  return createDb(
    { issue, user },
    { transactions: { insertIssues: { mutationFn: ({ mutations }) => insertIssues.setPayload({ mutations }) } } },
  );
};

export type HyperFetchDb = ReturnType<typeof createHyperFetchDb>;
