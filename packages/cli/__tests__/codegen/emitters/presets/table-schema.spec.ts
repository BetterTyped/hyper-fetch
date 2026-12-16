import type { ColumnModel, TableModel } from "codegen/emitters/presets/table-model.types";
import { toTableJsonSchema } from "codegen/emitters/presets/table-schema";

const column = (name: string, type: ColumnModel["type"], fields: Partial<ColumnModel> = {}): ColumnModel => ({
  name,
  type,
  nullable: false,
  hasDefault: false,
  readOnly: false,
  ...fields,
});

const table = (columns: ColumnModel[], fields: Partial<TableModel> = {}): TableModel => ({
  name: "posts",
  kind: "table",
  primaryKey: ["id"],
  columns,
  ...fields,
});

const enums = [{ name: "post_status", values: ["draft", "published"] }];

describe("Codegen [ Table schema ]", () => {
  it("should give every column type its JSON type", () => {
    const schema = toTableJsonSchema(
      table([
        column("title", { kind: "string" }),
        column("likes", { kind: "number" }),
        column("pinned", { kind: "boolean" }),
        column("meta", { kind: "json" }),
        column("ip", { kind: "unknown" }),
        column("status", { kind: "enum", name: "post_status" }),
        column("tags", { kind: "array", item: { kind: "string" } }),
        column("history", { kind: "array", item: { kind: "enum", name: "post_status" } }),
      ]),
      enums,
    );

    expect(schema.properties).toStrictEqual({
      title: { type: "string" },
      likes: { type: "number" },
      pinned: { type: "boolean" },
      meta: { type: ["string", "number", "boolean", "object", "array"] },
      ip: {},
      status: { enum: ["draft", "published"] },
      tags: { type: "array", items: { type: "string" } },
      history: { type: "array", items: { enum: ["draft", "published"] } },
    });
  });

  it("should let nullable columns take null, as their printed types do", () => {
    const nullable = { nullable: true };
    const schema = toTableJsonSchema(
      table([
        column("title", { kind: "string" }, nullable),
        column("meta", { kind: "json" }, nullable),
        column("ip", { kind: "unknown" }, nullable),
        column("status", { kind: "enum", name: "post_status" }, nullable),
        column("tags", { kind: "array", item: { kind: "number" } }, nullable),
      ]),
      enums,
    );

    expect(schema.properties).toStrictEqual({
      title: { type: ["string", "null"] },
      meta: {},
      ip: {},
      status: { enum: ["draft", "published", null] },
      tags: { type: ["array", "null"], items: { type: "number" } },
    });
  });

  it("should require only the columns an insert must set", () => {
    const schema = toTableJsonSchema(
      table([
        column("id", { kind: "number" }, { hasDefault: true }),
        column("title", { kind: "string" }),
        column("body", { kind: "string" }, { nullable: true }),
        column("title_upper", { kind: "string" }, { readOnly: true }),
      ]),
      [],
    );

    expect(schema.required).toStrictEqual(["title"]);
    expect(Object.keys(schema.properties!)).toStrictEqual(["id", "title", "body", "title_upper"]);
  });

  it("should require nothing of a view and let each of its columns take null", () => {
    const schema = toTableJsonSchema(
      table([column("id", { kind: "number" })], { name: "post_titles", kind: "view", primaryKey: [] }),
      [],
    );

    expect(schema).toStrictEqual({
      title: "post_titles",
      type: "object",
      properties: { id: { type: ["number", "null"] } },
      required: [],
    });
  });

  it("should keep the comments of the table and its columns", () => {
    const schema = toTableJsonSchema(
      table([column("title", { kind: "string" }, { description: "Shown in lists" })], {
        description: "Blog posts",
      }),
      [],
    );

    expect(schema).toStrictEqual({
      title: "posts",
      description: "Blog posts",
      type: "object",
      properties: { title: { type: "string", description: "Shown in lists" } },
      required: ["title"],
    });
  });

  it("should fail on an enum the model does not have", () => {
    expect(() => toTableJsonSchema(table([column("mood", { kind: "enum", name: "mood" })]), enums)).toThrow(
      'Column "mood" of posts has the enum type "mood", which the database model does not have.',
    );
  });
});
