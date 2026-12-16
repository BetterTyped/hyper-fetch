import { diff } from "commands/diff";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import { stringify as stringifyYaml } from "yaml";

import { captureOutput, mockExit } from "../../shared/cli";

const schemaPath = path.resolve(__dirname, "../../codegen/openapi/schemas/v3/petstore-expanded.json");

describe("cli commands [ Diff ]", () => {
  const originalArgv = process.argv;
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const run = async (...args: string[]) => {
    const argv = [...args, "--cwd", cwd];
    process.argv = ["node", "hyper-fetch", "diff", ...argv];
    await diff.parseAsync(argv, { from: "user" });
  };

  beforeEach(() => {
    // Commander keeps parsed option values on the command, reset them so flags do not leak between specs
    diff.options.forEach((option) => {
      diff.setOptionValue(option.attributeName(), option.defaultValue);
    });
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-diff-"));
    const schema = fs.readJsonSync(schemaPath);
    fs.writeJsonSync(path.join(cwd, "old.json"), schema);
    // The new version, in YAML: one operation removed and one optional query param added
    delete schema.paths["/user/logout"];
    schema.paths["/store/inventory"].get.parameters = [{ name: "warehouse", in: "query", schema: { type: "string" } }];
    fs.writeFileSync(path.join(cwd, "new.yaml"), stringifyYaml(schema));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(cwd);
  });

  it("should print the changes as text and exit with 0", async () => {
    await run("old.json", "new.yaml");

    expect(output.getOutput()).toBe(
      [
        "1 breaking change, 1 non-breaking change",
        "",
        "Breaking:",
        "  sdk.user.logout.$get (GET /user/logout)",
        "    - the operation was removed",
        "",
        "Non-breaking:",
        "  sdk.store.inventory.$get (GET /store/inventory)",
        "    - query param `warehouse` was added, optional",
      ].join("\n"),
    );
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("should print JSON with --format json", async () => {
    await run("old.json", "new.yaml", "--format", "json");

    expect(JSON.parse(output.getOutput())).toMatchObject({
      breaking: [{ kind: "operation-removed", sdkPath: "sdk.user.logout.$get" }],
      nonBreaking: [{ kind: "parameter-added", sdkPath: "sdk.store.inventory.$get" }],
    });
  });

  it("should print Markdown with --format md", async () => {
    await run("old.json", "new.yaml", "--format", "md");

    expect(output.getOutput()).toStartWith("## API changes\n\n**1 breaking change, 1 non-breaking change**");
  });

  it("should exit with 1 on breaking changes with --fail-on breaking", async () => {
    await run("old.json", "new.yaml", "--fail-on", "breaking");

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("should exit with 0 with --fail-on breaking when nothing breaks", async () => {
    await run("old.json", "old.json", "--fail-on", "breaking");

    expect(output.getOutput()).toBe("No API changes.");
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("should fail without two schemas", async () => {
    await run("old.json");

    expect(output.getOutput()).toInclude("Pass the schema before and after the change");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("should fail on an unknown format", async () => {
    await run("old.json", "new.yaml", "--format", "html");

    expect(output.getOutput()).toInclude("format");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("should fail when a schema cannot be read", async () => {
    await run("old.json", "missing.json");

    expect(output.getOutput()).toInclude("ENOENT");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it.each(["--help", "-h"])("should print the usage and flags for %s", async (flag) => {
    await run(flag);

    expect(output.getOutput()).toInclude("Usage: hyper-fetch diff <old> <new> [options]");
    expect(output.getOutput()).toMatch(/--fail-on\s+│ Exit with code 1 when there is a breaking change/);
    expect(exit).not.toHaveBeenCalled();
  });
});
