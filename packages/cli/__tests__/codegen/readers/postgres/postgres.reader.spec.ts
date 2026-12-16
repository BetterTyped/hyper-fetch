import { generateDatabase } from "codegen/generate-database";
import { readPostgres } from "codegen/readers/postgres/postgres.reader";
import * as fs from "fs-extra";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

import { fixtures, startDatabase } from "../../../shared/database";

/**
 * The `postgres` reader against the tables of `fixture.sql` in the `codegen` schema: in Postgres compiled to
 * WebAssembly, and in the Docker Postgres of the PostgREST adapter's stack under `pnpm test:backend`.
 */
let connectionString = "";
let closeDatabase = async () => {};

const temp = path.join(__dirname, "__temp__");
const tsgo = path.resolve(__dirname, "../../../../../../node_modules/.bin/tsgo");

/** Type-checks files in `__temp__` on their own, the way a project that imports the generated files would */
const typecheck = (files: Record<string, string>) => {
  Object.entries(files).forEach(([name, code]) => fs.writeFileSync(path.join(temp, name), code));
  fs.writeJsonSync(path.join(temp, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", skipLibCheck: true },
    include: ["*.ts", path.join(fixtures, "fixture.database.types.ts")],
  });
  return spawnSync(tsgo, ["-p", path.join(temp, "tsconfig.json")], { encoding: "utf8" });
};

/** Asserts two types are the same, failing the type-check on the line that differs */
const equalHelper = `type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const same = <A, B>(check: Equal<A, B>) => check;`;

describe("Postgres reader", () => {
  beforeAll(async () => {
    const database = await startDatabase();
    connectionString = database.url;
    closeDatabase = database.close;
  });

  beforeEach(() => {
    fs.removeSync(temp);
    fs.mkdirpSync(temp);
  });

  afterAll(async () => {
    fs.removeSync(temp);
    await closeDatabase();
  });

  it("should read every table and view with its kind and primary key", async () => {
    const model = await readPostgres({ connectionString, schema: "codegen" });

    expect(model.source).toBe(`schema "codegen" of postgres://postgres@${new URL(connectionString).host}/postgres`);
    expect(model.tables.map(({ name, kind, primaryKey }) => ({ name, kind, primaryKey }))).toStrictEqual([
      { name: "by_uuid", kind: "table", primaryKey: ["id"] },
      { name: "json_key", kind: "table", primaryKey: ["doc"] },
      { name: "kitchen", kind: "table", primaryKey: ["id"] },
      { name: "kitchen_titles", kind: "view", primaryKey: [] },
      { name: "no_key", kind: "table", primaryKey: [] },
      { name: "pair", kind: "table", primaryKey: ["left_id", "right_id"] },
      { name: "serials", kind: "table", primaryKey: ["id"] },
      { name: "tasks", kind: "table", primaryKey: ["id"] },
    ]);
    expect(model.enums).toStrictEqual([
      { name: "post_status", values: ["draft", "published", "archived"] },
      { name: "priority", values: ["low", "high"] },
    ]);
  });

  it("should read defaults, identity, generated columns and comments", async () => {
    const model = await readPostgres({ connectionString, schema: "codegen" });
    const kitchen = model.tables.find((table) => table.name === "kitchen")!;
    const column = (name: string) => kitchen.columns.find((item) => item.name === name);

    expect(kitchen.description).toBe("Every column type the reader maps");
    expect(column("id")).toMatchObject({ hasDefault: true, readOnly: true, nullable: false });
    expect(column("uid")).toMatchObject({ hasDefault: true, readOnly: false, nullable: false });
    expect(column("title")).toMatchObject({ hasDefault: false, description: "The title shown in lists" });
    expect(column("title_upper")).toMatchObject({ hasDefault: false, readOnly: true, nullable: true });
    expect(column("contact")?.type).toStrictEqual({ kind: "string" });
    expect(column("statuses")?.type).toStrictEqual({ kind: "array", item: { kind: "enum", name: "post_status" } });
    expect(model.tables.find((table) => table.name === "serials")?.columns[0]).toMatchObject({
      name: "id",
      hasDefault: true,
      readOnly: false,
    });
  });

  it("should print the same table types as supabase gen types", async () => {
    await generateDatabase({
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "__temp__",
      cwd: __dirname,
    });
    const tables = ["by_uuid", "json_key", "kitchen", "no_key", "pair", "serials", "tasks"];
    const checks = tables.flatMap((table) => {
      const base = table.replaceAll(/(^|_)(\w)/g, (_, __, letter: string) => letter.toUpperCase());
      return ["Row", "Insert", "Update"].map(
        (type) => `same<App.${base}${type}, Tables["${table}"]["${type}"]>(true);`,
      );
    });

    const result = typecheck({
      "parity.ts": [
        `import type { Database } from "${path.join(fixtures, "fixture.database.types")}";`,
        `import type * as App from "./app.types";`,
        `type Tables = Database["codegen"]["Tables"];`,
        `type Views = Database["codegen"]["Views"];`,
        `type Nullable<T> = { [K in keyof T]: T[K] | null };`,
        equalHelper,
        ...checks,
        `same<App.PostStatus, Database["codegen"]["Enums"]["post_status"]>(true);`,
        `same<App.Priority, Database["codegen"]["Enums"]["priority"]>(true);`,
        // A view's columns are nullable, as Postgres reports them. supabase gen types follows the view to its table.
        `same<App.KitchenTitlesRow, Nullable<Views["kitchen_titles"]["Row"]>>(true);`,
        `same<App.KitchenTitlesInsert, Views["kitchen_titles"]["Insert"]>(true);`,
      ].join("\n"),
    });

    expect(result.stdout).toBe("");
    expect(result.status).toBe(0);
  });

  it("should type collections with the Database type supabase gen types wrote, and write no types", async () => {
    const result = await generateDatabase({
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "__temp__",
      cwd: __dirname,
      emit: {
        collections: {
          preset: "supabase",
          types: { supabase: path.relative(__dirname, path.join(fixtures, "fixture.database.types.ts")) },
          tables: { kitchen_titles: { key: "id" } },
        },
      },
    });

    expect(result.files.map((file) => path.basename(file.path))).toStrictEqual(["app.db.ts"]);
    const code = fs.readFileSync(path.join(temp, "app.db.ts"), "utf8");
    expect(code).toContain(`import type { Database } from "../../../../backend/fixture.database.types";`);
    const typed = typecheck({
      "check.ts": [
        `import type { Database } from "${path.join(fixtures, "fixture.database.types")}";`,
        `import type { createCollections } from "./app.db";`,
        `type Collections = ReturnType<typeof createCollections>;`,
        `type Tables = Database["codegen"]["Tables"];`,
        `type RowOf<C> = C extends { __types?: { row: infer Row } } ? Row : never;`,
        `type InputOf<C> = C extends { __types?: { input: infer Input } } ? Input : never;`,
        equalHelper,
        `same<RowOf<Collections["kitchen"]>, Tables["kitchen"]["Row"]>(true);`,
        `same<InputOf<Collections["kitchen"]>, Tables["kitchen"]["Insert"]>(true);`,
        `same<RowOf<Collections["kitchen_titles"]>, Database["codegen"]["Views"]["kitchen_titles"]["Row"]>(true);`,
      ].join("\n"),
    });

    expect(typed.stdout).toBe("");
    expect(typed.status).toBe(0);
  });

  it("should fail when the Supabase types file does not exist", async () => {
    const generating = generateDatabase({
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "__temp__",
      cwd: __dirname,
      emit: { collections: { preset: "supabase", types: { supabase: "database.types.ts" } } },
    });

    await expect(generating).rejects.toThrow(
      `Cannot find the Supabase types at ${path.join(__dirname, "database.types.ts")}. Set emit.collections.types.supabase to the file \`supabase gen types\` writes.`,
    );
  });

  it("should list the tables that get no collection, with the reason", async () => {
    const result = await generateDatabase({
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "__temp__",
      cwd: __dirname,
      emit: { collections: { preset: "postgrest", tables: { no_key: { key: "a" } } } },
    });

    expect(result.skipped).toStrictEqual([
      { table: "json_key", reason: 'its primary key "doc" is not a string or a number.' },
      {
        table: "kitchen_titles",
        reason:
          "it is a view, and views have no primary key. Name its key in emit.collections.tables.kitchen_titles.key.",
      },
      {
        table: "pair",
        reason:
          "its primary key has 2 columns (left_id, right_id), and a collection keys rows by one. Name its key in emit.collections.tables.pair.key, if one column is unique.",
      },
    ]);
    const code = fs.readFileSync(path.join(temp, "app.db.ts"), "utf8");
    expect(code).toContain(
      `no_key: postgrestCollection(rowType<NoKeyRow, NoKeyInsert>(), { client, table: "no_key", key: "a" })`,
    );
  });

  it("should not write files whose code did not change", async () => {
    const options = {
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "__temp__",
      cwd: __dirname,
    } as const;
    await generateDatabase({ ...options, emit: { collections: { preset: "supabase" } } });

    const result = await generateDatabase({ ...options, emit: { collections: { preset: "supabase" } } });

    expect(result.files.map((file) => file.changed)).toStrictEqual([false, false]);
  });

  it("should fail with the schema's name when it has no tables", async () => {
    await expect(readPostgres({ connectionString, schema: "missing" })).rejects.toThrow(
      `Cannot read schema "missing" of postgres://postgres@${new URL(connectionString).host}/postgres: it has no tables or views.`,
    );
  });

  it("should fail without the password when the connection is refused", async () => {
    const refused = "postgres://postgres:secret-password@localhost:1/postgres";

    // The whole message is compared, so the password cannot be in it
    await expect(readPostgres({ connectionString: refused, schema: "public" })).rejects.toMatchObject({
      message:
        'Cannot read schema "public" of postgres://postgres@localhost:1/postgres: the connection was refused. Is the database running?',
    });
  });
});
