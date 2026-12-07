import { Client } from "@hyper-fetch/core";
import { GraphqlAdapter, getGqlOperationName, gqlEndpointNameMapper, gqlRequestKeyMapper } from "adapter";
import type * as Graphql from "graphql";
import { parse, print } from "graphql";
import gql from "graphql-tag";

vi.mock("graphql", async (importOriginal) => {
  const graphql = await importOriginal<typeof Graphql>();
  return { ...graphql, parse: vi.fn(graphql.parse), print: vi.fn(graphql.print) };
});

const url = "https://shared-base-url/graphql";

/**
 * The name, the operation and the fingerprint of a document are read from its syntax tree. A document is the same
 * text for every request, clone and call made with it, so it is parsed and printed once.
 */
describe("Graphql Adapter [ Parse cache ]", () => {
  const parseSpy = vi.mocked(parse);
  const printSpy = vi.mocked(print);
  let client = new Client({ url }).setAdapter(GraphqlAdapter());
  let fetchSpy = vi.spyOn(globalThis, "fetch");
  let count = 0;

  /** A document no other test has used, so nothing about it is known yet */
  const createDocument = (operation = "query") => {
    count += 1;
    return `${operation} Unique${count} { user${count} { name } }` as string;
  };

  beforeEach(() => {
    client = new Client({ url }).setAdapter(GraphqlAdapter());
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: { user: {} } }));
    parseSpy.mockClear();
    printSpy.mockClear();
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe("when a document is a string", () => {
    it("should parse it once when the request is created", () => {
      client.createRequest()({ endpoint: createDocument() });

      expect(parseSpy).toHaveBeenCalledTimes(1);
    });

    it("should not parse it again for the clones of the request", () => {
      const request = client.createRequest<{ payload: { id: number } }>()({ endpoint: createDocument() });
      parseSpy.mockClear();

      request.setPayload({ id: 1 }).setHeaders({ authorization: "token" }).setQueryParams({ page: 1 });

      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should not parse it again when the request is sent", async () => {
      const request = client.createRequest()({ endpoint: createDocument() });
      parseSpy.mockClear();

      await request.send();
      await request.send();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should not parse it again for other requests with the same document", () => {
      const document = createDocument();
      client.createRequest()({ endpoint: document });
      parseSpy.mockClear();

      client.createRequest()({ endpoint: document });
      new Client({ url }).setAdapter(GraphqlAdapter()).createRequest()({ endpoint: document });

      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should not parse it again for the document option", () => {
      const document = createDocument();
      client.createRequest()({ endpoint: "/users", document });
      parseSpy.mockClear();

      client.createRequest()({ endpoint: "/accounts", document });

      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should not parse it again for the helpers", () => {
      const document = createDocument();
      const request = client.createRequest()({ endpoint: document });
      parseSpy.mockClear();

      getGqlOperationName(document);
      gqlEndpointNameMapper(document);
      gqlRequestKeyMapper(request);

      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should give the same name, operation name and keys every time", () => {
      const document = createDocument();
      const first = client.createRequest()({ endpoint: document });
      const second = client.createRequest()({ endpoint: document });

      expect(second.cacheKey).toBe(first.cacheKey);
      expect(second.queryKey).toBe(first.queryKey);
      expect(second.abortKey).toBe(first.abortKey);
      expect(getGqlOperationName(document)).toBe(`Unique${count}`);
      expect(gqlEndpointNameMapper(document)).toBe(`Unique${count}`);
    });

    it("should send the document as it was written", async () => {
      const document = createDocument();

      await client.createRequest()({ endpoint: document }).send();

      const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(body).toStrictEqual({ query: document, operationName: `Unique${count}` });
    });
  });

  describe("when a document does not parse", () => {
    it("should try to parse it once", () => {
      count += 1;
      const document = `query Broken${count} {` as string;

      client.createRequest()({ endpoint: document });
      client.createRequest()({ endpoint: document });
      getGqlOperationName(document);

      expect(parseSpy).toHaveBeenCalledTimes(1);
    });

    it("should keep the fallback name and no operation name", () => {
      count += 1;
      const document = `query Broken${count} {` as string;

      expect(gqlEndpointNameMapper(document)).toBe(`Broken${count}`);
      expect(gqlEndpointNameMapper(document)).toBe(`Broken${count}`);
      expect(getGqlOperationName(document)).toBeUndefined();
    });
  });

  describe("when a document is a syntax tree", () => {
    const createNode = () => gql(createDocument());

    it("should not parse it when it is passed with the document option", () => {
      const document = createNode();
      parseSpy.mockClear();

      client.createRequest()({ endpoint: "/users", document });
      client.createRequest()({ endpoint: "/users", document }).setQueryParams({ page: 1 });

      expect(parseSpy).not.toHaveBeenCalled();
    });

    it("should parse its text once when it is passed as the endpoint", () => {
      // The endpoint of a request is the printed document
      const document = createNode();
      parseSpy.mockClear();

      const request = client.createRequest()({ endpoint: document });
      request.setQueryParams({ page: 1 });
      client.createRequest()({ endpoint: document });

      expect(parseSpy).toHaveBeenCalledTimes(1);
    });

    it("should print it once for the requests, their clones and their calls", async () => {
      const document = createNode();
      const request = client.createRequest<{ payload: { id: number } }>()({ endpoint: document });

      await request.setPayload({ id: 1 }).send();
      await request.setPayload({ id: 2 }).send();
      client.createRequest()({ endpoint: document });

      expect(printSpy).toHaveBeenCalledTimes(1);
    });

    it("should send the printed document", async () => {
      const document = createNode();

      await client.createRequest()({ endpoint: document }).send();

      const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(body.query).toContain(`query Unique${count}`);
      expect(body.operationName).toBe(`Unique${count}`);
    });
  });

  describe("when many different documents are used", () => {
    it("should forget the oldest ones instead of keeping all of them", () => {
      const first = createDocument();
      getGqlOperationName(first);
      // Far more documents than an application has - like queries built from user input
      for (let index = 0; index < 5000; index += 1) {
        getGqlOperationName(createDocument());
      }
      parseSpy.mockClear();

      const name = getGqlOperationName(first);

      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(name).toBe(first.split(" ")[1]);
    });

    it("should keep the documents which were used lately", () => {
      const documents = Array.from({ length: 50 }, () => createDocument());
      documents.forEach((document) => getGqlOperationName(document));
      parseSpy.mockClear();

      documents.forEach((document) => getGqlOperationName(document));

      expect(parseSpy).not.toHaveBeenCalled();
    });
  });
});
