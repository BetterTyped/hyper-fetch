import type { SdkEntry } from "config/hyper-fetch-config";
import { loadConfigFile } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import { formatEntries, getMissingEntries, readProjectConfig, writeConfigEntries } from "registry/config-update";

const integrity = `sha256-${"A".repeat(43)}=`;
const stripe: SdkEntry = {
  name: "stripe",
  source: "https://raw.githubusercontent.com/stripe/openapi/abc/openapi/spec3.json",
  integrity,
  output: "src/api",
};
const github: SdkEntry = { ...stripe, name: "github", source: "https://example.com/github.json" };
const pets: SdkEntry = { name: "pets", source: "./openapi.yaml", output: "src/api" };

describe("Registry [ Config update ]", () => {
  let cwd: string;
  const configFile = () => path.join(cwd, "hyper-fetch.config.ts");
  const writeConfig = (code: string, name = "hyper-fetch.config.ts") => fs.writeFileSync(path.join(cwd, name), code);

  const add = async (entries: SdkEntry[]) => {
    const config = await readProjectConfig(cwd);
    return writeConfigEntries({ cwd, config, entries: getMissingEntries(config, entries) });
  };

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-config-update-"));
    fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "app" }));
  });

  afterEach(() => {
    fs.removeSync(cwd);
  });

  describe("when there is no config file", () => {
    it("should create hyper-fetch.config.ts without importing a package the project does not have", async () => {
      const update = await add([stripe, github]);

      expect(update).toStrictEqual({ status: "created", file: configFile() });
      expect(fs.readFileSync(configFile(), "utf8")).toBe(
        [
          "// Install @hyper-fetch/cli and wrap this object in its `defineConfig` to type it",
          "export default {",
          "  sdks: [",
          "    {",
          '      name: "stripe",',
          `      source: "${stripe.source}",`,
          `      integrity: "${integrity}",`,
          '      output: "src/api",',
          "    },",
          "    {",
          '      name: "github",',
          `      source: "${github.source}",`,
          `      integrity: "${integrity}",`,
          '      output: "src/api",',
          "    },",
          "  ],",
          "};",
          "",
        ].join("\n"),
      );
      await expect(loadConfigFile(configFile())).resolves.toStrictEqual({ sdks: [stripe, github] });
    });

    it("should use defineConfig when the project has @hyper-fetch/cli", async () => {
      const cli = path.join(cwd, "node_modules/@hyper-fetch/cli");
      fs.outputJsonSync(path.join(cli, "package.json"), { name: "@hyper-fetch/cli", main: "index.js" });
      fs.outputFileSync(path.join(cli, "index.js"), "exports.defineConfig = (config) => config;");

      await add([stripe]);

      const code = fs.readFileSync(configFile(), "utf8");
      expect(code).toStartWith('import { defineConfig } from "@hyper-fetch/cli";\n\nexport default defineConfig({\n');
      expect(code).toEndWith("  ],\n});\n");
      await expect(loadConfigFile(configFile())).resolves.toStrictEqual({ sdks: [stripe] });
    });
  });

  describe("when the config file exists", () => {
    it.each([
      [
        "a trailing comma",
        `export default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: "src/api" },\n  ],\n};\n`,
      ],
      [
        "no trailing comma",
        `export default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: "src/api" }\n  ]\n};\n`,
      ],
      ["one line", `export default { sdks: [{ name: "pets", source: "./openapi.yaml", output: "src/api" }] };\n`],
      [
        "brackets in strings and comments",
        [
          "// sdks: [ is not the array",
          "/* ] */",
          "export default {",
          '  sdks: [ // "]"',
          // eslint-disable-next-line no-template-curly-in-string
          '    { name: "pets", source: "./openapi.yaml", output: `src/${"api"}` }, // ]',
          "    /* [ */",
          "  ],",
          "};",
          "",
        ].join("\n"),
      ],
      [
        "escaped quotes in strings",
        [
          String.raw`const note = "an \"]\" in a string";`,
          "export default {",
          "  sdks: [",
          "    { name: 'pets', source: './openapi.yaml', output: 'src/api', headers: { Note: note } },",
          "  ],",
          "};",
          "",
        ].join("\n"),
      ],
      [
        "an array inside an entry",
        `export default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: ["src", "api"].join("/") },\n  ],\n};\n`,
      ],
      [
        "a line comment at the end of the file",
        `export default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: "src/api" },\n  ],\n}; // sdks`,
      ],
      [
        "defineConfig, types and tabs",
        [
          "type Config = { sdks: { name: string; source: string; output: string }[] };",
          "const defineConfig = (config: Config) => config;",
          "export default defineConfig({",
          "\tsdks: [",
          '\t\t{ name: "pets", source: "./openapi.yaml", output: "src/api" },',
          "\t],",
          "});",
          "",
        ].join("\n"),
      ],
    ])("should add the entries to an array with %s", async (_, code) => {
      writeConfig(code);

      const update = await add([stripe, github]);

      expect(update).toStrictEqual({ status: "updated", file: configFile() });
      const { sdks } = await loadConfigFile(configFile());
      expect(sdks.map((sdk) => ({ ...sdk, headers: undefined }))).toStrictEqual(
        [pets, stripe, github].map((sdk) => ({ ...sdk, headers: undefined })),
      );
    });

    it("should keep the rest of the file as it was", async () => {
      const code = `// Our SDKs\nexport default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: "src/api" },\n  ],\n};\n`;
      writeConfig(code);

      await add([stripe]);

      expect(fs.readFileSync(configFile(), "utf8")).toBe(
        code.replace("},\n  ],", `},\n${formatEntries([stripe])}\n  ],`),
      );
    });

    it("should edit a JavaScript config", async () => {
      writeConfig(
        `export default {\n  sdks: [\n    { name: "pets", source: "./openapi.yaml", output: "src/api" },\n  ],\n};\n`,
        "hyper-fetch.config.mjs",
      );

      const update = await add([stripe]);

      expect(update).toStrictEqual({ status: "updated", file: path.join(cwd, "hyper-fetch.config.mjs") });
      await expect(loadConfigFile(path.join(cwd, "hyper-fetch.config.mjs"))).resolves.toStrictEqual({
        sdks: [pets, stripe],
      });
    });

    it("should leave the file unchanged when it already lists the entries", async () => {
      writeConfig(`export default { sdks: ${JSON.stringify([stripe])} };\n`);
      const code = fs.readFileSync(configFile(), "utf8");

      const update = await add([stripe]);

      expect(update).toStrictEqual({ status: "unchanged", file: configFile() });
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
    });

    it("should add only the entries it does not list yet", async () => {
      writeConfig(`export default {\n  sdks: [\n${formatEntries([stripe])}\n  ],\n};\n`);

      await add([stripe, github]);

      await expect(loadConfigFile(configFile())).resolves.toStrictEqual({ sdks: [stripe, github] });
    });

    it("should keep a database entry and add the SDKs next to it", async () => {
      const database = { name: "app", reader: "postgres", source: "postgres://localhost/app", output: "src/db" };
      writeConfig(`export default {\n  sdks: [\n    ${JSON.stringify(database)},\n  ],\n};\n`);

      const update = await add([stripe]);

      expect(update).toStrictEqual({ status: "updated", file: configFile() });
      await expect(loadConfigFile(configFile())).resolves.toStrictEqual({
        sdks: [{ ...database, schema: "public" }, stripe],
      });
    });

    it("should stop, writing nothing, when the name is taken by a database", async () => {
      writeConfig(
        `export default { sdks: [{ name: "stripe", reader: "postgres", source: "${stripe.source}", output: "src/api" }] };\n`,
      );

      await expect(add([stripe])).rejects.toThrow('already has an SDK named "stripe" with another source or output.');
    });

    it.each([
      ["another source", { source: "https://example.com/other.json" }],
      ["another integrity", { integrity: `sha256-${"B".repeat(43)}=` }],
      ["another output", { output: "src/sdks" }],
    ])("should stop, writing nothing, when the name is taken by %s", async (_, change) => {
      writeConfig(`export default { sdks: ${JSON.stringify([{ ...stripe, ...change }])} };\n`);
      const code = fs.readFileSync(configFile(), "utf8");

      await expect(add([github, stripe])).rejects.toThrow(
        'hyper-fetch.config.ts already has an SDK named "stripe" with another source or output. ' +
          "Remove or rename it, then run add again. Nothing was written.",
      );
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
    });
  });

  describe("when the config file cannot be edited safely", () => {
    it.each([
      ["sdks from a variable", `const sdks = [${JSON.stringify(pets)}];\nexport default { sdks };\n`],
      ["sdks from a function", `const list = () => [${JSON.stringify(pets)}];\nexport default { sdks: list() };\n`],
      [
        "two sdks arrays",
        `const a = { sdks: [${JSON.stringify(pets)}] };\nconst b = { sdks: [] };\nexport default process.env.B ? b : a;\n`,
      ],
    ])("should print the entries instead of editing %s", async (_, code) => {
      writeConfig(code);

      const update = await add([stripe]);

      expect(update).toStrictEqual({
        status: "manual",
        file: configFile(),
        reason: "Its `sdks` is not a single array literal, so it was not edited.",
        snippet: formatEntries([stripe]),
      });
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
    });

    it("should restore the file when the edit does not load as expected", async () => {
      const code = `export default {\n  sdks: [\n    ${JSON.stringify(pets)},\n  ].filter((sdk) => sdk.name === "pets"),\n};\n`;
      writeConfig(code);

      const update = await add([stripe]);

      expect(update).toStrictEqual({
        status: "manual",
        file: configFile(),
        reason: "Adding the entries did not give the expected config, so the file was left as it was.",
        snippet: formatEntries([stripe]),
      });
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
    });

    it("should print the entries for a config which throws something other than an error", async () => {
      writeConfig(`throw "the config is broken";\n`);

      const update = await add([stripe]);

      expect(update).toStrictEqual({
        status: "manual",
        file: configFile(),
        reason: "the config is broken",
        snippet: formatEntries([stripe]),
      });
    });

    it("should print the entries for a config which does not load", async () => {
      const code = `export default { sdks: "none" };\n`;
      writeConfig(code);

      const update = await add([stripe]);

      expect(update.status).toBe("manual");
      expect(update).toHaveProperty("reason", expect.stringContaining(`Invalid config in ${configFile()}`));
      expect(fs.readFileSync(configFile(), "utf8")).toBe(code);
    });
  });
});
