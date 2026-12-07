import { Client } from "@hyper-fetch/core";
import { GraphqlAdapter, GraphqlMethod } from "adapter";
import gql from "graphql-tag";

const url = "https://shared-base-url/graphql";

/**
 * A query only reads, so identical queries which are in flight at the same time share one network call - the same
 * way the GET requests of the HTTP adapter do. A mutation changes data and every call of it has to reach the server.
 */
describe("Graphql Adapter [ Deduplication ]", () => {
  let client = new Client({ url }).setAdapter(GraphqlAdapter());
  let fetchSpy = vi.spyOn(globalThis, "fetch");

  const respond = () => {
    fetchSpy.mockImplementation(async () => Response.json({ data: { user: { name: "Ann" } } }));
  };

  beforeEach(() => {
    client = new Client({ url }).setAdapter(GraphqlAdapter());
    fetchSpy = vi.spyOn(globalThis, "fetch");
    respond();
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe("when the default is picked for a request", () => {
    it.each([
      ["a named query", "query GetUser { user { name } }"],
      ["a query with variables", "query GetUser($id: ID!) { user(id: $id) { name } }"],
      ["an anonymous query", "{ user { name } }"],
      ["a query which follows its fragment", "fragment Name on User { name } query GetUser { user { ...Name } }"],
      ["a query followed by a mutation", "query GetUser { user { name } } mutation Save { save { name } }"],
    ])("should deduplicate %s", (_name, document) => {
      const request = client.createRequest()({ endpoint: document as string });

      expect(request.deduplicate).toBe(true);
    });

    it.each([
      ["a mutation", "mutation Save { save { name } }"],
      ["a mutation which follows its fragment", "fragment Name on User { name } mutation Save { save { ...Name } }"],
      ["a mutation followed by a query", "mutation Save { save { name } } query GetUser { user { name } }"],
      ["a subscription", "subscription OnUser { user { name } }"],
      ["a document which does not parse", "query GetUser {"],
      ["a document with fragments only", "fragment Name on User { name }"],
      ["an empty document", ""],
    ])("should not deduplicate %s", (_name, document) => {
      const request = client.createRequest()({ endpoint: document as string });

      expect(request.deduplicate).toBe(false);
    });

    it("should deduplicate a query passed as a syntax tree", () => {
      const request = client.createRequest()({
        endpoint: gql`
          query GetUser {
            user {
              name
            }
          }
        `,
      });

      expect(request.deduplicate).toBe(true);
    });

    it("should not deduplicate a mutation passed as a syntax tree", () => {
      const request = client.createRequest()({
        endpoint: gql`
          mutation Save {
            save {
              name
            }
          }
        `,
      });

      expect(request.deduplicate).toBe(false);
    });

    it("should read the operation from the document option", () => {
      const query = client.createRequest()({ endpoint: "/users", document: "query GetUser { user { name } }" });
      const mutation = client.createRequest()({ endpoint: "/users", document: "mutation Save { save { name } }" });

      expect(query.deduplicate).toBe(true);
      expect(mutation.deduplicate).toBe(false);
    });

    it("should deduplicate a query sent with GET", () => {
      const request = client.createRequest()({
        endpoint: "query GetUser { user { name } }" as string,
        method: GraphqlMethod.GET,
      });

      expect(request.deduplicate).toBe(true);
    });

    it("should keep the deduplication turned off on the request", () => {
      const request = client.createRequest()({
        endpoint: "query GetUser { user { name } }" as string,
        deduplicate: false,
      });

      expect(request.deduplicate).toBe(false);
    });

    it("should keep the deduplication turned on for a mutation on the request", () => {
      const request = client.createRequest()({
        endpoint: "mutation Save { save { name } }" as string,
        deduplicate: true,
      });

      expect(request.deduplicate).toBe(true);
    });

    it("should keep the default on the clones of the request", () => {
      const request = client.createRequest<{ payload: { id: number } }>()({
        endpoint: "query GetUser($id: ID!) { user(id: $id) { name } }" as string,
      });

      expect(request.setPayload({ id: 1 }).deduplicate).toBe(true);
      expect(request.setDeduplicate(false).setPayload({ id: 1 }).deduplicate).toBe(false);
    });
  });

  describe("when identical queries are sent at the same time", () => {
    it("should send one request", async () => {
      const request = client.createRequest()({ endpoint: "query GetUser { user { name } }" as string });

      const responses = await Promise.all([request.send(), request.send(), request.send()]);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(responses.map((response) => response.data)).toStrictEqual([
        { user: { name: "Ann" } },
        { user: { name: "Ann" } },
        { user: { name: "Ann" } },
      ]);
    });

    it("should send one request for the same variables", async () => {
      const request = client.createRequest<{ payload: { id: number } }>()({
        endpoint: "query GetUser($id: ID!) { user(id: $id) { name } }" as string,
      });

      await Promise.all([request.send({ payload: { id: 1 } }), request.send({ payload: { id: 1 } })]);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("should send a request for each set of variables", async () => {
      const request = client.createRequest<{ payload: { id: number } }>()({
        endpoint: "query GetUser($id: ID!) { user(id: $id) { name } }" as string,
      });

      await Promise.all([request.send({ payload: { id: 1 } }), request.send({ payload: { id: 2 } })]);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("should send a request for each query", async () => {
      const first = client.createRequest()({ endpoint: "query GetUser { user { name } }" as string });
      const second = client.createRequest()({ endpoint: "query GetUser { user { email } }" as string });

      await Promise.all([first.send(), second.send()]);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("should send a new request once the previous one is finished", async () => {
      const request = client.createRequest()({ endpoint: "query GetUser { user { name } }" as string });

      await request.send();
      await request.send();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("should send every request when the deduplication is turned off", async () => {
      const request = client.createRequest()({
        endpoint: "query GetUser { user { name } }" as string,
        deduplicate: false,
      });

      await Promise.all([request.send(), request.send()]);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("when identical mutations are sent at the same time", () => {
    it("should send every one of them", async () => {
      const request = client.createRequest<{ payload: { name: string } }>()({
        endpoint: "mutation Save($name: String!) { save(name: $name) { name } }" as string,
      });

      await Promise.all([request.send({ payload: { name: "Ann" } }), request.send({ payload: { name: "Ann" } })]);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });
});
