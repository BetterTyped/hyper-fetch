import { generateDatabase } from "codegen/generate-database";
import { readTrailbase } from "codegen/readers/trailbase/trailbase.reader";
import * as fs from "fs-extra";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { inject } from "vitest";

/**
 * The `trailbase` reader against a TrailBase server started by `global-setup.ts` with the depot in `traildepot`:
 * `kitchen` and `notes` grant `SCHEMA`, `secret` does not.
 */
const url = inject("trailbaseUrl");
const configPath = path.join(__dirname, "traildepot/config.textproto");
const config = fs.readFileSync(configPath, "utf8");

const temp = path.join(__dirname, "__temp__");
const tsgo = path.resolve(__dirname, "../../../../node_modules/.bin/tsgo");

/** Type-checks files in `__temp__` on their own, the way a project that imports the generated files would */
const typecheck = (files: Record<string, string>) => {
  Object.entries(files).forEach(([name, code]) => fs.writeFileSync(path.join(temp, name), code));
  fs.writeJsonSync(path.join(temp, "tsconfig.json"), {
    compilerOptions: { strict: true, noEmit: true, module: "esnext", moduleResolution: "bundler", skipLibCheck: true },
    include: ["*.ts"],
  });
  return spawnSync(tsgo, ["-p", path.join(temp, "tsconfig.json")], { encoding: "utf8" });
};

/** The code with every run of whitespace made one space and no trailing commas, so prettier's line breaks do not matter */
const flatten = (code: string) => code.replaceAll(/,(\s*[)}\]])/g, "$1").replaceAll(/\s+/g, " ");

const unreadSecret = {
  table: "secret",
  reason:
    "the server refused to hand out its schema. Add SCHEMA to its acl_world in traildepot/config.textproto, or to its acl_authenticated and send a user's Authorization in headers.",
};

const options = {
  name: "trail",
  reader: "trailbase",
  source: url,
  config: "traildepot/config.textproto",
  output: "__temp__",
  cwd: __dirname,
} as const;

describe("TrailBase reader [ Backend ]", () => {
  beforeEach(() => {
    fs.removeSync(temp);
    fs.mkdirpSync(temp);
  });

  afterAll(() => {
    fs.removeSync(temp);
  });

  it("should read the columns of every record API that hands out its schema", async () => {
    const { model, unread } = await readTrailbase({ url, config, configPath: "config.textproto" });

    expect(model.source).toBe(url);
    expect(model.tables.map((table) => [table.name, table.live])).toStrictEqual([
      ["kitchen", true],
      ["notes", false],
    ]);
    expect(unread.map((item) => item.table)).toStrictEqual(["secret"]);

    const kitchen = model.tables[0];
    // The schema does not mark the key, so the reader never guesses it
    expect(kitchen.primaryKey).toBeUndefined();
    expect(
      Object.fromEntries(
        kitchen.columns.map((column) => [column.name, [column.type.kind, column.nullable, column.hasDefault]]),
      ),
    ).toStrictEqual({
      anything: ["unknown", true, true],
      body: ["string", true, true],
      count: ["number", true, true],
      data: ["string", true, true],
      doc: ["json", true, true],
      flag: ["number", false, true],
      id: ["number", false, true],
      meta: ["string", true, true],
      score: ["number", false, true],
      title: ["string", false, false],
    });
    expect(model.tables[1].columns).toStrictEqual([
      { name: "body", type: { kind: "string" }, nullable: false, hasDefault: false, readOnly: false },
      // The UUID key has a default, so inserts may leave it out
      { name: "id", type: { kind: "string" }, nullable: false, hasDefault: true, readOnly: false },
    ]);
  });

  it("should print row, insert and update types of each record API", async () => {
    const result = await generateDatabase(options);

    expect(result.unread).toStrictEqual([unreadSecret]);
    const checked = typecheck({
      "parity.ts": [
        `import type * as Trail from "./trail.types";`,
        `type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;`,
        `const same = <A, B>(check: Equal<A, B>) => check;`,
        `same<Trail.KitchenRow, { anything: unknown; body: string | null; count: number | null; data: string | null; doc: Trail.Json | null; flag: number; id: number; meta: string | null; score: number; title: string }>(true);`,
        `same<Trail.KitchenInsert, { anything?: unknown; body?: string | null; count?: number | null; data?: string | null; doc?: Trail.Json | null; flag?: number; id?: number; meta?: string | null; score?: number; title: string }>(true);`,
        `same<Trail.KitchenUpdate, Partial<Trail.KitchenInsert>>(true);`,
        `same<Trail.NotesRow, { body: string; id: string }>(true);`,
        `same<Trail.NotesInsert, { body: string; id?: string }>(true);`,
      ].join("\n"),
    });

    expect(checked.stdout).toBe("");
    expect(checked.status).toBe(0);
  });

  it("should write collections for the record APIs whose key the config names", async () => {
    const result = await generateDatabase({
      ...options,
      emit: { collections: { preset: "trailbase", tables: { kitchen: { key: "id", pageSize: 50 } } } },
    });

    expect(result.skipped).toStrictEqual([
      {
        table: "notes",
        reason:
          "the backend does not say which column is its primary key. Name its key in emit.collections.tables.notes.key.",
      },
    ]);
    const code = flatten(fs.readFileSync(path.join(temp, "trail.db.ts"), "utf8"));
    // `kitchen` enables subscriptions, so its collection gets the socket
    expect(code).toContain(
      `kitchen: trailbaseCollection(rowType<KitchenRow, KitchenInsert>(), { client, socket, api: "kitchen", key: "id", pageSize: 50 })`,
    );
    expect(code).toContain(
      "export const createCollections = ({ client, socket }: { client: ClientInstance; socket?: SocketInstance }) => ({",
    );
  });

  it("should pass no socket to record APIs without subscriptions", async () => {
    await generateDatabase({
      ...options,
      emit: { collections: { preset: "trailbase", tables: { notes: { key: "id" } } } },
    });

    const code = flatten(fs.readFileSync(path.join(temp, "trail.db.ts"), "utf8"));
    expect(code).toContain(
      `notes: trailbaseCollection(rowType<NotesRow, NotesInsert>(), { client, api: "notes", key: "id" })`,
    );
    expect(code).toContain("export const createCollections = ({ client }: { client: ClientInstance }) => ({");
    expect(code).not.toContain("SocketInstance");
  });

  it("should list a record API the server does not have", async () => {
    const { unread } = await readTrailbase({
      url,
      config: `${config}\nrecord_apis { name: "missing" table_name: "missing" }`,
      configPath: "config.textproto",
    });

    expect(unread).toContainEqual({
      table: "missing",
      reason: "the server has no such record API. Is config.textproto the config the server runs with?",
    });
  });

  it("should fail when no record API hands out its schema", async () => {
    await expect(
      readTrailbase({ url, config: `record_apis { name: "secret" }`, configPath: "config.textproto" }),
    ).rejects.toThrow(`Cannot read the record APIs of ${url}: none of them handed out its schema.\nsecret: the server`);
  });

  it("should fail when the config is missing", async () => {
    await expect(generateDatabase({ ...options, config: "missing/config.textproto" })).rejects.toThrow(
      `Cannot find the TrailBase config at ${path.join(__dirname, "missing/config.textproto")}.`,
    );
  });
});
