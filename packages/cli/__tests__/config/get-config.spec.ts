import { getConfig } from "config/get-config";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

import { captureOutput, mockExit } from "../shared/cli";
import { createSpinnerMock } from "../shared/ora.mock";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));

describe("cli config [ Get config ]", () => {
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const writeJson = (file: string, value: unknown) => {
    fs.writeFileSync(path.join(cwd, file), JSON.stringify(value));
  };

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-config-"));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.removeSync(cwd);
  });

  it("should tell when the tsconfig cannot be loaded", async () => {
    await expect(getConfig(cwd)).rejects.toThrow(/^Failed to load tsconfig\.json\. .+/);
    // The project is still initialized before the paths are resolved
    expect(fs.existsSync(path.join(cwd, "src", "api"))).toBeTrue();
    expect(output.getOutput()).toContain("No api.json found");
  });

  it("should name the jsconfig when the project does not use TypeScript", async () => {
    writeJson("api.json", {
      tsx: false,
      aliases: { api: "src/api", hooks: "src/hooks", ui: "src/ui", components: "src/components", lib: "src/lib" },
    });

    await expect(getConfig(cwd)).rejects.toThrow(/^Failed to load jsconfig\.json\. .+/);
  });

  it("should report an invalid configuration", async () => {
    writeJson("tsconfig.json", { compilerOptions: {} });
    writeJson("api.json", { tsx: "yes" });

    await expect(getConfig(cwd)).rejects.toThrow("Invalid configuration found in");
    expect(output.getOutput()).toContain("Validation failed:");
    expect(output.getOutput()).toMatch(/- tsx: /);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("should keep the api directory which already exists", async () => {
    writeJson("tsconfig.json", { compilerOptions: {} });
    fs.mkdirpSync(path.join(cwd, "src", "api"));
    fs.writeFileSync(path.join(cwd, "src", "api", "client.ts"), "export {};");

    const config = await getConfig(cwd);

    expect(config?.resolvedPaths.api).toBe(path.join(cwd, "src", "api"));
    expect(fs.readFileSync(path.join(cwd, "src", "api", "client.ts"), "utf8")).toBe("export {};");
  });

  it("should use the base url when no path alias contains the directory", async () => {
    writeJson("tsconfig.json", {
      compilerOptions: {
        baseUrl: ".",
        paths: {
          // Not a wildcard alias
          "@api": ["./src/api"],
          // Wildcard alias with a target which is not a wildcard
          "#/*": ["./types"],
          // Wildcard alias of another directory
          "~/*": ["./lib/*"],
        },
      },
    });

    const config = await getConfig(cwd);

    expect(config?.aliases).toStrictEqual({
      api: "src/api",
      hooks: "src/hooks",
      ui: "src/components/ui",
      components: "src/components",
      lib: "src/lib",
    });
    expect(config?.resolvedPaths.api).toBe(path.join(cwd, "src", "api"));
  });

  it("should not use an alias which only matches the files inside the directory", async () => {
    writeJson("tsconfig.json", { compilerOptions: { baseUrl: ".", paths: { "@api/*": ["./src/api/*"] } } });

    const config = await getConfig(cwd);

    expect(config?.aliases.api).toBe("src/api");
    expect(config?.resolvedPaths.api).toBe(path.join(cwd, "src", "api"));
  });
});
