import { confirm, input, select } from "@inquirer/prompts";
import { generate } from "commands/generate";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import ora from "ora";
import { stringify as stringifyYaml } from "yaml";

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

    expect(output.getOutput()).toMatch(/--template\s+│ Kept for compatibility, the format is read from the schema/);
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

  it("should ask for the schema and file name", async () => {
    vi.mocked(input).mockResolvedValueOnce("openapi.json").mockResolvedValueOnce("api.sdk.ts");

    await run();

    expect(fs.existsSync(sdkPath("api.sdk.ts"))).toBeTrue();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    // The format is read from the schema, so there is no template to pick
    expect(select).not.toHaveBeenCalled();
    expect(vi.mocked(input).mock.calls[1][0].default).toBe("api.sdk.ts");

    const { validate } = vi.mocked(input).mock.calls[0][0];
    expect(await validate?.("not a url")).toBe("Please enter a valid URL.");
    expect(await validate?.("https://petstore.swagger.io/v2/swagger.json")).toBeTrue();
  });

  it.each([
    ["a Swagger 2.0", "v2/petstore-expanded.json", "swagger.json"],
    ["a YAML", "v3/petstore-expanded.json", "openapi.yaml"],
  ])("should write the SDK from %s schema without a template", async (_, fixture, fileName) => {
    const schema = fs.readJsonSync(path.resolve(__dirname, "../../codegen/openapi/schemas", fixture));
    fs.writeFileSync(
      path.join(cwd, fileName),
      fileName.endsWith(".yaml") ? stringifyYaml(schema) : JSON.stringify(schema),
    );

    await run("--url", fileName, "--fileName", "petstore.ts");

    const sdk = fs.readFileSync(sdkPath("petstore.ts"), "utf8");
    expect(sdk).toContain("export type SdkSchema = {");
    // The body of addPet is the payload, also when Swagger 2.0 declares it as a parameter
    expect(sdk).toMatch(/\$post: RequestModel<\{[^}]*payload: AddPetRequestBody/);
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  describe("when the project has hyper-fetch.config.ts", () => {
    // The spinners print the result of each SDK
    const succeeded = () => {
      return vi.mocked(ora).mock.results.flatMap(({ value }) => {
        return (value as ReturnType<typeof createSpinnerMock>).succeed.mock.calls.map((args: unknown[]) => args[0]);
      });
    };
    const writeConfig = (contents: string) => fs.writeFileSync(path.join(cwd, "hyper-fetch.config.ts"), contents);

    it("should generate every SDK of the config without prompts or api.json", async () => {
      fs.copyFileSync(
        path.resolve(__dirname, "../../codegen/openapi/schemas/v2/petstore-expanded.json"),
        path.join(cwd, "swagger.json"),
      );
      writeConfig(`
        const config: { sdks: { name: string; source: string; output: string }[] } = {
          sdks: [
            { name: "petstore", source: "./openapi.json", output: "src/api" },
            { name: "legacy", source: "./swagger.json", output: "src/legacy" },
          ],
        };
        export default config;
      `);

      await run();

      expect(fs.readFileSync(path.join(cwd, "src/api/petstore.sdk.ts"), "utf8")).toContain("export const createSdk = ");
      expect(fs.readFileSync(path.join(cwd, "src/legacy/legacy.sdk.ts"), "utf8")).toContain(
        "export const createSdk = ",
      );
      expect(input).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
      expect(succeeded()).toStrictEqual(["src/api/petstore.sdk.ts written", "src/legacy/legacy.sdk.ts written"]);
      expect(exit).toHaveBeenCalledExactlyOnceWith(0);
    });

    it("should leave an SDK that did not change", async () => {
      writeConfig(`export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api" }] };`);
      await run();
      const firstWrite = fs.statSync(path.join(cwd, "src/api/petstore.sdk.ts")).mtimeMs;
      vi.clearAllMocks();

      await run();

      expect(fs.statSync(path.join(cwd, "src/api/petstore.sdk.ts")).mtimeMs).toBe(firstWrite);
      expect(succeeded()).toStrictEqual(["src/api/petstore.sdk.ts unchanged"]);
    });

    it("should generate the mocks of an SDK whose entry asks for them", async () => {
      writeConfig(`export default {
        sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api", emit: { mocks: true } }],
      };`);

      await run();

      expect(fs.readFileSync(path.join(cwd, "src/api/petstore.mocks.ts"), "utf8")).toContain(
        "export const mocks = createMocks();",
      );
      expect(succeeded()).toStrictEqual(["src/api/petstore.sdk.ts written, src/api/petstore.mocks.ts written"]);
    });

    it("should generate the collections of an SDK and print what was skipped", async () => {
      fs.copyFileSync(
        path.resolve(__dirname, "../../codegen/openapi/schemas/v3/resources.json"),
        path.join(cwd, "resources.json"),
      );
      writeConfig(`export default {
        sdks: [{
          name: "api",
          source: "./resources.json",
          output: "src/api",
          emit: { collections: true },
          collections: { resources: { files: { key: "name" } } },
        }],
      };`);

      await run();

      expect(fs.readFileSync(path.join(cwd, "src/api/api.db.ts"), "utf8")).toContain(
        'files: collection(filesSchema, { key: "name" })',
      );
      expect(fs.readFileSync(path.join(cwd, "src/api/api.schemas.ts"), "utf8")).toContain("export const filesSchema");
      expect(succeeded()).toStrictEqual([
        "src/api/api.sdk.ts written, src/api/api.db.ts written, src/api/api.schemas.ts written",
      ]);
      expect(output.getOutput()).toContain("GET /avatars/{userId}: the response is not an object");
      expect(output.getOutput()).not.toContain("files: no key");
    });

    it("should report an invalid config with the file and the problem", async () => {
      writeConfig(`export default { sdks: [{ name: "pet store", source: "./openapi.json", output: "src/api" }] };`);

      await run();

      expect(output.getOutput()).toContain("Invalid config in");
      expect(output.getOutput()).toContain("it names the file");
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should stop at the SDK that fails and name it", async () => {
      writeConfig(`
        export default {
          sdks: [
            { name: "petstore", source: "./openapi.json", output: "src/api" },
            { name: "missing", source: "./missing.json", output: "src/api" },
            { name: "after", source: "./openapi.json", output: "src/api" },
          ],
        };
      `);

      await run();

      const failed = vi.mocked(ora).mock.results.flatMap(({ value }) => {
        return (value as ReturnType<typeof createSpinnerMock>).fail.mock.calls.map((args: unknown[]) => args[0]);
      });
      expect(succeeded()).toStrictEqual(["src/api/petstore.sdk.ts written"]);
      expect(failed).toContain("missing.sdk.ts could not be generated from ./missing.json");
      expect(output.getOutput()).toMatch(/ENOENT.*missing\.json/);
      expect(fs.existsSync(path.join(cwd, "src/api/missing.sdk.ts"))).toBeFalse();
      expect(fs.existsSync(path.join(cwd, "src/api/after.sdk.ts"))).toBeFalse();
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should use the options instead of the config when they are given", async () => {
      writeConfig(`export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/other" }] };`);

      await run("--url", "openapi.json", "--fileName", "petstore.ts");

      expect(fs.existsSync(sdkPath("petstore.ts"))).toBeTrue();
      expect(fs.existsSync(path.join(cwd, "src/other"))).toBeFalse();
    });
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
