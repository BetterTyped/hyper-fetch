import { input, select } from "@inquirer/prompts";
import { init } from "commands/init";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

import { captureOutput, mockExit } from "../../shared/cli";
import { createSpinnerMock } from "../../shared/ora.mock";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));
vi.mock("@inquirer/prompts", () => ({ input: vi.fn(), select: vi.fn() }));

type InputConfig = Parameters<typeof input>[0];

describe("cli commands [ Init ]", () => {
  const originalArgv = process.argv;
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const run = async (...args: string[]) => {
    const argv = [...args, "--cwd", cwd];
    process.argv = ["node", "hyper-fetch", "init", ...argv];
    await init.parseAsync(argv, { from: "user" });
  };

  const readConfig = () => JSON.parse(fs.readFileSync(path.join(cwd, "api.json"), "utf8"));

  const getInputConfig = (call: number): InputConfig => vi.mocked(input).mock.calls[call][0];

  beforeEach(() => {
    vi.clearAllMocks();
    // Commander keeps parsed option values on the command, reset them so flags do not leak between specs
    init.options.forEach((option) => {
      init.setOptionValue(option.attributeName(), option.defaultValue);
    });
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-init-"));
    fs.writeFileSync(path.join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: {} }));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(cwd);
  });

  it.each(["--help", "-h"])("should print the options for %s and change nothing", async (flag) => {
    await run(flag);

    expect(output.getOutput()).toMatch(/--yes\s+│ skip confirmation prompt./);
    expect(output.getOutput()).toMatch(/--cwd\s+│ the working directory/);
    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
    expect(select).not.toHaveBeenCalled();
  });

  it("should create the api directory and configuration with the defaults for --yes", async () => {
    fs.writeFileSync(
      path.join(cwd, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["./src/*"] } } }),
    );

    await run("--yes");

    expect(select).not.toHaveBeenCalled();
    expect(input).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(cwd, "src", "api"))).toBeTrue();
    expect(readConfig()).toStrictEqual({
      tsx: true,
      aliases: { api: "@/api", hooks: "@/hooks", ui: "@/components/ui", components: "@/components", lib: "@/lib" },
    });
    expect(output.getOutput()).toContain(`You can now find your configuration at ${path.join(cwd, "api.json")}`);
    expect(exit).not.toHaveBeenCalled();
  });

  it("should ask for the main and api directories", async () => {
    vi.mocked(select).mockResolvedValueOnce("app");
    vi.mocked(input).mockResolvedValueOnce("http");

    await run();

    expect(fs.existsSync(path.join(cwd, "app", "http"))).toBeTrue();
    expect(readConfig().aliases.api).toBe("app/http");
    expect(readConfig().aliases.hooks).toBe("app/hooks");

    const { validate } = getInputConfig(0);
    expect(validate?.("")).toBe("Directory name cannot be empty.");
    expect(validate?.("http")).toBeTrue();
  });

  it("should ask for the path of another main directory", async () => {
    vi.mocked(select).mockResolvedValueOnce("other");
    vi.mocked(input).mockResolvedValueOnce("packages/web").mockResolvedValueOnce("api");

    await run();

    expect(fs.existsSync(path.join(cwd, "packages", "web", "api"))).toBeTrue();
    expect(readConfig().aliases.api).toBe("packages/web/api");

    const { validate } = getInputConfig(0);
    expect(validate?.("")).toBe("Path cannot be empty.");
    expect(validate?.("packages/web")).toBeTrue();
  });

  it("should keep the existing configuration and fill in the missing aliases", async () => {
    fs.mkdirpSync(path.join(cwd, "src", "api"));
    fs.writeFileSync(path.join(cwd, "api.json"), JSON.stringify({ tsx: false, aliases: { api: "~/api" } }));

    await run("--yes");

    expect(readConfig()).toStrictEqual({
      tsx: false,
      aliases: {
        api: "~/api",
        hooks: "src/hooks",
        ui: "src/components/ui",
        components: "src/components",
        lib: "src/lib",
      },
    });
  });

  it("should report an invalid existing configuration and write the default one", async () => {
    fs.writeFileSync(path.join(cwd, "api.json"), JSON.stringify({ tsx: "yes" }));

    await run("--yes");

    expect(output.getOutput()).toContain(`Invalid configuration found in ${path.join(cwd, "api.json")}.`);
    expect(output.getOutput()).toMatch(/- tsx: /);
    expect(exit).toHaveBeenCalledWith(1);
    expect(readConfig().tsx).toBeTrue();
  });

  it("should report a directory which cannot be created", async () => {
    // A file in place of the main directory
    fs.writeFileSync(path.join(cwd, "src"), "");

    await run("--yes");

    expect(output.getOutput()).toContain("Something went wrong");
    expect(output.getOutput()).toMatch(/EEXIST|ENOTDIR/);
    expect(exit).toHaveBeenCalledWith(1);
    expect(exit).not.toHaveBeenCalledWith(0);
    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
  });
});
