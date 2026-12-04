import { checkbox, confirm } from "@inquirer/prompts";
import { add } from "commands/add";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

import { captureOutput, mockExit } from "../../shared/cli";
import { createSpinnerMock } from "../../shared/ora.mock";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));
vi.mock("@inquirer/prompts", () => ({ checkbox: vi.fn(), confirm: vi.fn() }));

describe("cli commands [ Add ]", () => {
  const originalArgv = process.argv;
  let root = "";
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const run = async (...args: string[]) => {
    const argv = [...args, "--cwd", cwd];
    process.argv = ["node", "hyper-fetch", "add", ...argv];
    await add.parseAsync(argv, { from: "user" });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Commander keeps parsed option values on the command, reset them so flags do not leak between specs
    add.options.forEach((option) => {
      add.setOptionValue(option.attributeName(), option.defaultValue);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-add-"));
    cwd = path.join(root, "app");
    fs.mkdirpSync(cwd);
    fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "app" }));
    fs.writeFileSync(path.join(cwd, "tsconfig.json"), JSON.stringify({ compilerOptions: {} }));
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

    expect(output.getOutput()).toMatch(/--sdks\s+│ names, url or local path to the sdks/);
    expect(output.getOutput()).toMatch(/--overwrite\s+│ overwrite existing files./);
    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
  });

  it("should install the given SDKs without asking for --yes", async () => {
    await run("users", "posts", "--yes");

    expect(checkbox).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(output.getOutput()).toContain("Installing SDKs...");
    expect(output.getOutput()).toContain("SDKs installed successfully!");
    // The project is initialized on the way
    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeTrue();
    expect(exit).not.toHaveBeenCalled();
  });

  it("should ask before installing the given SDKs", async () => {
    vi.mocked(confirm).mockResolvedValueOnce(true);

    await run("users", "posts");

    expect(confirm).toHaveBeenCalledExactlyOnceWith({
      message: "Ready to install the following SDKs?\n  - users\n  - posts",
    });
    expect(output.getOutput()).toContain("SDKs installed successfully!");
    expect(exit).not.toHaveBeenCalled();
  });

  it("should exit when the installation is not confirmed", async () => {
    vi.mocked(confirm).mockResolvedValueOnce(false);

    await run("users");

    expect(exit).toHaveBeenNthCalledWith(1, 0);
  });

  it("should ask for the SDKs when none are given", async () => {
    vi.mocked(checkbox).mockResolvedValueOnce(["users"]);

    await run("--yes");

    expect(checkbox).toHaveBeenCalledOnce();
    expect(output.getOutput()).toContain("SDKs installed successfully!");
    expect(exit).not.toHaveBeenCalled();
  });

  it("should exit when no SDK is selected", async () => {
    vi.mocked(checkbox).mockResolvedValueOnce([]);

    await run("--yes");

    expect(output.getOutput()).toContain("No SDKs selected. Exiting.");
    expect(exit).toHaveBeenNthCalledWith(1, 0);
  });

  it("should report a prompt which fails", async () => {
    vi.mocked(checkbox).mockRejectedValueOnce(new Error("User force closed the prompt with 0 null"));

    await run();

    expect(output.getOutput()).toContain("User force closed the prompt");
    expect(exit).toHaveBeenCalledWith(1);
    expect(output.getOutput()).not.toContain("SDKs installed successfully!");
  });

  it("should stop with an invalid api.json", async () => {
    fs.writeFileSync(path.join(cwd, "api.json"), JSON.stringify({ tsx: "yes" }));

    await run("users", "--yes");

    expect(output.getOutput()).toContain("An invalid api.json file was found");
    expect(exit).toHaveBeenCalledWith(1);
  });

  it.each([
    ["a folder without package.json", () => fs.removeSync(path.join(cwd, "package.json"))],
    ["a folder which does not exist", () => fs.removeSync(cwd)],
  ])("should not initialize %s", async (_, prepare) => {
    prepare();

    await run("users", "--yes");

    expect(fs.existsSync(path.join(cwd, "api.json"))).toBeFalse();
    expect(exit).not.toHaveBeenCalledWith(1);
  });
});
