/**
 * Response bodies shared by the local server (Node benches) and the stubbed `fetch` (browser and overhead benches),
 * so every library parses the same bytes.
 */
export type User = {
  id: number;
  version: number;
  name: string;
  username: string;
  email: string;
  phone: string;
  website: string;
  address: { street: string; suite: string; city: string; zipcode: string; geo: { lat: string; lng: string } };
  company: { name: string; catchPhrase: string; bs: string };
  tags: string[];
};

export const user = (id: number, version = 0): User => ({
  id,
  version,
  name: `User ${id}`,
  username: `user_${id}`,
  email: `user${id}@example.com`,
  phone: "1-770-736-8031 x56442",
  website: "hyperfetch.bettertyped.com",
  address: {
    street: "Kulas Light",
    suite: `Apt. ${id}`,
    city: "Gwenborough",
    zipcode: "92998-3874",
    geo: { lat: "-37.3159", lng: "81.1496" },
  },
  company: { name: "Better Typed", catchPhrase: "Fetch anything. Type everything.", bs: "type-safe data exchange" },
  tags: ["admin", "editor", "viewer"],
});

export const users = (count: number, version = 0) => Array.from({ length: count }, (_, i) => user(i + 1, version));

/** Body of a GraphQL response for the operations the benches send */
export const graphqlResponse = (operationName: string | undefined, variables: Record<string, unknown> | undefined) => {
  const version = Number(variables?.version ?? 0);
  if (operationName === "GetUsers") {
    const limit = Number(variables?.limit ?? 100);
    return { data: { users: users(limit, version).map((u) => withTypename(u)) } };
  }
  if (operationName === "CreateUser") {
    return { data: { createUser: withTypename({ ...user(1), name: String(variables?.name ?? "") }) } };
  }
  const id = Number(variables?.id ?? 1);
  return { data: { user: withTypename(user(id, version)) } };
};

const withTypename = (u: User) => ({
  ...u,
  __typename: "User",
  address: { ...u.address, __typename: "Address", geo: { ...u.address.geo, __typename: "Geo" } },
  company: { ...u.company, __typename: "Company" },
});

/**
 * Routes a request the same way the local server does. Returns the JSON body.
 * `serverVersion` overrides the `version` field, so the browser benches can make "the server" return newer data.
 */
export const route = (method: string, url: string, body: string | undefined, serverVersion?: number): unknown => {
  const { pathname, searchParams } = new URL(url, "http://localhost");
  const version = serverVersion ?? Number(searchParams.get("v") ?? 0);
  if (pathname === "/graphql") {
    const parsed = method === "GET" ? fromSearch(searchParams) : JSON.parse(body || "{}");
    const variables = serverVersion === undefined ? parsed.variables : { ...parsed.variables, version: serverVersion };
    return graphqlResponse(parsed.operationName ?? operationFromQuery(parsed.query), variables);
  }
  if (pathname === "/users" && method === "POST") {
    return { ...user(1), ...JSON.parse(body || "{}") };
  }
  if (pathname === "/users") {
    return users(Number(searchParams.get("limit") ?? 100), version);
  }
  const match = pathname.match(/^\/users\/(\d+)$/);
  if (match) {
    return user(Number(match[1]), version);
  }
  return { ok: true };
};

const fromSearch = (searchParams: URLSearchParams) => ({
  query: searchParams.get("query") ?? "",
  operationName: searchParams.get("operationName") ?? undefined,
  variables: JSON.parse(searchParams.get("variables") ?? "{}"),
});

const operationFromQuery = (query: string | undefined) => query?.match(/(?:query|mutation)\s+(\w+)/)?.[1];
