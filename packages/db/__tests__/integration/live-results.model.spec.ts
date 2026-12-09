/* oxlint-disable no-await-in-loop -- the steps of a model run one after another by design */
/**
 * A model test for how live queries follow writes: random optimistic updates, deletes, and rows the server inserts or
 * changes. After every step each query shows exactly the rows a plain filter, sort and slice of the model gives, the
 * rows that did not change are the same objects, and a query whose rows did not change keeps the same array, so a
 * memoized list renders only what changed. Seeds are fixed, so failures replay.
 */
import { collection, createDb, eq, rowType } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createApi, createHttpClient } from "../utils/fixtures";
import { createRandom } from "../utils/random";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

type Item = { id: number; group: number; score: number; title: string };

const setup = (items: Item[]) => {
  const client = createHttpClient();
  const api = createApi(server);
  const getItems = client.createRequest<{ response: Item[] }>()({ endpoint: "/items" });
  const saveItem = client.createRequest<{ response: Item; payload: Item }>()({ endpoint: "/items", method: "PUT" });
  const updateItem = client.createRequest<{ response: Item; payload: Partial<Item> }>()({
    endpoint: "/items/:id",
    method: "PATCH",
  });
  const deleteItem = client.createRequest<{ response: null }>()({ endpoint: "/items/:id", method: "DELETE" });
  const table = new Map(items.map((row) => [row.id, row]));
  api.get("/items", () => ({ data: [...table.values()] }));
  api.put("/items", ({ body }) => {
    table.set((body as Item).id, body as Item);
    return { data: body };
  });
  api.patch("/items/:id", ({ params, body }) => {
    const row = { ...table.get(Number(params.id))!, ...(body as Partial<Item>) };
    table.set(row.id, row);
    return { data: row };
  });
  api.delete("/items/:id", ({ params }) => {
    table.delete(Number(params.id));
    return { data: null };
  });
  const Items = collection(rowType<Item>(), { key: "id" })
    .load(getItems)
    .ingest(saveItem)
    .mutate({
      update: { request: updateItem, map: (id, changes) => ({ params: { id }, payload: changes }) },
      delete: { request: deleteItem, map: (id) => ({ params: { id } }) },
    });
  const db = createDb({ item: Items });
  /** A row the server inserted or changed, written the way a response of another request writes it */
  const save = (row: Item) => saveItem.setPayload(row).send();
  return { db, table, save };
};

type Shape = { name: string; group?: number; desc: boolean; limit?: number };

const shapes: Shape[] = [
  { name: "every row by score", desc: false },
  { name: "every row of group 1, highest first", group: 1, desc: true },
  { name: "lowest 5", desc: false, limit: 5 },
  { name: "highest 4 of group 2", group: 2, desc: true, limit: 4 },
];

const expected = (rows: Iterable<Item>, shape: Shape) => {
  const matching = [...rows]
    .filter((row) => shape.group === undefined || row.group === shape.group)
    .toSorted((left, right) => (shape.desc ? right.score - left.score : left.score - right.score));
  return shape.limit === undefined ? matching : matching.slice(0, shape.limit);
};

const runSeed = async (seed: number) => {
  const random = createRandom(seed);
  const used = new Set<number>();
  /** Scores never tie, so the model's order is the only correct one */
  const score = () => {
    let value = random.int(0, 100_000);
    while (used.has(value)) {
      value = random.int(0, 100_000);
    }
    used.add(value);
    return value;
  };
  const initial = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    group: random.int(1, 2),
    score: score(),
    title: `t${index + 1}`,
  }));
  const { db, table, save } = setup(initial);

  type Watched = {
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => { status: string; data?: unknown };
  };
  const build = (shape: Shape): Watched => {
    const direction = shape.desc ? "desc" : "asc";
    if (shape.group === undefined) {
      const ordered = db.item.orderBy((row) => row.score, direction);
      return shape.limit === undefined ? ordered : ordered.limit(shape.limit);
    }
    const { group } = shape;
    const ordered = db.item.where((row) => eq(row.group, group)).orderBy((row) => row.score, direction);
    return shape.limit === undefined ? ordered : ordered.limit(shape.limit);
  };
  const queries = shapes.map((shape) => {
    const query = build(shape);
    return { shape, query, unsubscribe: query.subscribe(() => {}) };
  });
  await vi.waitFor(() => queries.forEach(({ query }) => expect(query.getSnapshot().status).toBe("ready")));

  const read = () => queries.map(({ query }) => query.getSnapshot().data as Item[]);
  /** What every query shows must be what the model gives, and only what changed may be a new object or array */
  const check = (
    step: string,
    { before, model, changedId }: { before: Item[][]; model: Map<number, Item>; changedId: number },
  ) => {
    read().forEach((data, index) => {
      const { shape } = queries[index];
      const label = `seed ${seed}, ${step}, ${shape.name}`;
      expect(data, label).toStrictEqual(expected(model.values(), shape));
      const previous = new Map(before[index].map((row) => [row.id, row]));
      data.forEach((row) => {
        if (row.id !== changedId && previous.has(row.id)) {
          expect(Object.is(row, previous.get(row.id)), `${label}: row ${row.id} is a new object`).toBeTrue();
        }
      });
      const sameRows =
        data.length === before[index].length && data.every((row, position) => row === before[index][position]);
      if (sameRows) {
        expect(data === before[index], `${label}: the rows did not change, the array did`).toBeTrue();
      }
    });
  };

  for (let step = 0; step < 60; step += 1) {
    const rows = [...table.values()];
    const before = read();
    const action = random.int(0, 3);
    if (action === 0 && rows.length > 0) {
      // An optimistic update shows inside the call, before the server answers
      const target = random.pick(rows);
      const changes = random.chance(0.5) ? { score: score() } : { group: random.int(1, 2), title: `s${step}` };
      const shown = new Map(table);
      shown.set(target.id, { ...target, ...changes });
      const write = db.item.update(target.id, changes);
      check(`step ${step} update shown`, { before, model: shown, changedId: target.id });
      const between = read();
      const confirmed = await write;
      expect(confirmed.success).toBeTrue();
      check(`step ${step} update confirmed`, { before: between, model: table, changedId: target.id });
    } else if (action === 1 && rows.length > 0) {
      const target = random.pick(rows);
      const shown = new Map(table);
      shown.delete(target.id);
      const write = db.item.delete(target.id);
      check(`step ${step} delete shown`, { before, model: shown, changedId: target.id });
      const deleted = await write;
      expect(deleted.success).toBeTrue();
    } else if (action === 2) {
      const id = 1000 + step;
      await save({ id, group: random.int(1, 2), score: score(), title: `n${step}` });
      check(`step ${step} insert from the server`, { before, model: table, changedId: id });
    } else if (rows.length > 0) {
      const target = random.pick(rows);
      await save({ ...target, score: score(), group: random.int(1, 2) });
      check(`step ${step} change from the server`, { before, model: table, changedId: target.id });
    }
  }
  queries.forEach(({ unsubscribe }) => unsubscribe());
  db.destroy();
};

describe("db [ Live results model ]", () => {
  beforeAll(() => startServer());
  beforeEach(() => resetMocks());
  afterAll(() => stopServer());

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("follows random writes exactly, seed %i", async (seed) => {
    await runSeed(seed);
  });
});
