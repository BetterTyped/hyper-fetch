import type { RequestInstance } from "@hyper-fetch/core";
import { Client } from "@hyper-fetch/core";
import type { DbErrorEvent } from "@hyper-fetch/db";
import { and, createDb, eq, gt, inArray, rowType } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { z } from "zod";

import { TrailBaseSocketAdapter } from "../../../src";
import { trailbaseCollection } from "../../../src/db";
import { createControlledFetch, flushPromises } from "../../utils/controlled-fetch";

const url = "http://localhost:4000";

const TodoSchema = z.object({
  id: z.number().optional(),
  team: z.string(),
  title: z.string(),
  priority: z.number().nullable(),
});

type Todo = z.output<typeof TodoSchema>;

const todo = (id: number, priority: number | null = id): Todo => ({ id, team: "a", title: `Todo ${id}`, priority });

/** The data of a query's first state that is not loading */
const dataOf = async <Data>(state: Promise<{ data: Data }>) => {
  const { data } = await state;
  return data;
};

/** What the client sent: the method, the endpoint and TrailBase's query string, decoded */
type Sent = { method: string; endpoint: string; query?: string; payload?: unknown };

const describeRequest = (request: RequestInstance): Sent => {
  const query = typeof request.queryParams === "string" ? decodeURIComponent(request.queryParams) : undefined;
  return {
    method: request.method,
    endpoint: request.endpoint,
    ...(query !== undefined && { query }),
    ...(request.payload !== undefined && { payload: request.payload }),
  };
};

describe("trailbaseCollection", () => {
  const sent: Sent[] = [];

  const setup = ({
    live = false,
    api = "todos",
    pageSize,
  }: { live?: boolean; api?: string; pageSize?: number } = {}) => {
    const server = createControlledFetch();
    const client = new Client({ url });
    const socket = live
      ? new Socket({
          url,
          adapter: TrailBaseSocketAdapter(),
          adapterOptions: { fetch: server.fetch },
          reconnectDelay: () => 0,
        })
      : undefined;
    const Todo = trailbaseCollection(TodoSchema, { client, socket, api, key: "id", pageSize });
    const db = createDb({ todo: Todo });
    const errors: DbErrorEvent[] = [];
    db.onError((event) => errors.push(event));

    const [list, read] = Todo.config.loaders.map((loader) => loader.request as RequestInstance);
    const { insert, update, delete: remove } = Todo.config.mutations!;
    const mock = (
      request: RequestInstance,
      answer: (request: RequestInstance) => { data: unknown; status: number },
    ) => {
      request.setMock(({ request: received }) => {
        sent.push(describeRequest(received));
        return answer(received);
      });
    };
    return {
      db,
      socket,
      server,
      errors,
      /** The server answers list requests with these pages, one after another */
      /** The server answers list requests with these pages, one after another, records or a counted page */
      lists: (...pages: (Todo[] | { records: Todo[]; total_count: number })[]) => {
        let index = 0;
        mock(list, () => {
          const page = pages[Math.min(index, pages.length - 1)];
          index += 1;
          return { data: Array.isArray(page) ? { records: page } : page, status: 200 };
        });
      },
      reads: (records: Record<number, Todo>) => {
        mock(read, (request) => {
          const record = records[Number(request.endpoint.split("/").at(-1))];
          return record ? { data: record, status: 200 } : { data: "", status: 404 };
        });
      },
      writes: () => {
        mock(insert!.request as RequestInstance, () => ({ data: { ids: ["7"] }, status: 200 }));
        mock(update!.request as RequestInstance, () => ({ data: "", status: 200 }));
        mock(remove!.request as RequestInstance, () => ({ data: "deleted", status: 200 }));
      },
    };
  };

  let context = setup();

  beforeEach(() => {
    sent.length = 0;
  });

  afterEach(async () => {
    context.db.destroy();
    await context.socket?.destroy();
  });

  describe("when loading lists", () => {
    it("should send the query's conditions and order to the record API", async () => {
      context = setup();
      context.lists([todo(2), todo(1)]);
      const query = context.db.todo
        .where((row) => and(eq(row.team, "a"), gt(row.priority, 0)))
        .orderBy((row) => row.priority, "desc");

      expect(await dataOf(query.get())).toStrictEqual([todo(2), todo(1)]);
      expect(query.explain()).toMatchObject({ kind: "list", local: [] });
      expect(sent).toStrictEqual([
        {
          method: "GET",
          endpoint: "/api/records/v1/todos",
          query: "filter[$and][0][team][$eq]=a&filter[$and][1][priority][$gt]=0&order=-priority,id&limit=50",
        },
      ]);
      expect(context.errors).toStrictEqual([]);
    });

    it("should load pages of a query's limit, counted to know whether more follow", async () => {
      context = setup();
      context.lists({ records: [todo(1)], total_count: 2 }, { records: [todo(2)], total_count: 1 });
      const query = context.db.todo.orderBy((row) => row.id).limit(1);
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ data: [todo(1)], hasNextPage: true }));
      await query.fetchNextPage();

      expect(query.getSnapshot()).toMatchObject({ data: [todo(1), todo(2)], hasNextPage: false });
      expect(sent.map(({ query: sentQuery }) => sentQuery)).toStrictEqual([
        "order=id&limit=1&count=true",
        "filter[$or][0][$and][0][id][$gt]=1&order=id&limit=1&count=true",
      ]);
      unsubscribe();
    });

    it("should send inArray to the server, not filter it locally", async () => {
      context = setup();
      context.lists([todo(1), todo(3)]);
      const query = context.db.todo.where((row) => inArray(row.priority, [1, 3]));

      expect(await dataOf(query.get())).toStrictEqual([todo(1), todo(3)]);
      expect(query.explain()).toMatchObject({ local: [] });
      expect(sent.map(({ query: sentQuery }) => sentQuery)).toStrictEqual([
        "filter[$and][0][$or][0][priority][$eq]=1&filter[$and][0][$or][1][priority][$eq]=3&order=id&limit=50",
      ]);
    });

    it("should encode the name of the record API", async () => {
      context = setup({ api: "team todos" });
      context.lists([]);
      await context.db.todo.where((row) => eq(row.team, "a")).get();

      expect(sent[0].endpoint).toBe("/api/records/v1/team%20todos");
    });

    it("should load the next page after the last record, in the query's order, until a page is short", async () => {
      context = setup({ pageSize: 2 });
      context.lists([todo(1, 5), todo(2, 5)], [todo(3, 4)]);
      const query = context.db.todo
        .where((row) => eq(row.team, "a"))
        .orderBy((row) => row.priority, "desc")
        .infinite({ pageSize: 1 });
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      while (query.getSnapshot().hasNextPage) {
        // oxlint-disable-next-line no-await-in-loop -- pages load one after another
        await query.fetchNextPage();
      }

      expect(query.getSnapshot().data).toStrictEqual([todo(1, 5), todo(2, 5), todo(3, 4)]);
      const after = sent.map(({ query: sentQuery }) =>
        sentQuery!.replace(/filter\[\$and\]\[0\]\[team\]\[\$eq\]=a&/, ""),
      );
      expect(after).toStrictEqual([
        "order=-priority,id&limit=2",
        [
          "filter[$or][0][$and][0][priority][$lt]=5",
          "filter[$or][1][$and][0][priority][$is]=NULL",
          "filter[$or][2][$and][0][priority][$eq]=5",
          "filter[$or][2][$and][1][id][$gt]=2",
          "order=-priority,id&limit=2",
        ].join("&"),
      ]);
      unsubscribe();
    });
  });

  describe("when reading by key", () => {
    it("should read the record, and find nothing where the server has none", async () => {
      context = setup();
      context.reads({ 5: todo(5) });

      expect(await dataOf(context.db.todo.findOne(5).get())).toStrictEqual(todo(5));
      expect(await dataOf(context.db.todo.findOne(6).get())).toBeUndefined();
      expect(sent).toStrictEqual([
        { method: "GET", endpoint: "/api/records/v1/todos/5" },
        { method: "GET", endpoint: "/api/records/v1/todos/6" },
      ]);
      expect(context.errors).toStrictEqual([]);
    });
  });

  describe("when writing without a socket", () => {
    it("should write through the record API and confirm by loading again", async () => {
      context = setup();
      context.writes();
      context.lists([], [todo(7)], [{ ...todo(7), title: "Changed" }], []);
      context.reads({ 7: todo(7) });
      const query = context.db.todo.where((row) => eq(row.team, "a"));
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));

      expect(await context.db.todo.insert({ team: "a", title: "Todo 7", priority: 7 })).toMatchObject({
        success: true,
      });
      expect(await context.db.todo.update(7, { id: 7, title: "Changed" })).toMatchObject({ success: true });
      expect(await context.db.todo.delete(7)).toMatchObject({ success: true });

      const writes = sent.filter(({ method }) => method !== "GET");
      expect(writes).toStrictEqual([
        { method: "POST", endpoint: "/api/records/v1/todos", payload: { team: "a", title: "Todo 7", priority: 7 } },
        // The key is in the endpoint, never in the changes
        { method: "PATCH", endpoint: "/api/records/v1/todos/7", payload: { title: "Changed" } },
        { method: "DELETE", endpoint: "/api/records/v1/todos/7" },
      ]);
      // Every write is followed by a read that confirms it
      expect(sent.map(({ method }) => method)).toStrictEqual(["GET", "POST", "GET", "PATCH", "GET", "DELETE", "GET"]);
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([]));
      expect(context.errors).toStrictEqual([]);
      unsubscribe();
    });
  });

  describe("when declared with rowType", () => {
    it("should load and insert records of the row and insert types, without a schema", async () => {
      type Record = { id: number; team: string; title: string; priority: number | null };
      type NewRecord = Omit<Record, "id" | "priority"> & { id?: number; priority?: number | null };
      const client = new Client({ url });
      const Typed = trailbaseCollection(rowType<Record, NewRecord>(), { client, api: "todos", key: "id" });
      const db = createDb({ todo: Typed });
      const errors: DbErrorEvent[] = [];
      db.onError((event) => errors.push(event));
      const [list] = Typed.config.loaders.map((loader) => loader.request as RequestInstance);
      const insert = Typed.config.mutations!.insert!.request as RequestInstance;
      const stored = { id: 7, team: "a", title: "New", priority: null };
      let lists = 0;
      list.setMock(() => {
        lists += 1;
        return { data: { records: lists === 1 ? [] : [stored] }, status: 200 };
      });
      insert.setMock(({ request }) => {
        sent.push(describeRequest(request));
        return { data: { ids: ["7"] }, status: 200 };
      });

      const query = db.todo.where((row) => eq(row.team, "a"));
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(await db.todo.insert({ team: "a", title: "New" })).toMatchObject({ success: true });

      expect(sent).toStrictEqual([
        { method: "POST", endpoint: "/api/records/v1/todos", payload: { team: "a", title: "New" } },
      ]);
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([stored]));
      expect(errors).toStrictEqual([]);
      unsubscribe();
      db.destroy();
    });
  });

  describe("when live", () => {
    const listening = async () => {
      context = setup({ live: true });
      context.lists([todo(1)]);
      const query = context.db.todo.where((row) => eq(row.team, "a")).orderBy((row) => row.priority, "asc");
      const unsubscribe = query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      await flushPromises();
      const stream = context.server.last();
      stream.open();
      // The subset loads again once the subscription started, in case it missed a change in between
      await vi.waitFor(() => expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false }));
      return { query, unsubscribe, stream };
    };

    it("should keep every subset live with one subscription to the whole record API", async () => {
      const { query, unsubscribe, stream } = await listening();
      const other = context.db.todo.where((row) => eq(row.team, "b"));
      const stopOther = other.subscribe(() => {});
      await flushPromises();

      expect(context.server.calls.map((call) => call.url)).toStrictEqual([`${url}/api/records/v1/todos/subscribe/*`]);

      stream.send({ Insert: todo(2), seq: 1 });
      stream.send({ Update: { ...todo(1), priority: 3 }, seq: 2 });
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([todo(2), { ...todo(1), priority: 3 }]));

      // Leaves the subset: the event still arrives, because the subscription is not filtered
      stream.send({ Update: { ...todo(2), team: "b" }, seq: 3 });
      stream.send({ Delete: { ...todo(1), priority: 3 }, seq: 4 });
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([]));
      await vi.waitFor(() => expect(other.getSnapshot().data).toStrictEqual([{ ...todo(2), team: "b" }]));
      unsubscribe();
      stopOther();
    });

    it("should confirm writes with their change events", async () => {
      const { query, unsubscribe, stream } = await listening();
      context.writes();
      sent.length = 0;

      const inserted = context.db.todo.insert({ id: 7, team: "a", title: "Todo 7", priority: 7 });
      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([todo(1), todo(7)]));
      stream.send({ Insert: todo(7), seq: 1 });
      expect(await inserted).toMatchObject({ success: true });

      expect(sent.map(({ method }) => method)).toStrictEqual(["POST"]);
      expect(context.errors).toStrictEqual([]);
      unsubscribe();
    });

    it("should load the subsets again when events may be missing", async () => {
      const { query, unsubscribe, stream } = await listening();
      context.lists([todo(1), todo(5)]);
      sent.length = 0;

      stream.send({ Insert: todo(2), seq: 1 });
      stream.send({ Insert: todo(3), seq: 3 });
      await vi.waitFor(() => expect(context.server.calls).toHaveLength(2));
      context.server.last().open();

      await vi.waitFor(() => expect(query.getSnapshot().data).toStrictEqual([todo(1), todo(5)]));
      expect(sent.map(({ method }) => method)).toStrictEqual(["GET"]);
      unsubscribe();
    });
  });
});
