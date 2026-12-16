import { generateSdk } from "codegen/generate-sdk";
import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";

const fixture = (version: string) => path.resolve(__dirname, `openapi/schemas/${version}/petstore-expanded.json`);

describe("Codegen [ Generate SDK ]", () => {
  let cwd: string;
  const sdkFile = () => path.join(cwd, "src/api/petstore.sdk.ts");

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-generate-sdk-"));
    fs.copyFileSync(fixture("v3"), path.join(cwd, "openapi.json"));
  });

  afterEach(() => {
    fs.removeSync(cwd);
  });

  it("should write <name>.sdk.ts to the output directory, creating it", async () => {
    const result = await generateSdk({ name: "petstore", source: "openapi.json", output: "src/api", cwd });

    expect(result).toStrictEqual({
      path: sdkFile(),
      format: "openapi",
      changed: true,
      files: [{ emitter: "sdk", path: sdkFile(), changed: true }],
      skipped: [],
    });
    expect(fs.readFileSync(sdkFile(), "utf8")).toContain("export const createSdk = ");
  });

  it("should not write a file whose code did not change", async () => {
    await generateSdk({ name: "petstore", source: "openapi.json", output: "src/api", cwd });
    const written = fs.statSync(sdkFile()).mtimeMs;

    const result = await generateSdk({ name: "petstore", source: "openapi.json", output: "src/api", cwd });

    expect(result.changed).toBeFalse();
    expect(fs.statSync(sdkFile()).mtimeMs).toBe(written);
  });

  it("should write again when the schema changed", async () => {
    await generateSdk({ name: "petstore", source: "openapi.json", output: "src/api", cwd });
    const schema = fs.readJsonSync(path.join(cwd, "openapi.json"));
    delete schema.paths["/user/logout"];
    fs.writeJsonSync(path.join(cwd, "openapi.json"), schema);

    const result = await generateSdk({ name: "petstore", source: "openapi.json", output: "src/api", cwd });

    expect(result.changed).toBeTrue();
    expect(fs.readFileSync(sdkFile(), "utf8")).not.toContain('endpoint: "/user/logout"');
  });

  it("should report the format of a Swagger 2.0 schema", async () => {
    const result = await generateSdk({ name: "petstore", source: fixture("v2"), output: "src/api", cwd });

    expect(result.format).toBe("swagger");
    expect(fs.readFileSync(sdkFile(), "utf8")).toContain("payload: AddPetRequestBody");
  });

  it("should write nothing when the schema cannot be read", async () => {
    await expect(generateSdk({ name: "petstore", source: "missing.json", output: "src/api", cwd })).rejects.toThrow(
      /ENOENT/,
    );
    expect(fs.existsSync(path.join(cwd, "src"))).toBeFalse();
  });
});
