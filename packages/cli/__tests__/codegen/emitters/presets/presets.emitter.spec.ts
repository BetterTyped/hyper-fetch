import type { CollectionsConfig } from "codegen/emitters/presets/presets.config";
import {
  emitCollections,
  emitTableTypes,
  getSchemaName,
  getTableSchemas,
} from "codegen/emitters/presets/presets.emitter";
import type { ColumnModel, DatabaseModel, TableModel } from "codegen/emitters/presets/table-model.types";

const column = (name: string, overrides: Partial<ColumnModel> = {}): ColumnModel => ({
  name,
  type: { kind: "string" },
  nullable: false,
  hasDefault: false,
  readOnly: false,
  ...overrides,
});

const table = (name: string, overrides: Partial<TableModel> = {}): TableModel => ({
  name,
  kind: "table",
  primaryKey: ["id"],
  columns: [column("id", { type: { kind: "number" }, hasDefault: true }), column("title")],
  ...overrides,
});

const createModel = (tables: TableModel[], enums: DatabaseModel["enums"] = []): DatabaseModel => ({
  source: "postgres://reader@localhost:5432/app",
  tables,
  enums,
});

const emit = (model: DatabaseModel, config: CollectionsConfig) =>
  emitCollections({
    model,
    config,
    types: { from: "generated", module: "./app.types" },
    schemasModule: "./app.schemas",
    header: "// header",
  });

describe("Codegen [ Preset emitter ]", () => {
  describe("when printing types", () => {
    it("should print Row, Insert and Update with the rules of supabase gen types", () => {
      const code = emitTableTypes(
        createModel([
          table("posts", {
            description: "Posts of a team",
            columns: [
              column("id", { type: { kind: "number" }, hasDefault: true, readOnly: true }),
              column("title", { description: "Shown in lists" }),
              column("body", { nullable: true }),
              column("likes", { type: { kind: "number" }, hasDefault: true }),
              column("meta", { type: { kind: "json" } }),
              column("extra", { type: { kind: "json" }, nullable: true }),
              column("addr", { type: { kind: "unknown" }, nullable: true }),
              column("status", { type: { kind: "enum", name: "post_status" } }),
              column("tags", { type: { kind: "array", item: { kind: "enum", name: "post_status" } }, nullable: true }),
              column("Mixed Case", { nullable: true }),
            ],
          }),
        ]),
        "// header",
      );

      expect(code).toContain(
        `export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];`,
      );
      expect(code).toContain(
        [
          "/** Posts of a team */",
          "export type PostsRow = {",
          "  id: number;",
          "  /** Shown in lists */",
          "  title: string;",
          "  body: string | null;",
          "  likes: number;",
          "  meta: NonNullable<Json>;",
          "  extra: Json | null;",
          "  addr: unknown;",
          "  status: PostStatus;",
          "  tags: PostStatus[] | null;",
          '  "Mixed Case": string | null;',
          "};",
        ].join("\n"),
      );
      expect(code).toContain(
        [
          "export type PostsInsert = {",
          "  id?: never;",
          "  title: string;",
          "  body?: string | null;",
          "  likes?: number;",
          "  meta: NonNullable<Json>;",
          "  extra?: Json | null;",
          "  addr?: unknown;",
          "  status: PostStatus;",
          "  tags?: PostStatus[] | null;",
          '  "Mixed Case"?: string | null;',
          "};",
        ].join("\n"),
      );
      expect(code).toContain(
        [
          "export type PostsUpdate = {",
          "  id?: never;",
          "  title?: string;",
          "  body?: string | null;",
          "  likes?: number;",
          "  meta?: NonNullable<Json>;",
          "  extra?: Json | null;",
          "  addr?: unknown;",
          "  status?: PostStatus;",
          "  tags?: PostStatus[] | null;",
          '  "Mixed Case"?: string | null;',
          "};",
        ].join("\n"),
      );
    });

    it("should print an enum as the union of its labels, named after it", () => {
      const code = emitTableTypes(
        createModel(
          [],
          [
            { name: "post_status", values: ["draft", 'with "quotes"'] },
            { name: "auth.factor_type", values: [] },
          ],
        ),
        "// header",
      );

      expect(code).toContain(`export type PostStatus = "draft" | "with \\"quotes\\"";`);
      expect(code).toContain(`export type AuthFactorType = never;`);
    });

    it("should make every column of a view optional and nullable in writes", () => {
      const code = emitTableTypes(
        createModel([
          table("titles", { kind: "view", primaryKey: [], columns: [column("id", { type: { kind: "number" } })] }),
        ]),
        "// header",
      );

      expect(code).toContain("export type TitlesRow = {\n  id: number;\n};");
      expect(code).toContain("export type TitlesInsert = {\n  id?: number | null;\n};");
      expect(code).toContain("export type TitlesUpdate = {\n  id?: number | null;\n};");
    });

    it("should type a table without columns as an empty object", () => {
      const code = emitTableTypes(createModel([table("empty", { primaryKey: [], columns: [] })]), "// header");

      expect(code).toContain("export type EmptyRow = Record<string, never>;");
    });

    it("should keep a comment from ending the TSDoc around it", () => {
      const code = emitTableTypes(
        createModel([table("posts", { description: "First line\nends with */ here" })]),
        "// header",
      );

      expect(code).toContain("/**\n * First line\n * ends with *\\/ here\n */\nexport type PostsRow");
    });

    it("should name types of tables that start with a digit with a leading underscore", () => {
      const code = emitTableTypes(createModel([table("2fa_codes")]), "// header");

      expect(code).toContain("export type _2FaCodesRow = {");
    });

    it("should name types of a table without letters or digits with an underscore", () => {
      const code = emitTableTypes(createModel([table("$$")]), "// header");

      expect(code).toContain("export type _Row = {");
    });

    it("should throw when two tables would print types of the same name", () => {
      expect(() => emitTableTypes(createModel([table("post_titles"), table("postTitles")]), "// header")).toThrow(
        '"post_titles" and "postTitles" would both be typed as PostTitlesRow. Rename one of them.',
      );
    });

    it("should throw when an enum would print the same name as a table's type", () => {
      expect(() =>
        emitTableTypes(createModel([table("posts")], [{ name: "posts_row", values: ["a"] }]), "// header"),
      ).toThrow('"posts" and "posts_row" would both be typed as PostsRow. Rename one of them.');
    });
  });

  describe("when printing collections", () => {
    it("should write one collection per table with the postgrest preset, checking rows with generated schemas", () => {
      const { code, skipped, tables } = emit(createModel([table("posts"), table("users")]), { preset: "postgrest" });

      expect(skipped).toStrictEqual([]);
      expect(tables.map((item) => item.name)).toStrictEqual(["posts", "users"]);
      expect(code).toBe(
        [
          "// header",
          "",
          `import type { ClientInstance } from "@hyper-fetch/core";`,
          `import { postgrestCollection } from "@hyper-fetch/postgrest/db";`,
          "",
          `import { postsSchema, usersSchema } from "./app.schemas";`,
          "",
          "/**",
          " * One collection per table, made with `postgrestCollection`. Pass the result to `createDb`.",
          " *",
          " * @example",
          " * const db = createDb(createCollections({ client }));",
          " */",
          "export const createCollections = ({ client }: { client: ClientInstance }) => ({",
          `  posts: postgrestCollection(postsSchema, { client, table: "posts", key: "id" }),`,
          `  users: postgrestCollection(usersSchema, { client, table: "users", key: "id" }),`,
          "});",
          "",
        ].join("\n"),
      );
    });

    it("should type collections with rowType and check nothing with validate false", () => {
      const { code } = emit(createModel([table("posts"), table("users")]), { preset: "postgrest", validate: false });

      expect(code).toBe(
        [
          "// header",
          "",
          `import type { ClientInstance } from "@hyper-fetch/core";`,
          `import { rowType } from "@hyper-fetch/db";`,
          `import { postgrestCollection } from "@hyper-fetch/postgrest/db";`,
          "",
          `import type { PostsInsert, PostsRow, UsersInsert, UsersRow } from "./app.types";`,
          "",
          "/**",
          " * One collection per table, made with `postgrestCollection`. Pass the result to `createDb`.",
          " *",
          " * @example",
          " * const db = createDb(createCollections({ client }));",
          " */",
          "export const createCollections = ({ client }: { client: ClientInstance }) => ({",
          `  posts: postgrestCollection(rowType<PostsRow, PostsInsert>(), { client, table: "posts", key: "id" }),`,
          `  users: postgrestCollection(rowType<UsersRow, UsersInsert>(), { client, table: "users", key: "id" }),`,
          "});",
          "",
        ].join("\n"),
      );
    });

    it("should pass the socket to the supabase preset", () => {
      const { code } = emit(createModel([table("posts")]), { preset: "supabase" });

      expect(code).toContain(`import type { SocketInstance } from "@hyper-fetch/sockets";`);
      expect(code).toContain(`import { supabaseCollection } from "@hyper-fetch/supabase/db";`);
      expect(code).toContain(
        "export const createCollections = ({ client, socket }: { client: ClientInstance; socket: SocketInstance }) => ({",
      );
      expect(code).toContain(`posts: supabaseCollection(postsSchema, { client, socket, table: "posts", key: "id" }),`);
    });

    it("should pass the socket of the trailbase preset to record APIs that enable subscriptions", () => {
      const model = createModel([table("todos", { live: true }), table("notes")]);

      const { code } = emit(model, { preset: "trailbase", tables: { todos: { pageSize: 50 } } });

      expect(code).toContain(`import { trailbaseCollection } from "@hyper-fetch/trailbase/db";`);
      expect(code).toContain(
        "export const createCollections = ({ client, socket }: { client: ClientInstance; socket?: SocketInstance }) => ({",
      );
      expect(code).toContain(
        `todos: trailbaseCollection(todosSchema, { client, socket, api: "todos", key: "id", pageSize: 50 }),`,
      );
      expect(code).toContain(`notes: trailbaseCollection(notesSchema, { client, api: "notes", key: "id" }),`);
    });

    it("should take no socket in the trailbase preset when no record API enables subscriptions", () => {
      const { code } = emit(createModel([table("notes")]), { preset: "trailbase" });

      expect(code).not.toContain("SocketInstance");
      expect(code).toContain("export const createCollections = ({ client }: { client: ClientInstance }) => ({");
      expect(code).toContain("const db = createDb(createCollections({ client }));");
    });

    it("should skip a table whose backend does not say its key, unless the config names it", () => {
      const model = createModel([table("notes", { primaryKey: undefined }), table("todos", { primaryKey: undefined })]);

      const { code, skipped } = emit(model, { preset: "trailbase", tables: { todos: { key: "id" } } });

      expect(skipped).toStrictEqual([
        {
          table: "notes",
          reason:
            "the backend does not say which column is its primary key. Name its key in emit.collections.tables.notes.key.",
        },
      ]);
      expect(code).toContain(`todos: trailbaseCollection(`);
    });

    it("should write the options of the config and infer none", () => {
      const model = createModel([
        table("posts", {
          columns: [
            column("id", { type: { kind: "number" } }),
            column("team_id", { type: { kind: "number" } }),
            column("updated_at"),
          ],
        }),
      ]);

      const { code } = emit(model, {
        preset: "supabase",
        tables: { posts: { version: "updated_at", stable: ["team_id"], select: "*,author:users(*)", gcTime: 1000 } },
      });

      expect(code).toContain(
        `{ client, socket, table: "posts", key: "id", version: "updated_at", stable: ["team_id"], select: "*,author:users(*)", gcTime: 1000 }`,
      );
      expect(emit(model, { preset: "supabase" }).code).not.toContain("version");
    });

    it("should quote a table name that is not an identifier", () => {
      const { code } = emit(createModel([table("audit-log")]), { preset: "postgrest" });

      expect(code).toContain(`"audit-log": postgrestCollection(auditLogSchema, {`);
    });

    it("should skip tables without a key a collection can use, with the reason", () => {
      const model = createModel([
        table("logs", { primaryKey: [] }),
        table("titles", { kind: "view", primaryKey: [] }),
        table("members", { primaryKey: ["team_id", "user_id"] }),
        table("docs", { primaryKey: ["doc"], columns: [column("doc", { type: { kind: "json" } })] }),
        table("posts"),
      ]);

      const { code, skipped } = emit(model, { preset: "postgrest" });

      expect(skipped).toStrictEqual([
        { table: "logs", reason: "it has no primary key. Name its key in emit.collections.tables.logs.key." },
        {
          table: "titles",
          reason: "it is a view, and views have no primary key. Name its key in emit.collections.tables.titles.key.",
        },
        {
          table: "members",
          reason:
            "its primary key has 2 columns (team_id, user_id), and a collection keys rows by one. Name its key in emit.collections.tables.members.key, if one column is unique.",
        },
        { table: "docs", reason: 'its primary key "doc" is not a string or a number.' },
      ]);
      expect(code).toContain("posts: postgrestCollection(");
      expect(code).not.toContain("logs:");
    });

    it("should take the key of a view or a table without one from the config", () => {
      const model = createModel([
        table("titles", { kind: "view", primaryKey: [] }),
        table("members", { primaryKey: ["team_id", "id"] }),
      ]);

      const { code, skipped } = emit(model, {
        preset: "postgrest",
        tables: { titles: { key: "id" }, members: { key: "id" } },
      });

      expect(skipped).toStrictEqual([]);
      expect(code).toContain(`{ client, table: "titles", key: "id" }`);
      expect(code).toContain(`{ client, table: "members", key: "id" }`);
    });

    it("should read no options for tables named like members of Object", () => {
      const model = createModel([table("constructor"), table("__proto__"), table("toString")]);

      const { code, skipped } = emit(model, { preset: "postgrest", tables: {} });

      expect(skipped).toStrictEqual([]);
      expect(code).toContain(`constructor: postgrestCollection(constructorSchema, {`);
      expect(code).toContain(`{ client, table: "constructor", key: "id" }`);
      expect(code).toContain(`["__proto__"]: postgrestCollection(protoSchema, {`);
      expect(code).toContain(`{ client, table: "__proto__", key: "id" }`);
      expect(code).toContain(`{ client, table: "toString", key: "id" }`);
    });

    it("should write a key of an enum column", () => {
      const model = createModel([
        table("states", { primaryKey: ["code"], columns: [column("code", { type: { kind: "enum", name: "state" } })] }),
      ]);

      expect(emit(model, { preset: "postgrest" }).code).toContain(`key: "code"`);
    });

    it("should emit the tables include matches and exclude does not, by name or glob", () => {
      const model = createModel([table("posts"), table("post_tags"), table("users"), table("audit_log")]);

      const { code } = emit(model, { preset: "postgrest", include: ["post*", "users"], exclude: ["*_tags"] });

      expect(code).toContain("posts: postgrestCollection(");
      expect(code).toContain("users: postgrestCollection(");
      expect(code).not.toContain("post_tags:");
      expect(code).not.toContain("audit_log:");
    });

    it("should match ? to one character and every other character literally", () => {
      const model = createModel([table("log1"), table("log12"), table("a.b"), table("axb")]);

      const { code } = emit(model, { preset: "postgrest", include: ["log?", "a.b"] });

      expect(code).toContain("log1: postgrestCollection(");
      expect(code).toContain(`"a.b": postgrestCollection(`);
      expect(code).not.toContain("log12:");
      expect(code).not.toContain("axb:");
    });

    it("should type collections with Supabase's Database type, and a view with its Row alone", () => {
      const { code } = emitCollections({
        model: createModel([table("posts"), table("post titles", { kind: "view", primaryKey: undefined })]),
        config: { preset: "supabase", validate: false, tables: { "post titles": { key: "id" } } },
        types: { from: "supabase", module: "../database.types", schema: "blog" },
        schemasModule: "./app.schemas",
        header: "// header",
      });

      expect(code).toContain(`import type { Database } from "../database.types";`);
      expect(code).toContain(
        `posts: supabaseCollection(rowType<Database["blog"]["Tables"]["posts"]["Row"], Database["blog"]["Tables"]["posts"]["Insert"]>(), {`,
      );
      expect(code).toContain(
        `"post titles": supabaseCollection(rowType<Database["blog"]["Views"]["post titles"]["Row"]>(), {`,
      );
    });

    it("should write an empty object when no table gets a collection", () => {
      const { code } = emit(createModel([table("logs", { primaryKey: [] })]), { preset: "postgrest" });

      expect(code).not.toContain("./app.types");
      expect(code).not.toContain("./app.schemas");
      expect(code).toContain("export const createCollections = ({ client }: { client: ClientInstance }) => ({\n});");
    });

    describe("when the config does not match the schema", () => {
      const model = createModel([
        table("posts", { columns: [column("id"), column("doc", { type: { kind: "json" } })] }),
      ]);

      it.each<[string, CollectionsConfig, string]>([
        [
          "a table the schema does not have",
          { preset: "postgrest", tables: { post: { version: "id" } } },
          "emit.collections.tables.post names a table the schema does not have.",
        ],
        [
          "a key column that does not exist",
          { preset: "postgrest", tables: { posts: { key: "uuid" } } },
          'emit.collections.tables.posts.key names "uuid", which is not a column of posts.',
        ],
        [
          "a key column that is not a string or a number",
          { preset: "postgrest", tables: { posts: { key: "doc" } } },
          'emit.collections.tables.posts.key names "doc", which is not a string or a number column.',
        ],
        [
          "a version column that does not exist",
          { preset: "postgrest", tables: { posts: { version: "updated_at" } } },
          'emit.collections.tables.posts.version names "updated_at", which is not a column of posts.',
        ],
        [
          "a stable column that does not exist",
          { preset: "supabase", tables: { posts: { stable: ["team_id"] } } },
          'emit.collections.tables.posts.stable names "team_id", which is not a column of posts.',
        ],
        [
          "an option the preset does not accept",
          { preset: "postgrest", tables: { posts: { stable: ["id"] } } },
          "emit.collections.tables.posts.stable is not an option of the postgrest preset.",
        ],
        [
          "a page size outside the trailbase preset",
          { preset: "postgrest", tables: { posts: { pageSize: 10 } } },
          "emit.collections.tables.posts.pageSize is not an option of the postgrest preset.",
        ],
        [
          "a select in the trailbase preset",
          { preset: "trailbase", tables: { posts: { select: "*" } } },
          "emit.collections.tables.posts.select is not an option of the trailbase preset.",
        ],
      ])("should throw for %s", (_, config, message) => {
        expect(() => emit(model, config)).toThrow(message);
      });
    });
  });

  describe("when listing generated schemas", () => {
    it("should name a table's schema in camelCase, and one that starts with a digit with an underscore", () => {
      expect([getSchemaName("post_titles"), getSchemaName("audit-log"), getSchemaName("2fa_codes")]).toStrictEqual([
        "postTitlesSchema",
        "auditLogSchema",
        "_2FaCodesSchema",
      ]);
    });

    it("should check Insert on the way in and Row on the way out, with the generated types", () => {
      const model = createModel([table("posts")]);

      const { schemas, imports } = getTableSchemas({
        model,
        tables: model.tables,
        types: { from: "generated", module: "./app.types" },
      });

      expect(imports).toStrictEqual([`import type { PostsInsert, PostsRow } from "./app.types";`]);
      expect(schemas).toStrictEqual([
        {
          name: "postsSchema",
          input: "PostsInsert",
          output: "PostsRow",
          schema: {
            title: "posts",
            type: "object",
            properties: { id: { type: "number" }, title: { type: "string" } },
            required: ["title"],
          },
        },
      ]);
    });

    it("should take Supabase's types, and a view's Row on the way in too", () => {
      const model = createModel([table("posts"), table("titles", { kind: "view" })]);

      const { schemas, imports } = getTableSchemas({
        model,
        tables: model.tables,
        types: { from: "supabase", module: "./database.types", schema: "public" },
      });

      expect(imports).toStrictEqual([`import type { Database } from "./database.types";`]);
      expect(schemas.map(({ input, output }) => [input, output])).toStrictEqual([
        [`Database["public"]["Tables"]["posts"]["Insert"]`, `Database["public"]["Tables"]["posts"]["Row"]`],
        [`Database["public"]["Views"]["titles"]["Row"]`, `Database["public"]["Views"]["titles"]["Row"]`],
      ]);
    });

    it("should import no types without tables", () => {
      expect(
        getTableSchemas({ model: createModel([]), tables: [], types: { from: "generated", module: "./app.types" } }),
      ).toStrictEqual({ schemas: [], imports: [] });
    });
  });
});
