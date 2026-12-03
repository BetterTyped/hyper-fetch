import { confirm, input, select } from "@inquirer/prompts";
import { generate } from "commands/generate";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

import { captureOutput, mockExit } from "../../shared/cli";
import { createSpinnerMock } from "../../shared/ora.mock";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));
vi.mock("@inquirer/prompts", () => ({ input: vi.fn(), select: vi.fn(), confirm: vi.fn() }));

const schemaPath = path.resolve(__dirname, "../../codegen/openapi/schemas/v3/petstore-expanded.json");

describe("cli commands [ Generate ] in a project", () => {
  const originalArgv = process.argv;
  let root = "";
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const run = async (...args: string[]) => {
    const argv = [...args, "--cwd", cwd];
    process.argv = ["node", "hyper-fetch", "generate", ...argv];
    await generate.parseAsync(argv, { from: "user" });
  };

  const sdkPath = (fileName: string) => path.join(cwd, "src", "api", fileName);

  beforeEach(() => {
    vi.clearAllMocks();
    // Commander keeps parsed option values on the command, reset them so flags do not leak between specs
    generate.options.forEach((option) => {
      generate.setOptionValue(option.attributeName(), option.defaultValue);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-generate-"));
    cwd = path.join(root, "app");
    fs.mkdirpSync(cwd);
    fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "app" }));
    fs.writeFileSync(path.join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: {} }));
    fs.copyFileSync(schemaPath, path.join(cwd, "openapi.json"));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(root);
  });

  it.each(["--help", "-h"])("should print the options for %s and change nothing", async (flag) => {
    await run(flag);

    expect(output.getOutput()).toMatch(/--template\s+│ API provider template to use/);
    expect(output.getOutput()).toMatch(/--fileName\s+│ The output file for the SDK./);
    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
  });

  it.each(["openapi", "swagger"])("should write the SDK from the %s schema file", async (template) => {
    await run("--template", template, "--url", "openapi.json", "--fileName", "petstore");

    const sdk = fs.readFileSync(sdkPath("petstore.ts"), "utf8");
    expect(sdk).toContain("export type SdkSchema = {");
    expect(sdk).toContain("export const createSdk = ");
    expect(select).not.toHaveBeenCalled();
    expect(input).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it("should ask for the template, schema and file name", async () => {
    vi.mocked(select).mockResolvedValueOnce("openapi");
    vi.mocked(input).mockResolvedValueOnce("openapi.json").mockResolvedValueOnce("api-openapi.sdk.ts");

    await run();

    expect(fs.existsSync(sdkPath("api-openapi.sdk.ts"))).toBeTrue();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    // The file name is suggested after the template
    expect(vi.mocked(input).mock.calls[1][0].default).toBe("api-openapi.sdk.ts");

    const { validate } = vi.mocked(input).mock.calls[0][0];
    expect(await validate?.("not a url")).toBe("Please enter a valid URL.");
    expect(await validate?.("https://petstore.swagger.io/v2/swagger.json")).toBeTrue();
  });

  it("should keep the existing SDK when overwriting is declined", async () => {
    fs.mkdirpSync(path.join(cwd, "src", "api"));
    fs.writeFileSync(sdkPath("petstore.ts"), "// existing");
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await run("--template", "openapi", "--url", "openapi.json", "--fileName", "petstore.ts");

    expect(fs.readFileSync(sdkPath("petstore.ts"), "utf8")).toBe("// existing");
    expect(output.getOutput()).toContain("already exists. Use --overwrite to overwrite.");
    expect(exit).not.toHaveBeenCalled();
  });

  it("should report a schema file which does not exist", async () => {
    await run("--template", "openapi", "--url", "missing.json", "--fileName", "petstore.ts");

    expect(output.getOutput()).toMatch(/ENOENT.*missing\.json/);
    expect(exit).toHaveBeenCalledWith(1);
    expect(fs.existsSync(sdkPath("petstore.ts"))).toBeFalse();
  });

  it("should stop with an invalid api.json", async () => {
    fs.writeFileSync(path.join(cwd, "api.json"), JSON.stringify({ tsx: "yes" }));

    await run("--template", "openapi", "--url", "openapi.json", "--fileName", "petstore.ts");

    expect(output.getOutput()).toContain("An invalid api.json file was found");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it.each([
    ["a folder without package.json", () => fs.removeSync(path.join(cwd, "package.json"))],
    ["a folder which does not exist", () => fs.removeSync(cwd)],
  ])("should report %s as an empty project", async (_, prepare) => {
    prepare();

    await run("--template", "openapi", "--url", "openapi.json", "--fileName", "petstore.ts");

    expect(output.getOutput()).toContain('{"error":{"1":true}}');
    expect(exit).toHaveBeenNthCalledWith(1, 1);
  });
});
