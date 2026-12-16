import { generateDatabase } from "codegen/generate-database";
import { readPostgrest } from "codegen/readers/postgrest/postgrest.reader";
import * as fs from "fs-extra";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import postgres from "postgres";

/**
 * The `postgrest` reader against the PostgREST of the PostgREST adapter's stack, which exposes the `codegen` schema of
 * `fixture.sql`. `pnpm test:backend` starts the stack and sets `POSTGREST_URL` and `POSTGRES_URL`.
 */
const postgrestUrl = process.env.POSTGREST_URL;
const connectionString = process.env.POSTGRES_URL;
if (!postgrestUrl || !connectionString) {
  throw new Error("POSTGREST_URL or POSTGRES_URL is not set. Run the backend specs with `pnpm test:backend`.");
}

/** PostgREST serves the document of its first schema, and of another one for this header */
const headers = { "Accept-Profile": "codegen" };

/** What the document leaves out about the fixture: identity, serial and generated columns, and `'{}'` defaults */
const columns = {
  kitchen: { readOnly: ["id", "title_upper"], hasDefault: ["tags", "raw"] },
  serials: { hasDefault: ["id"] },
};

const temp = path.join(__dirname, "__temp_postgrest__");
const tsgo = path.resolve(__dirname, "../../../../node_modules/.bin/tsgo");

const typecheck = (files: Record<string, string>) => {
  Object.entries(files).forEach(([name, code]) => fs.writeFileSync(path.join(temp, name), code));
  fs.writeJsonSync(path.join(temp, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", skipLibCheck: true },
    include: ["*.ts", "../fixture.database.types.ts"],
  });
  return spawnSync(tsgo, ["-p", path.join(temp, "tsconfig.json")], { encoding: "utf8" });
};

/** Waits until PostgREST's schema cache has the fixture, which it reloads after `fixture.sql` notifies it */
const waitForSchema = async () => {
  await vi.waitFor(
    async () => {
      const response = await fetch(postgrestUrl, { headers });
      const document = (await response.json()) as { definitions?: Record<string, unknown> };
      expect(Object.keys(document.definitions ?? {})).toContain("kitchen_titles");
    },
    { timeout: 10_000, interval: 100 },
  );
};

describe("PostgREST document reader [ Backend ]", () => {
  beforeAll(async () => {
    const sql = postgres(connectionString, { max: 1, onnotice: () => {} });
    await sql.unsafe(fs.readFileSync(path.join(__dirname, "fixture.sql"), "utf8"));
    await sql.end();
    await waitForSchema();
  });

  beforeEach(() => {
    fs.removeSync(temp);
    fs.mkdirpSync(temp);
  });

  afterAll(() => {
    fs.removeSync(temp);
  });

  it("should read tables, keys, defaults and comments from the document", async () => {
    const model = await readPostgrest({ source: postgrestUrl, cwd: __dirname, headers, columns });

    expect(model.source).toBe(`the PostgREST document at ${postgrestUrl}/`);
    expect(Object.fromEntries(model.tables.map((table) => [table.name, table.primaryKey]))).toStrictEqual({
      by_uuid: ["id"],
      json_key: ["doc"],
      kitchen: ["id"],
      kitchen_titles: ["id"],
      no_key: [],
      pair: ["left_id", "right_id"],
      serials: ["id"],
    });
    const kitchen = model.tables.find((table) => table.name === "kitchen");
    expect(kitchen?.description).toBe("Every column type the reader maps");
    expect(kitchen?.columns.find((column) => column.name === "title")).toStrictEqual({
      name: "title",
      type: { kind: "string" },
      nullable: false,
      hasDefault: false,
      readOnly: false,
      description: "The title shown in lists",
    });
    expect(model.enums).toStrictEqual([{ name: "post_status", values: ["draft", "published", "archived"] }]);
  });

  it("should print the same table types as supabase gen types, with the columns the config fills in", async () => {
    await generateDatabase({
      name: "app",
      reader: "postgrest",
      source: postgrestUrl,
      headers,
      columns,
      output: "__temp_postgrest__",
      cwd: __dirname,
    });
    const tables = ["by_uuid", "json_key", "kitchen", "no_key", "pair", "serials"];
    const checks = tables.flatMap((table) => {
      const base = table.replaceAll(/(^|_)(\w)/g, (_, __, letter: string) => letter.toUpperCase());
      return ["Row", "Insert", "Update"].map(
        (type) => `same<App.${base}${type}, Tables["${table}"]["${type}"]>(true);`,
      );
    });

    const result = typecheck({
      "parity.ts": [
        `import type { Database } from "../fixture.database.types";`,
        `import type * as App from "./app.types";`,
        `type Tables = Database["codegen"]["Tables"];`,
        `type Views = Database["codegen"]["Views"];`,
        `type Nullable<T> = { [K in keyof T]: T[K] | null };`,
        `type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;`,
        `const same = <A, B>(check: Equal<A, B>) => check;`,
        ...checks,
        `same<App.PostStatus, Database["codegen"]["Enums"]["post_status"]>(true);`,
        // The document has no `required` for a view, so its columns are nullable, as the postgres reader types them
        `same<App.KitchenTitlesRow, Nullable<Views["kitchen_titles"]["Row"]>>(true);`,
        `same<App.KitchenTitlesInsert, Views["kitchen_titles"]["Insert"]>(true);`,
      ].join("\n"),
    });

    expect(result.stdout).toBe("");
    expect(result.status).toBe(0);
  });

  it("should fail on fixes that name a column the document does not have", async () => {
    await expect(
      readPostgrest({ source: postgrestUrl, cwd: __dirname, headers, columns: { kitchen: { readOnly: ["uuid"] } } }),
    ).rejects.toThrow('columns.kitchen.readOnly names "uuid", which is not a column of kitchen.');
  });
});
