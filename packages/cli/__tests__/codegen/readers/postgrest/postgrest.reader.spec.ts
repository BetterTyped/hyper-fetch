import { describeDocument, readPostgrest, readPostgrestDocument } from "codegen/readers/postgrest/postgrest.reader";
import type { PostgrestDefinition } from "codegen/readers/postgrest/postgrest.types";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

const definitions: Record<string, PostgrestDefinition> = {
  posts: {
    description: "Posts of a team",
    required: ["id", "title", "status"],
    properties: {
      id: { type: "integer", format: "int64", description: "Note:\nThis is a Primary Key.<pk/>" },
      title: { type: "string", format: "text" },
      status: { type: "string", format: "api.post_status", enum: ["draft", "published"], default: "draft" },
      tags: { type: "array", format: "text[]", items: { type: "string" } },
    },
  },
  tags: { properties: { name: { type: "string", format: "text" } } },
};

describe("Codegen [ PostgREST reader ]", () => {
  it("should read tables, keys, nullability, defaults and enums", () => {
    const model = readPostgrestDocument(definitions, { source: "doc" });

    expect(model).toStrictEqual({
      source: "doc",
      enums: [{ name: "post_status", values: ["draft", "published"] }],
      tables: [
        {
          name: "posts",
          kind: "table",
          primaryKey: ["id"],
          description: "Posts of a team",
          columns: [
            { name: "id", type: { kind: "number" }, nullable: false, hasDefault: false, readOnly: false },
            { name: "title", type: { kind: "string" }, nullable: false, hasDefault: false, readOnly: false },
            {
              name: "status",
              type: { kind: "enum", name: "post_status" },
              nullable: false,
              hasDefault: true,
              readOnly: false,
            },
            {
              name: "tags",
              type: { kind: "array", item: { kind: "string" } },
              nullable: true,
              hasDefault: false,
              readOnly: false,
            },
          ],
        },
        {
          name: "tags",
          kind: "table",
          primaryKey: [],
          columns: [{ name: "name", type: { kind: "string" }, nullable: true, hasDefault: false, readOnly: false }],
        },
      ],
    });
  });

  it("should fill in what the document leaves out from the config", () => {
    const model = readPostgrestDocument(definitions, {
      source: "doc",
      columns: { posts: { readOnly: ["id"], hasDefault: ["tags"] } },
    });

    const [posts] = model.tables;
    expect(posts.columns.find((column) => column.name === "id")).toMatchObject({ readOnly: true, hasDefault: false });
    expect(posts.columns.find((column) => column.name === "tags")).toMatchObject({ hasDefault: true });
  });

  it.each([
    [{ post: { readOnly: ["id"] } }, "columns.post names a table the document does not have."],
    [{ posts: { hasDefault: ["uuid"] } }, 'columns.posts.hasDefault names "uuid", which is not a column of posts.'],
  ])("should fail on fixes the document does not match", (columns, message) => {
    expect(() => readPostgrestDocument(definitions, { source: "doc", columns })).toThrow(message);
  });

  it("should read a table without columns, which PostgREST gives no properties", () => {
    // PostgREST 16.8 serves `{ "type": "object" }` for `create table empty ()`
    const model = readPostgrestDocument({ empty: {} }, { source: "doc" });

    expect(model.tables).toStrictEqual([{ name: "empty", kind: "table", primaryKey: [], columns: [] }]);
    expect(model.enums).toStrictEqual([]);
  });

  it("should fail on a document without tables", () => {
    expect(() => readPostgrestDocument({}, { source: "the PostgREST document in api.json" })).toThrow(
      "the PostgREST document in api.json has no tables or views. Is it the root of a PostgREST server?",
    );
  });

  it.each([
    ["https://abc.supabase.co/rest/v1/?apikey=secret", "the PostgREST document at https://abc.supabase.co/rest/v1/"],
    ["http://user:pass@localhost:3000", "the PostgREST document at http://localhost:3000/"],
    ["postgrest.json", "the PostgREST document in postgrest.json"],
  ])("should describe %s without credentials", (source, expected) => {
    expect(describeDocument(source)).toBe(expected);
  });

  it("should read a saved copy of the document", async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-postgrest-"));
    fs.writeJsonSync(path.join(cwd, "postgrest.json"), { swagger: "2.0", info: {}, paths: {}, definitions });

    const model = await readPostgrest({ source: "postgrest.json", cwd });

    expect(model.source).toBe("the PostgREST document in postgrest.json");
    expect(model.tables.map((table) => table.name)).toStrictEqual(["posts", "tags"]);
    fs.removeSync(cwd);
  });

  it("should fail on a saved document without definitions", async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-postgrest-"));
    fs.writeJsonSync(path.join(cwd, "postgrest.json"), { swagger: "2.0", info: {}, paths: {} });

    await expect(readPostgrest({ source: "postgrest.json", cwd })).rejects.toThrow(
      "the PostgREST document in postgrest.json has no tables or views. Is it the root of a PostgREST server?",
    );
    fs.removeSync(cwd);
  });
});
