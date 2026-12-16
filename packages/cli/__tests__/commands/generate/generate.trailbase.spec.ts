import { generate } from "commands/generate";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

import { captureOutput, mockExit } from "../../shared/cli";
import { createSpinnerMock } from "../../shared/ora.mock";
import { startTrailbase, trailbaseFixtures } from "../../shared/trailbase-server";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));

/**
 * `hyper-fetch generate` with a trailbase entry in the config: against TrailBase in Docker under `pnpm test:trailbase`,
 * and against the answers recorded from it in `vitest run`
 */
describe("cli commands [ Generate ] from a TrailBase server", () => {
  const originalArgv = process.argv;
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;
  let url = "";
  let closeServer = async () => {};

  beforeAll(async () => {
    const server = await startTrailbase();
    url = server.url;
    closeServer = server.close;
  });

  afterAll(async () => {
    await closeServer();
  });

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
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-trailbase-"));
    fs.copySync(
      path.join(trailbaseFixtures, "traildepot/config.textproto"),
      path.join(cwd, "traildepot/config.textproto"),
    );
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(cwd);
  });

  it("should write the types and collections and list the record APIs it skipped", async () => {
    writeConfig({
      name: "trail",
      reader: "trailbase",
      source: url,
      output: "src/db",
      emit: { collections: { preset: "trailbase", tables: { kitchen: { key: "id" } } } },
    });

    await run();

    expect(exit).toHaveBeenCalledWith(0);
    expect(fs.readFileSync(path.join(cwd, "src/db/trail.types.ts"), "utf8")).toContain("export type KitchenRow = {");
    expect(fs.readFileSync(path.join(cwd, "src/db/trail.db.ts"), "utf8")).toContain("kitchen: trailbaseCollection(");
    expect(output.getOutput()).toContain("warn   secret: not read, the server refused to hand out its schema.");
    expect(output.getOutput()).toContain("warn   notes: no collection, the backend does not say which column");
  });

  it("should fail with the reason when the server's config is missing", async () => {
    writeConfig({ name: "trail", reader: "trailbase", source: url, config: "missing.textproto", output: "src/db" });

    await run();

    expect(exit).toHaveBeenCalledWith(1);
    expect(output.getOutput()).toContain("Cannot find the TrailBase config at");
    expect(fs.existsSync(path.join(cwd, "src/db"))).toBeFalse();
  });
});
