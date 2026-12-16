import { checkbox, confirm } from "@inquirer/prompts";
import { add } from "commands/add";
import { loadConfigFile } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import ora from "ora";
import type { Mock } from "vitest";

import { captureOutput, mockExit } from "../../shared/cli";
import { createFileServer } from "../../shared/file-server";
import { createSpinnerMock } from "../../shared/ora.mock";
import { createManifest, createRegistryFiles, petstoreText, sha256, swaggerPetstoreText } from "../../shared/registry";

vi.mock("ora", () => ({ default: vi.fn(() => createSpinnerMock()) }));
vi.mock("@inquirer/prompts", () => ({ checkbox: vi.fn(), confirm: vi.fn() }));

describe("cli commands [ Add ]", () => {
  const originalArgv = process.argv;
  const server = createFileServer();
  let baseUrl = "";
  let cwd = "";
  let output: ReturnType<typeof captureOutput>;
  let exit: ReturnType<typeof mockExit>;

  const configFile = () => path.join(cwd, "hyper-fetch.config.ts");
  const sdkFile = (name: string, folder = "src/api") => path.join(cwd, folder, `${name}.sdk.ts`);

  const run = async (...args: string[]) => {
    const argv = [...args, "--cwd", cwd];
    if (!args.includes("--registry")) {
      argv.push("--registry", `${baseUrl}/registry`);
    }
    process.argv = ["node", "hyper-fetch", "add", ...argv];
    await add.parseAsync(argv, { from: "user" });
  };

  /** What every spinner ended with, `succeed` and `fail` alike */
  const spinnerResults = () =>
    vi
      .mocked(ora)
      .mock.results.map(({ value }) => value as Record<"succeed" | "fail", Mock<(text?: string) => unknown>>)
      .flatMap((spinner) => [...spinner.succeed.mock.calls, ...spinner.fail.mock.calls].map(([text]) => text));

  const manifests = () => [
    createManifest(baseUrl),
    createManifest(baseUrl, { name: "store", document: swaggerPetstoreText }),
  ];

  beforeAll(async () => {
    baseUrl = await server.start();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // Commander keeps parsed option values on the command, reset them so flags do not leak between specs
    add.options.forEach((option) => {
      add.setOptionValue(option.attributeName(), option.defaultValue);
    });
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-cli-add-"));
    fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "app" }));
    server.setFiles(createRegistryFiles(manifests(), { store: swaggerPetstoreText }));
    output = captureOutput();
    exit = mockExit();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.argv = originalArgv;
    fs.removeSync(cwd);
  });

  afterAll(() => server.stop());

  it.each(["--help", "-h"])("should print the options for %s and change nothing", async (flag) => {
    await run(flag);

    expect(output.getOutput()).toMatch(/--names\s+│ Registry names or manifest URLs/);
    expect(output.getOutput()).toMatch(/--registry\s+│ `latest`, a registry URL or a local folder/);
    expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
    expect(server.requests).toBeEmpty();
  });

  describe("when the SDKs are added", () => {
    it("should pin each schema in a new config file and generate the SDKs", async () => {
      await run("petstore", "store", "--yes");

      await expect(loadConfigFile(configFile())).resolves.toStrictEqual({
        sdks: [
          {
            name: "petstore",
            source: `${baseUrl}/documents/petstore.json`,
            integrity: sha256(petstoreText),
            output: "src/api",
          },
          {
            name: "store",
            source: `${baseUrl}/documents/store.json`,
            integrity: sha256(swaggerPetstoreText),
            output: "src/api",
          },
        ],
      });
      expect(fs.readFileSync(sdkFile("petstore"), "utf8")).toContain("export const createSdk = ");
      expect(fs.readFileSync(sdkFile("store"), "utf8")).toContain("payload: AddPetRequestBody");
      expect(output.getOutput()).toContain("Created hyper-fetch.config.ts");
      expect(checkbox).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(exit).not.toHaveBeenCalled();
    });

    it("should print the setup of each SDK", async () => {
      await run("petstore", "--yes");

      expect(output.getOutput()).toContain("Set up Petstore API in src/api/petstore.client.ts:");
      expect(output.getOutput()).toContain(
        [
          'import { createClient } from "@hyper-fetch/core";',
          'import { createSdk } from "./petstore.sdk";',
          "",
          'export const petstoreClient = createClient({ url: "https://petstore.example.com" });',
          "",
          "petstoreClient.onAuth((request) =>",
          "  request.setHeaders({",
          "    ...request.headers,",
          // eslint-disable-next-line no-template-curly-in-string
          "    Authorization: `Bearer ${process.env.PETSTORE_TOKEN}`,",
          "  }),",
          ");",
          "",
          "export const petstore = createSdk(petstoreClient);",
        ].join("\n"),
      );
      expect(output.getOutput()).toContain("Docs of each API: https://petstore.example.com/docs");
    });

    it("should write to --output", async () => {
      await run("petstore", "--yes", "--output", "lib/sdks");

      expect(fs.existsSync(sdkFile("petstore", "lib/sdks"))).toBeTrue();
      await expect(loadConfigFile(configFile())).resolves.toHaveProperty("sdks.0.output", "lib/sdks");
    });

    it("should add to the config file and use its output folder", async () => {
      fs.writeFileSync(
        configFile(),
        `export default {\n  sdks: [\n    { name: "local", source: "./openapi.json", output: "app/api" },\n  ],\n};\n`,
      );

      await run("petstore", "--yes");

      const { sdks } = await loadConfigFile(configFile());
      expect(sdks.map((sdk) => [sdk.name, sdk.output])).toStrictEqual([
        ["local", "app/api"],
        ["petstore", "app/api"],
      ]);
      expect(fs.existsSync(sdkFile("petstore", "app/api"))).toBeTrue();
      expect(fs.existsSync(sdkFile("local", "app/api"))).toBeFalse();
      expect(output.getOutput()).toContain("Added the SDKs to hyper-fetch.config.ts");
    });

    it("should generate again an SDK the config already lists", async () => {
      await run("petstore", "--yes");
      fs.removeSync(sdkFile("petstore"));

      await run("petstore", "--yes");

      expect(output.getOutput()).toContain("hyper-fetch.config.ts already lists these SDKs");
      expect(fs.existsSync(sdkFile("petstore"))).toBeTrue();
    });

    it("should leave an SDK whose code did not change", async () => {
      await run("petstore", "--yes");
      const written = fs.statSync(sdkFile("petstore")).mtimeMs;

      await run("petstore", "--yes");

      expect(spinnerResults()).toContain("src/api/petstore.sdk.ts unchanged");
      expect(fs.statSync(sdkFile("petstore")).mtimeMs).toBe(written);
    });

    it("should print the entries and still generate when the config cannot be edited", async () => {
      const code = `const sdks = [{ name: "local", source: "./openapi.json", output: "src/api" }];\nexport default { sdks };\n`;
      fs.writeFileSync(configFile(), code);

      await run("petstore", "--yes");

      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
      expect(output.getOutput()).toContain("Add these entries to its sdks array:");
      expect(output.getOutput()).toContain(`      integrity: "${sha256(petstoreText)}",`);
      expect(fs.existsSync(sdkFile("petstore"))).toBeTrue();
      expect(exit).not.toHaveBeenCalled();
    });

    it("should read a manifest URL and name its host", async () => {
      await run(`${baseUrl}/registry/store.json`, "--yes");

      expect(output.getOutput()).toContain(`Reading a manifest from ${new URL(baseUrl).host}`);
      expect(fs.existsSync(sdkFile("store"))).toBeTrue();
      expect(server.requests).not.toContain("/registry/index.json");
    });

    it("should read a registry from a local folder", async () => {
      const folder = path.join(cwd, "registry");
      Object.entries(createRegistryFiles([createManifest(baseUrl)])).forEach(([file, content]) => {
        if (file.startsWith("/registry/")) {
          fs.outputFileSync(path.join(cwd, file), content);
        }
      });

      await run("petstore", "--yes", "--registry", folder);

      expect(fs.existsSync(sdkFile("petstore"))).toBeTrue();
      expect(server.requests).toStrictEqual(["/documents/petstore.json", "/documents/petstore.json"]);
    });
  });

  describe("when the user is asked", () => {
    it("should offer the entries of the index when no name is given", async () => {
      vi.mocked(checkbox).mockResolvedValueOnce(["store"]);

      await run("--yes");

      expect(checkbox).toHaveBeenCalledExactlyOnceWith({
        message: "Which SDKs would you like to add?",
        choices: [
          { name: "Petstore API (petstore)", value: "petstore", description: "The petstore API." },
          { name: "Store API (store)", value: "store", description: "The store API." },
        ],
      });
      expect(fs.existsSync(sdkFile("store"))).toBeTrue();
      expect(fs.existsSync(sdkFile("petstore"))).toBeFalse();
    });

    it("should write nothing when no SDK is selected", async () => {
      vi.mocked(checkbox).mockResolvedValueOnce([]);

      await run();

      expect(output.getOutput()).toContain("No SDKs selected. Exiting.");
      expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
      expect(exit).not.toHaveBeenCalled();
    });

    it("should confirm the SDKs before downloading them", async () => {
      vi.mocked(confirm).mockResolvedValueOnce(true);

      await run("petstore", "store");

      expect(confirm).toHaveBeenCalledExactlyOnceWith({
        message: `Add these SDKs from ${baseUrl}/registry/ to src/api?\n  - Petstore API 1.0.0 (petstore)\n  - Store API 1.0.0 (store)\n`,
      });
      expect(fs.existsSync(sdkFile("store"))).toBeTrue();
    });

    it("should write and download nothing when the user declines", async () => {
      vi.mocked(confirm).mockResolvedValueOnce(false);

      await run("petstore");

      expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
      expect(server.requests).toStrictEqual(["/registry/index.json", "/registry/petstore.json"]);
      expect(exit).not.toHaveBeenCalled();
    });

    it("should report a prompt which fails", async () => {
      vi.mocked(checkbox).mockRejectedValueOnce(new Error("User force closed the prompt with 0 null"));

      await run();

      expect(output.getOutput()).toContain("User force closed the prompt");
      expect(exit).toHaveBeenCalledWith(1);
    });
  });

  describe("when an SDK cannot be added", () => {
    it("should stop on an unknown name before downloading any manifest", async () => {
      await run("petstore", "stripe", "--yes");

      expect(output.getOutput()).toContain(
        `Unknown SDK: stripe. The registry at ${baseUrl}/registry/ has petstore, store.`,
      );
      expect(server.requests).toStrictEqual(["/registry/index.json"]);
      expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should stop, writing nothing, when a document does not match its integrity hash", async () => {
      server.setFiles(createRegistryFiles(manifests(), { store: `${swaggerPetstoreText}\n` }));

      await run("petstore", "store", "--yes");

      expect(output.getOutput()).toContain(
        `The document at ${baseUrl}/documents/store.json does not match its integrity hash.`,
      );
      expect(output.getOutput()).toContain(`Received ${sha256(`${swaggerPetstoreText}\n`)}`);
      expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should not generate from a document which changed after it was checked", async () => {
      let downloads = 0;
      server.setFiles({
        ...createRegistryFiles([createManifest(baseUrl)]),
        "/documents/petstore.json": (response) => {
          downloads += 1;
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(downloads === 1 ? petstoreText : `${petstoreText}\n`);
        },
      });

      await run("petstore", "--yes");

      expect(spinnerResults()).toContain("petstore.sdk.ts could not be generated");
      expect(output.getOutput()).toContain("does not match its integrity hash");
      expect(fs.existsSync(path.join(cwd, "src"))).toBeFalse();
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should stop, writing nothing, when a document is not OpenAPI", async () => {
      const document = JSON.stringify({ asyncapi: "3.0.0" });
      server.setFiles(createRegistryFiles([createManifest(baseUrl, { document })], { petstore: document }));

      await run("petstore", "--yes");

      expect(output.getOutput()).toContain("is an AsyncAPI document");
      expect(fs.readdirSync(cwd)).toStrictEqual(["package.json"]);
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should stop, writing nothing, when the config uses the name for another source", async () => {
      const code = `export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api" }] };\n`;
      fs.writeFileSync(configFile(), code);

      await run("petstore", "--yes");

      expect(output.getOutput()).toContain('hyper-fetch.config.ts already has an SDK named "petstore"');
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
      expect(fs.existsSync(path.join(cwd, "src"))).toBeFalse();
      expect(server.requests).not.toContain("/documents/petstore.json");
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should name a local registry folder which lacks the name", async () => {
      Object.entries(createRegistryFiles([createManifest(baseUrl)])).forEach(([file, content]) => {
        fs.outputFileSync(path.join(cwd, file), content);
      });

      await run("stripe", "--yes", "--registry", "./registry");

      expect(output.getOutput()).toContain(
        `Unknown SDK: stripe. The registry at ${path.join(cwd, "registry")} has petstore.`,
      );
      expect(exit).toHaveBeenCalledWith(1);
    });

    it("should stop on a local registry folder without an index", async () => {
      await run("petstore", "--yes", "--registry", "./missing");

      expect(output.getOutput()).toContain(`No registry in ${path.join(cwd, "missing")}: it has no index.json.`);
      expect(exit).toHaveBeenCalledWith(1);
    });
  });
});
