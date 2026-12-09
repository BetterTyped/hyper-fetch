/**
 * Live queries after writes that change several rows at once, such as a transaction: the result is the one a full
 * rebuild gives, and every listener sees the final rows, joined rows included, at every emit.
 */
import { collection, createDb, inArray, rowType } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createApi, createHttpClient } from "../utils/fixtures";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

type Item = { id: number; score: number; title: string };
type Node = { id: number; parent: number | null; score: number; title: string };

const setupItems = (scores: number[]) => {
  const client = createHttpClient();
  const api = createApi(server);
  const getItems = client.createRequest<{ response: Item[] }>()({ endpoint: "/items" });
  const updateItem = client.createRequest<{ response: Item; payload: Partial<Item> }>()({
    endpoint: "/items/:id",
    method: "PATCH",
  });
  const deleteItem = client.createRequest<{ response: null }>()({ endpoint: "/items/:id", method: "DELETE" });
  const table = new Map(scores.map((score, index) => [index + 1, { id: index + 1, score, title: `t${index + 1}` }]));
  api.get("/items", () => ({ data: [...table.values()] }));
  api.patch("/items/:id", ({ params, body }) => {
    const row = { ...table.get(Number(params.id))!, ...(body as Partial<Item>) };
    table.set(row.id, row);
    return { data: row };
  });
  api.delete("/items/:id", ({ params }) => {
    table.delete(Number(params.id));
    return { data: null };
  });
  const items = collection(rowType<Item>(), { key: "id" })
    .load(getItems)
    .mutate({
      update: { request: updateItem, map: (id, changes) => ({ params: { id }, payload: changes }) },
      delete: { request: deleteItem, map: (id) => ({ params: { id } }) },
    });
  return createDb({ item: items });
};

const ids = (data: unknown) => (data as { id: number }[]).map((row) => row.id);

describe("Live results [ Batches ]", () => {
  beforeAll(() => startServer());
  beforeEach(() => resetMocks());
  afterAll(() => stopServer());

  it("should show the first rows of the order when a transaction moves rows into and out of a limited result", async () => {
    const db = setupItems([10, 20, 30, 40, 50]);
    const query = db.item.orderBy((row) => row.score, "asc").limit(2);
    const stop = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.transaction((tx) => {
      tx.item.update(4, { score: 5 });
      tx.item.update(5, { score: 15 });
      tx.item.delete(1);
    });

    expect(ids(query.getSnapshot().data)).toStrictEqual([4, 5]);
    await write;
    expect(ids(query.getSnapshot().data)).toStrictEqual([4, 5]);
    stop();
    db.destroy();
  });

  it("should place every row of a transaction by the values the transaction left", async () => {
    const db = setupItems([10, 20, 30, 40, 50]);
    const query = db.item.orderBy((row) => row.score, "asc");
    const stop = query.subscribe(() => {});
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

    const write = db.transaction((tx) => {
      tx.item.update(5, { score: 45 });
      tx.item.update(3, { score: 100 });
    });

    expect(ids(query.getSnapshot().data)).toStrictEqual([1, 2, 4, 5, 3]);
    await write;
    stop();
    db.destroy();
  });

  it.each([
    ["shows", false],
    ["only joins", true],
  ])("should give listeners the new joined row when a write changes a row the query %s", async (_, filtered) => {
    const client = createHttpClient();
    const api = createApi(server);
    const getNodes = client.createRequest<{ response: Node[] }>()({ endpoint: "/nodes" });
    const updateNode = client.createRequest<{ response: Node; payload: Partial<Node> }>()({
      endpoint: "/nodes/:id",
      method: "PATCH",
    });
    api.get("/nodes", () => ({
      data: [
        { id: 1, parent: 2, score: 1, title: "child" },
        { id: 2, parent: null, score: 2, title: "parent" },
      ],
    }));
    api.patch("/nodes/:id", ({ params, body }) => ({
      data: { id: Number(params.id), parent: null, score: 2, ...(body as Partial<Node>) },
    }));
    const nodes = collection(rowType<Node>(), { key: "id" })
      .load(getNodes)
      .mutate({ update: { request: updateNode, map: (id, changes) => ({ params: { id }, payload: changes }) } });
    const db = createDb({ node: nodes });
    const query = db.node
      .where((row) => inArray(row.id, filtered ? [1] : [1, 2]))
      .orderBy((row) => row.score, "asc")
      .join("parentRow", db.node, (row) => row.parent);
    const seen: string[] = [];
    const stop = query.subscribe(() => {
      const data = query.getSnapshot().data as (Node & { parentRow?: Node })[] | undefined;
      seen.push(JSON.stringify(data?.map((row) => [row.title, row.parentRow?.title ?? null])));
    });
    await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
    seen.length = 0;

    const write = db.node.update(2, { title: "renamed" });

    expect(seen.length).toBeGreaterThan(0);
    const expected = filtered
      ? [["child", "renamed"]]
      : [
          ["child", "renamed"],
          ["renamed", null],
        ];
    expect(new Set(seen)).toStrictEqual(new Set([JSON.stringify(expected)]));
    await write;
    stop();
    db.destroy();
  });
});
