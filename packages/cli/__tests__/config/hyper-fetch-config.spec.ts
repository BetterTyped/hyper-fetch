import { defineConfig, findConfigFile, loadConfigFile } from "config/hyper-fetch-config";
import type { HyperFetchConfig } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

describe("Config [ hyper-fetch.config ]", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-config-"));
  });

  afterEach(() => {
    fs.removeSync(cwd);
  });

  describe("when the config file is looked for", () => {
    it("should find nothing in a folder without one", () => {
      expect(findConfigFile(cwd)).toBeUndefined();
    });

    it("should prefer the TypeScript file", () => {
      fs.writeFileSync(path.join(cwd, "hyper-fetch.config.mjs"), "export default {}");
      fs.writeFileSync(path.join(cwd, "hyper-fetch.config.ts"), "export default {}");

      expect(findConfigFile(cwd)).toBe(path.join(cwd, "hyper-fetch.config.ts"));
    });

    it("should find a JavaScript file", () => {
      fs.writeFileSync(path.join(cwd, "hyper-fetch.config.js"), "export default {}");

      expect(findConfigFile(cwd)).toBe(path.join(cwd, "hyper-fetch.config.js"));
    });
  });

  describe("when the config file is loaded", () => {
    it("should transpile TypeScript and read the default export", async () => {
      const file = path.join(cwd, "hyper-fetch.config.ts");
      fs.writeFileSync(
        file,
        `
        type Entry = { name: string; source: string; output: string; headers?: Record<string, string> };
        const token: string = "secret";
        const sdks: Entry[] = [{ name: "petstore", source: "./openapi.yaml", output: "src/api", headers: { Authorization: token } }];
        export default { sdks };
        `,
      );

      await expect(loadConfigFile(file)).resolves.toStrictEqual({
        sdks: [{ name: "petstore", source: "./openapi.yaml", output: "src/api", headers: { Authorization: "secret" } }],
      });
    });

    it("should read the files an entry emits", async () => {
      const file = path.join(cwd, "hyper-fetch.config.ts");
      fs.writeFileSync(
        file,
        `export default { sdks: [{ name: "a", source: "a.json", output: "src", emit: { mocks: true } }] };`,
      );

      await expect(loadConfigFile(file)).resolves.toStrictEqual({
        sdks: [{ name: "a", source: "a.json", output: "src", emit: { mocks: true } }],
      });
    });

    it("should read the overrides of the collections", async () => {
      const file = path.join(cwd, "hyper-fetch.config.ts");
      const entry = {
        name: "a",
        source: "a.json",
        output: "src",
        emit: { collections: true },
        collections: {
          validate: false,
          resources: {
            post: {
              key: "id",
              version: "updatedAt",
              list: { rows: "items", cursor: "meta.next", cursorParam: "cursor" },
            },
            comment: { list: false },
          },
        },
      };
      fs.writeFileSync(file, `export default { sdks: [${JSON.stringify(entry)}] };`);

      await expect(loadConfigFile(file)).resolves.toStrictEqual({ sdks: [entry] });
    });

    it("should read the file again after it changed", async () => {
      const file = path.join(cwd, "hyper-fetch.config.ts");
      fs.writeFileSync(file, `export default { sdks: [{ name: "a", source: "a.json", output: "src" }] };`);
      await loadConfigFile(file);
      fs.writeFileSync(file, `export default { sdks: [{ name: "b", source: "b.json", output: "src" }] };`);

      await expect(loadConfigFile(file)).resolves.toStrictEqual({
        sdks: [{ name: "b", source: "b.json", output: "src" }],
      });
    });

    it.each(["hyper-fetch.config.mjs", "hyper-fetch.config.js", "hyper-fetch.config.mts"])(
      "should read %s again after it changed",
      async (name) => {
        const file = path.join(cwd, name);
        fs.writeFileSync(file, `export default { sdks: [{ name: "a", source: "a.json", output: "src" }] };`);
        await loadConfigFile(file);
        fs.writeFileSync(file, `export default { sdks: [{ name: "b", source: "b.json", output: "src" }] };`);

        await expect(loadConfigFile(file)).resolves.toStrictEqual({
          sdks: [{ name: "b", source: "b.json", output: "src" }],
        });
      },
    );

    it("should read a CommonJS config", async () => {
      const file = path.join(cwd, "hyper-fetch.config.js");
      fs.writeFileSync(file, `module.exports = { sdks: [{ name: "a", source: "a.json", output: "src" }] };`);

      await expect(loadConfigFile(file)).resolves.toStrictEqual({
        sdks: [{ name: "a", source: "a.json", output: "src" }],
      });
    });

    it("should read the integrity of an SDK", async () => {
      const integrity = `sha256-${"A".repeat(43)}=`;
      const file = path.join(cwd, "hyper-fetch.config.ts");
      fs.writeFileSync(
        file,
        `export default { sdks: [{ name: "a", source: "a.json", output: "src", integrity: "${integrity}" }] };`,
      );

      await expect(loadConfigFile(file)).resolves.toStrictEqual({
        sdks: [{ name: "a", source: "a.json", output: "src", integrity }],
      });
    });

    it.each([
      ["no SDKs", "{ sdks: [] }", "sdks"],
      [
        "a name that cannot name a file",
        '{ sdks: [{ name: "pet/store", source: "a.json", output: "src" }] }',
        "it names the file",
      ],
      ["an SDK without a source", '{ sdks: [{ name: "pets", output: "src" }] }', "source"],
      [
        "an integrity which is not sha256",
        '{ sdks: [{ name: "pets", source: "a.json", output: "src", integrity: "md5-abc" }] }',
        "Use `sha256-` followed by the base64 hash",
      ],
      [
        "an emitter that is not on or off",
        '{ sdks: [{ name: "pets", source: "a.json", output: "src", emit: { mocks: "yes" } }] }',
        "emit.mocks",
      ],
      [
        "a list that is neither false nor options",
        '{ sdks: [{ name: "pets", source: "a.json", output: "src", collections: { resources: { pet: { list: true } } } }] }',
        "collections.resources.pet.list",
      ],
      [
        "a validate that is not on or off",
        '{ sdks: [{ name: "pets", source: "a.json", output: "src", collections: { validate: "all" } }] }',
        "collections.validate",
      ],
      ["no default export", "undefined", "Invalid config"],
    ])("should name the file and the problem for %s", async (_, value, problem) => {
      const file = path.join(cwd, "hyper-fetch.config.ts");
      fs.writeFileSync(file, `export default ${value};`);

      const failure = await loadConfigFile(file).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toStartWith(`Invalid config in ${file}:`);
      expect((failure as Error).message).toContain(problem);
    });
  });

  describe("when defineConfig is used", () => {
    it("should return the config as it is, typed", () => {
      const config = { sdks: [{ name: "petstore", source: "openapi.json", output: "src/api" }] };

      expect(defineConfig(config)).toBe(config);
      expectTypeOf(defineConfig).parameter(0).toEqualTypeOf<HyperFetchConfig>();
      // @ts-expect-error - every SDK needs a source
      defineConfig({ sdks: [{ name: "petstore", output: "src/api" }] });
    });
  });
});
