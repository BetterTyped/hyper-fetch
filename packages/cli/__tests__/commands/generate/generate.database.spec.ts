import { generate } from "commands/generate";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import ora from "ora";

import { captureOutput, mockExit } from "../../shared/cli";
import { startDatabase } from "../../shared/database";
import { createSpinnerMock } from "../../shared/ora.mock";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));

/**
 * `hyper-fetch generate` with a database entry in the config, against the tables of `fixture.sql`: in Postgres
 * compiled to WebAssembly, and in the Docker Postgres under `pnpm test:backend`
 */
describe("cli commands [ Generate ] from a database", () => {
  let connectionString = "";
  let closeDatabase = async () => {};

  beforeAll(async () => {
    const database = await startDatabase();
    connectionString = database.url;
    closeDatabase = database.close;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  const originalArgv = process.argv;
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const run = async () => {
    process.argv = ["node", "hyper-fetch", "generate", "--cwd", cwd];
    await generate.parseAsync(["--cwd", cwd], { from: "user" });
  };

  const writeConfig = (entry: Record<string, unknown>) => {
    fs.writeFileSync(path.join(cwd, "hyper-fetch.config.ts"), `export default { sdks: [${JSON.stringify(entry)}] };`);
  };

  beforeEach(() => {
    generate.options.forEach((option) => {
      generate.setOptionValue(option.attributeName(), option.defaultValue);
    });
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-database-"));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(cwd);
  });

  it("should write the types and collections and list the tables it skipped", async () => {
    writeConfig({
      name: "app",
      reader: "postgres",
      source: connectionString,
      schema: "codegen",
      output: "src/db",
      emit: { collections: { preset: "postgrest" } },
    });

    await run();

    expect(exit).toHaveBeenCalledWith(0);
    expect(fs.readFileSync(path.join(cwd, "src/db/app.types.ts"), "utf8")).toContain("export type KitchenRow = {");
    expect(fs.readFileSync(path.join(cwd, "src/db/app.db.ts"), "utf8")).toContain("kitchen: postgrestCollection(");
    expect(output.getOutput()).toContain("warn   pair: no collection, its primary key has 2 columns");
    expect(output.getOutput()).not.toContain("postgres:postgres@");
  });

  it("should leave the files of a schema that did not change", async () => {
    writeConfig({ name: "app", reader: "postgres", source: connectionString, schema: "codegen", output: "src/db" });
    await run();
    vi.clearAllMocks();

    await run();

    const succeeded = vi
      .mocked(ora)
      .mock.results.flatMap(({ value }) => (value as ReturnType<typeof createSpinnerMock>).succeed.mock.calls);
    expect(succeeded).toStrictEqual([["src/db/app.types.ts unchanged"]]);
  });

  it("should fail with the reason when the database cannot be read", async () => {
    writeConfig({ name: "app", reader: "postgres", source: connectionString, schema: "missing", output: "src/db" });

    await run();

    expect(exit).toHaveBeenCalledWith(1);
    expect(output.getOutput()).toContain('Cannot read schema "missing"');
    expect(fs.existsSync(path.join(cwd, "src/db"))).toBeFalse();
  });
});
