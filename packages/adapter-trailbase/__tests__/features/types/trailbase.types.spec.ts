import { Client } from "@hyper-fetch/core";
import { and, createDb, eq, gt, inArray, or } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { z } from "zod";

import type { TrailBaseChangeEvent, TrailBaseEventExtraType } from "../../../src";
import { TrailBaseSocketAdapter } from "../../../src";
import { trailbaseCollection } from "../../../src/db";

const TodoSchema = z.object({
  id: z.number().optional(),
  team: z.string(),
  title: z.string(),
  priority: z.number().nullable(),
  tags: z.array(z.string()),
  updatedAt: z.number(),
});

type Todo = z.output<typeof TodoSchema>;

const client = new Client({ url: "http://localhost:4000" });
const socket = new Socket({ url: "http://localhost:4000", adapter: TrailBaseSocketAdapter() });

describe("TrailBase [ Types ]", () => {
  describe("when declaring a collection", () => {
    it("should accept a key and a version of the row's fields", () => {
      trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id", version: "updatedAt", pageSize: 20 });
      trailbaseCollection(TodoSchema, { client, api: "todos", key: "title" });
    });

    it("should refuse a key that is not a string or number field", () => {
      // @ts-expect-error `missing` is not a field of the row
      trailbaseCollection(TodoSchema, { client, api: "todos", key: "missing" });
      // @ts-expect-error `tags` is not a string or number
      trailbaseCollection(TodoSchema, { client, api: "todos", key: "tags" });
    });

    it("should refuse a version that is the key or not a field", () => {
      // @ts-expect-error the key cannot be the version
      trailbaseCollection(TodoSchema, { client, api: "todos", key: "id", version: "id" });
      // @ts-expect-error `missing` is not a field of the row
      trailbaseCollection(TodoSchema, { client, api: "todos", key: "id", version: "missing" });
    });

    it("should need a client and the name of the record API", () => {
      // Only type-checked: without a client the call fails
      const declare = () => {
        // @ts-expect-error the record API is missing
        trailbaseCollection(TodoSchema, { client, key: "id" });
        // @ts-expect-error the client is missing
        trailbaseCollection(TodoSchema, { api: "todos", key: "id" });
      };
      expectTypeOf(declare).toBeFunction();
    });
  });

  describe("when querying", () => {
    const db = createDb({ todo: trailbaseCollection(TodoSchema, { client, socket, api: "todos", key: "id" }) });

    it("should serve conditions and orders on any field", () => {
      db.todo
        .where((todo) => and(eq(todo.team, "a"), gt(todo.priority, 1), inArray(todo.title, ["a", "b"])))
        .orderBy((todo) => todo.priority, "desc")
        .orderBy((todo) => todo.title)
        .subscribe(() => {});
      db.todo.orderBy((todo) => todo.updatedAt).infinite({ pageSize: 10 });
      db.todo.findOne(1).subscribe(() => {});
      expectTypeOf(db.todo.findOne(1).getSnapshot().data).toEqualTypeOf<Todo | undefined>();
      expectTypeOf(db.todo.where((todo) => eq(todo.team, "a")).getSnapshot().data).toEqualTypeOf<Todo[] | undefined>();
    });

    it("should refuse values of another type and fields the row does not have", () => {
      // @ts-expect-error `team` is a string
      db.todo.where((todo) => eq(todo.team, 1));
      // @ts-expect-error `missing` is not a field
      db.todo.where((todo) => eq(todo.missing, 1));
      // @ts-expect-error a key is a number
      db.todo.findOne("1");
    });

    it("should refuse what the record API cannot serve, such as `or`, on a paginated loader", () => {
      // @ts-expect-error `or` runs on the client, and the record API's lists are paginated
      db.todo.where((todo) => or(eq(todo.team, "a"), eq(todo.team, "b"))).subscribe(() => {});
    });
  });

  describe("when writing", () => {
    const db = createDb({ todo: trailbaseCollection(TodoSchema, { client, api: "todos", key: "id" }) });

    it("should insert rows with or without the key, and update and delete by key", () => {
      db.todo.insert({ team: "a", title: "One", priority: null, tags: [], updatedAt: 1 });
      db.todo.insert({ id: 1, team: "a", title: "One", priority: null, tags: [], updatedAt: 1 });
      db.todo.update(1, { title: "Changed" });
      db.todo.delete(1);
    });

    it("should refuse incomplete rows and fields of another type", () => {
      // @ts-expect-error `title` is missing
      db.todo.insert({ team: "a", priority: null, tags: [], updatedAt: 1 });
      // @ts-expect-error `title` is a string
      db.todo.update(1, { title: 1 });
      // @ts-expect-error a key is a number
      db.todo.delete("1");
    });
  });

  describe("when listening without the db", () => {
    it("should type the changes and the sequence number", () => {
      socket
        .createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" })
        .listen(({ data, extra }) => {
          expectTypeOf(extra).toEqualTypeOf<TrailBaseEventExtraType>();
          expectTypeOf(extra.seq).toEqualTypeOf<number | undefined>();
          if ("Insert" in data) {
            expectTypeOf(data.Insert).toEqualTypeOf<Todo>();
          }
        });
    });
  });
});
