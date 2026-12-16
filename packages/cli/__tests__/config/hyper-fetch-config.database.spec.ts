import { defineConfig, loadConfigFile } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

describe("Config [ hyper-fetch.config ] database entries", () => {
  let cwd: string;
  let files = 0;

  // A file per load, because an imported module is cached by its path
  const load = (config: unknown) => {
    files += 1;
    const file = path.join(cwd, `hyper-fetch.config.${files}.mjs`);
    fs.writeFileSync(file, `export default ${JSON.stringify(config)};`);
    return loadConfigFile(file);
  };

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-config-database-"));
  });

  afterEach(() => {
    fs.removeSync(cwd);
  });

  it("should read a postgres entry and default the schema to public", async () => {
    const config = await load({
      sdks: [
        {
          name: "app",
          reader: "postgres",
          source: "postgres://reader@localhost/app",
          output: "src/db",
          emit: {
            collections: { preset: "supabase", tables: { posts: { version: "updated_at", stable: ["team_id"] } } },
          },
        },
      ],
    });

    expect(config.sdks[0]).toStrictEqual({
      name: "app",
      reader: "postgres",
      source: "postgres://reader@localhost/app",
      schema: "public",
      output: "src/db",
      emit: { collections: { preset: "supabase", tables: { posts: { version: "updated_at", stable: ["team_id"] } } } },
    });
  });

  it("should keep reading OpenAPI entries next to database entries", async () => {
    const config = await load({
      sdks: [
        { name: "petstore", source: "./openapi.yaml", output: "src/api" },
        { name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db" },
      ],
    });

    expect(config.sdks.map((entry) => entry.reader)).toStrictEqual([undefined, "postgres"]);
  });

  it("should say what to set when the connection string is missing", async () => {
    await expect(load({ sdks: [{ name: "app", reader: "postgres", output: "src/db" }] })).rejects.toThrow(
      "Set it to a connection string, such as process.env.DATABASE_URL. The variable may be missing.\n  → at sdks[0].source",
    );
  });

  it("should reject options a database entry does not have", async () => {
    await expect(
      load({
        sdks: [{ name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db", headers: {} }],
      }),
    ).rejects.toThrow('Unrecognized key: "headers"');
  });

  it("should reject an unknown preset and unknown table options", async () => {
    const entry = { name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db" };

    await expect(load({ sdks: [{ ...entry, emit: { collections: { preset: "firebase" } } }] })).rejects.toThrow(
      "sdks[0].emit.collections.preset",
    );
    await expect(
      load({
        sdks: [{ ...entry, emit: { collections: { preset: "postgrest", tables: { posts: { compare: "id" } } } } }],
      }),
    ).rejects.toThrow('Unrecognized key: "compare"');
  });

  it("should read a trailbase entry and default its config to traildepot/config.textproto", async () => {
    const config = await load({
      sdks: [
        {
          name: "trail",
          reader: "trailbase",
          source: "http://localhost:4000",
          output: "src/db",
          headers: { Authorization: "Bearer token" },
          emit: { collections: { preset: "trailbase", tables: { todos: { key: "id", pageSize: 50 } } } },
        },
      ],
    });

    expect(config.sdks[0]).toStrictEqual({
      name: "trail",
      reader: "trailbase",
      source: "http://localhost:4000",
      config: "traildepot/config.textproto",
      output: "src/db",
      headers: { Authorization: "Bearer token" },
      emit: { collections: { preset: "trailbase", tables: { todos: { key: "id", pageSize: 50 } } } },
    });
  });

  it("should take only the presets of the entry's backend", async () => {
    const postgresEntry = { name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db" };
    const trailbaseEntry = { name: "app", reader: "trailbase", source: "http://localhost:4000", output: "src/db" };

    await expect(
      load({ sdks: [{ ...postgresEntry, emit: { collections: { preset: "trailbase" } } }] }),
    ).rejects.toThrow("sdks[0].emit.collections.preset");
    await expect(
      load({ sdks: [{ ...trailbaseEntry, emit: { collections: { preset: "supabase" } } }] }),
    ).rejects.toThrow("sdks[0].emit.collections.preset");
  });

  it("should take Supabase's types for postgres and postgrest entries only", async () => {
    const collections = { preset: "supabase", types: { supabase: "./src/database.types.ts" } };
    const entries = [
      { name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db" },
      { name: "rest", reader: "postgrest", source: "http://localhost:3000", output: "src/db" },
    ];
    const trailbaseEntry = { name: "trail", reader: "trailbase", source: "http://localhost:4000", output: "src/db" };

    const config = await load({ sdks: entries.map((entry) => ({ ...entry, emit: { collections } })) });

    expect(config.sdks.map((entry) => entry.emit && "collections" in entry.emit && entry.emit.collections)).toStrictEqual([
      collections,
      collections,
    ]);
    await expect(
      load({
        sdks: [{ ...trailbaseEntry, emit: { collections: { preset: "trailbase", types: { supabase: "./a.ts" } } } }],
      }),
    ).rejects.toThrow("sdks[0].emit.collections");
  });

  it("should read a postgrest entry with the columns the document leaves out", async () => {
    const entry = {
      name: "app",
      reader: "postgrest",
      source: "http://localhost:3000",
      headers: { "Accept-Profile": "api" },
      output: "src/db",
      columns: { posts: { readOnly: ["id"], hasDefault: ["tags"] } },
      emit: { collections: { preset: "postgrest", tables: { posts: { version: "updated_at" } } } },
    };

    const config = await load({ sdks: [entry] });

    expect(config.sdks[0]).toStrictEqual(entry);
    await expect(load({ sdks: [{ ...entry, columns: { posts: { generated: ["id"] } } }] })).rejects.toThrow(
      'Unrecognized key: "generated"',
    );
    await expect(load({ sdks: [{ ...entry, emit: { collections: { preset: "trailbase" } } }] })).rejects.toThrow(
      "sdks[0].emit.collections.preset",
    );
  });

  it("should say what to set when the TrailBase URL is missing", async () => {
    await expect(load({ sdks: [{ name: "trail", reader: "trailbase", output: "src/db" }] })).rejects.toThrow(
      "Set it to the server's URL, such as process.env.TRAILBASE_URL. The variable may be missing.\n  → at sdks[0].source",
    );
  });

  it("should reject a reader it does not know", async () => {
    await expect(
      load({ sdks: [{ name: "app", reader: "mysql", source: "mysql://localhost/app", output: "src/db" }] }),
    ).rejects.toThrow("sdks[0].reader");
  });

  it("should type a connection string that may be undefined, as process.env gives it", () => {
    const source: string | undefined = undefined;

    expect(defineConfig({ sdks: [{ name: "app", reader: "postgres", source, output: "src/db" }] }).sdks).toHaveLength(
      1,
    );
  });
});
