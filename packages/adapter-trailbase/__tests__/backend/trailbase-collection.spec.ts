import { and, eq, gt, inArray } from "@hyper-fetch/db";

import type { Todo } from "./trailbase.utils";
import { eventually, nextTeam, server, setup } from "./trailbase.utils";

type Context = ReturnType<typeof setup>;

const titles = (state: { data?: Todo[] }) => state.data?.map((todo) => todo.title);

/** The data of a query's first state that is not loading */
const dataOf = async <Data>(state: Promise<{ data: Data }>) => {
  const { data } = await state;
  return data;
};

/** The db's order: a missing value first in ascending order, last in descending order, ties broken by the key */
const sortTodos = (todos: Todo[], direction: "asc" | "desc") => {
  const rank = (value: number | null) => (value === null ? -Infinity : value);
  return todos.toSorted((left, right) => {
    const byPriority = (rank(left.priority) - rank(right.priority)) * (direction === "asc" ? 1 : -1);
    return byPriority || left.id! - right.id!;
  });
};

describe("TrailBase [ @hyper-fetch/db collection ]", () => {
  let context: Context;

  afterEach(() => {
    context.destroy();
  });

  it("sends conditions and orders to the record API and stays live", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    const [one, two] = await server.create("todos", [
      { team, title: "One", priority: 1 },
      { team, title: "Two", priority: 2 },
      { team, title: "Zero", priority: 0 },
    ]);
    await server.create("todos", { team: nextTeam(), title: "Other team", priority: 5 });

    const query = db.todo
      .where((todo) => and(eq(todo.team, team), gt(todo.priority, 0)))
      .orderBy((todo) => todo.priority, "desc");
    expect(query.explain()).toMatchObject({ kind: "list", loader: 0, local: [] });
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Two", "One"]));
    await eventually(() => expect(query.getSnapshot().stale).toBe(false));

    await server.create("todos", { team, title: "Three", priority: 3 });
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Three", "Two", "One"]));

    await server.update("todos", one, { title: "Renamed" });
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Three", "Two", "Renamed"]));

    // Leaves the subset through a field the query filters on: the subscription is not filtered, so it hears of it
    await server.update("todos", two, { priority: 0 });
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Three", "Renamed"]));

    await server.remove("todos", one);
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Three"]));
    unsubscribe();
  });

  it("shows a new record that sorts after every loaded one, since a short page is the last", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    await server.create("todos", { team, title: "First", priority: 1 });
    const query = db.todo.where((todo) => eq(todo.team, team)).orderBy((todo) => todo.priority, "asc");
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot()).toMatchObject({ stale: false, isFetching: false }));
    expect(titles(query.getSnapshot())).toStrictEqual(["First"]);

    await server.create("todos", { team, title: "Last", priority: 9 });
    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["First", "Last"]));
    unsubscribe();
  });

  it("sends inArray as $or and eq of null as IS NULL", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    await server.create("todos", [
      { team, title: "One", priority: 1 },
      { team, title: "Two", priority: 2 },
      { team, title: "None", priority: null },
    ]);

    const listed = db.todo
      .where((todo) => and(eq(todo.team, team), inArray(todo.priority, [1, 2, 7])))
      .orderBy((todo) => todo.title, "asc");
    const missing = db.todo.where((todo) => and(eq(todo.team, team), eq(todo.priority, null)));
    const nothing = db.todo.where((todo) => and(eq(todo.team, team), inArray(todo.priority, [])));
    expect(await dataOf(listed.get())).toMatchObject([{ title: "One" }, { title: "Two" }]);
    expect(await dataOf(missing.get())).toMatchObject([{ title: "None" }]);
    expect(await dataOf(nothing.get())).toStrictEqual([]);
    expect(context.errors).toStrictEqual([]);
  });

  it.each(["asc", "desc"] as const)(
    "pages through an order on a field with ties and missing values, %s",
    async (direction) => {
      context = setup({ live: false, pageSize: 3 });
      const { db } = context;
      const team = nextTeam();
      const priorities = [3, null, 1, 3, 2, null, 3, 1];
      await server.create(
        "todos",
        priorities.map((priority, index) => ({ team, title: `Todo ${index}`, priority })),
      );
      const all = await server.list(team);
      const expected = sortTodos(all, direction).map((todo) => todo.title);

      const query = db.todo
        .where((todo) => eq(todo.team, team))
        .orderBy((todo) => todo.priority, direction)
        .infinite({ pageSize: 3 });
      const unsubscribe = query.subscribe(() => {});
      await eventually(() => expect(query.getSnapshot().status).toBe("ready"));
      while (query.getSnapshot().hasNextPage) {
        // oxlint-disable-next-line no-await-in-loop -- pages load one after another
        await query.fetchNextPage();
      }
      expect(query.getSnapshot().data?.map((todo) => todo.title)).toStrictEqual(expected);
      expect(context.errors).toStrictEqual([]);
      unsubscribe();
    },
  );

  it("pages a query with a limit, counting the records that follow on the server", async () => {
    context = setup({ live: false });
    const { db } = context;
    const team = nextTeam();
    await server.create(
      "todos",
      [2, 1, 2, null, 3].map((priority, index) => ({ team, title: `Todo ${index}`, priority })),
    );
    const expected = sortTodos(await server.list(team), "desc").map((todo) => todo.title);

    const query = db.todo
      .where((todo) => eq(todo.team, team))
      .orderBy((todo) => todo.priority, "desc")
      .limit(2);
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot().data).toHaveLength(2));
    while (query.getSnapshot().hasNextPage) {
      // oxlint-disable-next-line no-await-in-loop -- pages load one after another
      await query.fetchNextPage();
    }
    expect(titles(query.getSnapshot())).toStrictEqual(expected);
    expect(context.errors).toStrictEqual([]);
    unsubscribe();
  });

  it("writes through the record API and confirms with the change events", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    const query = db.todo.where((todo) => eq(todo.team, team)).orderBy((todo) => todo.title, "asc");
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot().status).toBe("ready"));
    await eventually(() => expect(query.getSnapshot().stale).toBe(false));

    const id = 900_000 + Math.floor(Math.random() * 100_000);
    expect(await db.todo.insert({ id, team, title: "Mine", priority: 1, done: 0 })).toMatchObject({ success: true });
    expect(await server.read("todos", id)).toStrictEqual({ id, team, title: "Mine", priority: 1, done: 0 });

    expect(await db.todo.update(id, { done: 1 })).toMatchObject({ success: true });
    expect(await server.read("todos", id)).toMatchObject({ done: 1 });
    expect(query.getSnapshot().data).toMatchObject([{ id, done: 1 }]);

    expect(await db.todo.delete(id)).toMatchObject({ success: true });
    expect(await server.read("todos", id)).toBeNull();
    expect(query.getSnapshot().data).toStrictEqual([]);
    expect(context.errors).toStrictEqual([]);
    unsubscribe();
  });

  it("leaves the key of an insert to the server", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    const query = db.todo.where((todo) => eq(todo.team, team));
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot().status).toBe("ready"));

    expect(await db.todo.insert({ team, title: "Server key", priority: null, done: 0 })).toMatchObject({
      success: true,
    });
    const [todo] = query.getSnapshot().data!;
    expect(todo).toMatchObject({ team, title: "Server key" });
    expect(await server.read("todos", todo.id!)).toMatchObject({ title: "Server key" });
    unsubscribe();
  });

  it("reads a record by key, and finds nothing for a key it does not have", async () => {
    context = setup({ live: false });
    const { db } = context;
    const [id] = await server.create("todos", { team: nextTeam(), title: "Found", priority: 1 });

    expect(await dataOf(db.todo.findOne(Number(id)).get())).toMatchObject({ id: Number(id), title: "Found" });
    expect(await dataOf(db.todo.findOne(987_654_321).get())).toBeUndefined();
    expect(context.errors).toStrictEqual([]);
  });

  it("confirms writes by reading them again without a socket", async () => {
    context = setup({ live: false });
    const { db } = context;
    const team = nextTeam();
    const id = 800_000 + Math.floor(Math.random() * 100_000);

    expect(await db.todo.insert({ id, team, title: "Offline-ready", priority: 1, done: 0 })).toMatchObject({
      success: true,
    });
    expect(await db.todo.update(id, { title: "Changed" })).toMatchObject({ success: true });
    expect(await server.read("todos", id)).toMatchObject({ title: "Changed" });
    expect(await dataOf(db.todo.where((todo) => eq(todo.team, team)).get())).toMatchObject([{ id, title: "Changed" }]);
  });

  it("keeps UUID keys as TrailBase writes them, URL-safe base64", async () => {
    context = setup();
    const { db } = context;
    const team = nextTeam();
    const query = db.note.where((note) => eq(note.team, team));
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot().status).toBe("ready"));

    // A UUIDv7 as 16 bytes in URL-safe base64, which a client can make on its own
    const id = "AZPFpisefMCdCh4vOktcbg==";
    expect(await db.note.insert({ id, team, body: "Client key" })).toMatchObject({ success: true });
    expect(await db.note.insert({ team, body: "Server key" })).toMatchObject({ success: true });
    await eventually(() => expect(query.getSnapshot().data).toHaveLength(2));
    expect(await server.read("notes", id)).toMatchObject({ id, body: "Client key" });

    expect(await db.note.update(id, { body: "Changed" })).toMatchObject({ success: true });
    expect(await dataOf(db.note.findOne(id).get())).toMatchObject({ body: "Changed" });
    expect(context.errors).toStrictEqual([]);
    unsubscribe();
  });

  it("loads the subsets again after the connection was lost, since TrailBase keeps no history", async () => {
    context = setup();
    const { db, socket } = context;
    const team = nextTeam();
    await server.create("todos", { team, title: "Before", priority: 1 });
    const query = db.todo.where((todo) => eq(todo.team, team)).orderBy((todo) => todo.title, "asc");
    const unsubscribe = query.subscribe(() => {});
    await eventually(() => expect(query.getSnapshot().stale).toBe(false));

    // The change happens while the socket is down, so no event of it ever arrives
    await socket!.disconnect();
    await server.create("todos", { team, title: "During", priority: 1 });
    await socket!.connect();

    await eventually(() => expect(titles(query.getSnapshot())).toStrictEqual(["Before", "During"]));
    unsubscribe();
  });
});
