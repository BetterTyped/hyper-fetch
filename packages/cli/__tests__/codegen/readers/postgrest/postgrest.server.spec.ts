import { generateDatabase } from "codegen/generate-database";
import { readPostgrest } from "codegen/readers/postgrest/postgrest.reader";
import * as fs from "fs-extra";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

import { fixtures } from "../../../shared/database";
import { postgrestHeaders as headers, recordedDocument, startPostgrest } from "../../../shared/postgrest-server";

/**
 * The `postgrest` reader against a PostgREST server that exposes the `codegen` schema of `fixture.sql`: the PostgREST
 * adapter's stack under `pnpm test:backend`, and the document recorded from it in `vitest run`.
 */
let postgrestUrl = "";
let closeServer = async () => {};

/** What the document leaves out about the fixture: identity, serial and generated columns, and `'{}'` defaults */
const columns = {
  kitchen: { readOnly: ["id", "title_upper"], hasDefault: ["tags", "raw"] },
  serials: { hasDefault: ["id"] },
};

const temp = path.join(fixtures, "__temp_postgrest__");
const tsgo = path.resolve(fixtures, "../../../../node_modules/.bin/tsgo");

const typecheck = (files: Record<string, string>) => {
  Object.entries(files).forEach(([name, code]) => fs.writeFileSync(path.join(temp, name), code));
  fs.writeJsonSync(path.join(temp, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", skipLibCheck: true },
    include: ["*.ts", "../fixture.database.types.ts"],
  });
  return spawnSync(tsgo, ["-p", path.join(temp, "tsconfig.json")], { encoding: "utf8" });
};

describe("PostgREST document reader", () => {
  beforeAll(async () => {
    const server = await startPostgrest();
    postgrestUrl = server.url;
    closeServer = server.close;
  });

  beforeEach(() => {
    fs.removeSync(temp);
    fs.mkdirpSync(temp);
  });

  afterAll(async () => {
    fs.removeSync(temp);
    await closeServer();
  });

  it("should get the document recorded in postgrest.document.json from the server", async () => {
    const response = await fetch(postgrestUrl, { headers });

    // Record it again from `pnpm test:backend` when PostgREST or `fixture.sql` changes
    expect(await response.json()).toStrictEqual(recordedDocument);
  });

  it("should read tables, keys, defaults and comments from the document", async () => {
    const model = await readPostgrest({ source: postgrestUrl, cwd: fixtures, headers, columns });

    expect(model.source).toBe(`the PostgREST document at ${postgrestUrl}/`);
    expect(Object.fromEntries(model.tables.map((table) => [table.name, table.primaryKey]))).toStrictEqual({
      by_uuid: ["id"],
      json_key: ["doc"],
      kitchen: ["id"],
      kitchen_titles: ["id"],
      no_key: [],
      pair: ["left_id", "right_id"],
      serials: ["id"],
      tasks: ["id"],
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
    expect(model.enums).toStrictEqual([
      { name: "post_status", values: ["draft", "published", "archived"] },
      { name: "priority", values: ["low", "high"] },
    ]);
  });

  it("should print the same table types as supabase gen types, with the columns the config fills in", async () => {
    await generateDatabase({
      name: "app",
      reader: "postgrest",
      source: postgrestUrl,
      headers,
      columns,
      output: "__temp_postgrest__",
      cwd: fixtures,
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
        `import type { Database } from "../fixture.database.types";`,
        `import type * as App from "./app.types";`,
        `type Tables = Database["codegen"]["Tables"];`,
        `type Views = Database["codegen"]["Views"];`,
        `type Nullable<T> = { [K in keyof T]: T[K] | null };`,
        `type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;`,
        `const same = <A, B>(check: Equal<A, B>) => check;`,
        ...checks,
        `same<App.PostStatus, Database["codegen"]["Enums"]["post_status"]>(true);`,
        `same<App.Priority, Database["codegen"]["Enums"]["priority"]>(true);`,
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
      readPostgrest({ source: postgrestUrl, cwd: fixtures, headers, columns: { kitchen: { readOnly: ["uuid"] } } }),
    ).rejects.toThrow('columns.kitchen.readOnly names "uuid", which is not a column of kitchen.');
  });
});
