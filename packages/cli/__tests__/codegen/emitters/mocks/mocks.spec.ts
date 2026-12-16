/**
 * @vitest-environment node
 */
import { createClient } from "@hyper-fetch/core";
import type { RequestInstance } from "@hyper-fetch/core";
import { generateSdk } from "codegen/generate-sdk";
import { execa } from "execa";
import * as fs from "fs-extra";
import * as path from "node:path";

const schemas = path.resolve(__dirname, "../../openapi/schemas");
const temp = path.resolve(__dirname, "../../__temp__/mocks");

/** Every fixture the SDK generator reads */
const fixtures = {
  "petstore-v3": path.join(schemas, "v3/petstore-expanded.json"),
  "petstore-v2": path.join(schemas, "v2/petstore-expanded.json"),
  "no-operation-id": path.join(schemas, "v3/no-operation-id.json"),
  library: path.join(schemas, "v3/library.json"),
};

const generate = (name: string, source: string, output: string) => {
  return generateSdk({ name, source, output, cwd: temp, emit: { mocks: true } });
};

type GeneratedMocks = {
  mockData: Record<string, unknown>;
  mockErrors: Record<string, Record<number, unknown>>;
  mocks: Record<string, (request: RequestInstance) => RequestInstance>;
  createMocks: (
    errors?: Record<string, number>,
    options?: { requestTime?: number; responseTime?: number },
  ) => Record<string, (request: RequestInstance) => RequestInstance>;
};
type GeneratedSdk = { createSdk: (client: unknown, options?: { defaults?: unknown }) => Record<string, any> };

describe("Codegen [ Mocks emitter ]", () => {
  afterAll(() => {
    fs.removeSync(temp);
  });

  describe("When generating mocks", () => {
    it("should write <name>.mocks.ts next to the SDK", async () => {
      const result = await generate("library", fixtures.library, "files");

      expect(result.files).toStrictEqual([
        { emitter: "sdk", path: path.join(temp, "files/library.sdk.ts"), changed: true },
        { emitter: "mocks", path: path.join(temp, "files/library.mocks.ts"), changed: true },
      ]);
      expect(fs.readFileSync(path.join(temp, "files/library.mocks.ts"), "utf8")).toContain(
        'import type { SdkSchema } from "./library.sdk";',
      );
    });

    it("should write only the SDK when mocks are not asked for", async () => {
      const result = await generateSdk({ name: "library", source: fixtures.library, output: "sdk-only", cwd: temp });

      expect(result.files.map(({ emitter }) => emitter)).toStrictEqual(["sdk"]);
      expect(fs.existsSync(path.join(temp, "sdk-only/library.mocks.ts"))).toBeFalse();
    });

    it("should give identical files on two runs", async () => {
      await Promise.all(
        Object.entries(fixtures).map(async ([name, source]) => {
          await generate(name, source, "first");
          await generate(name, source, "second");

          const first = fs.readFileSync(path.join(temp, "first", `${name}.mocks.ts`), "utf8");
          const second = fs.readFileSync(path.join(temp, "second", `${name}.mocks.ts`), "utf8");
          expect(second).toBe(first);
        }),
      );
    });

    it("should not write mocks whose code did not change", async () => {
      await generate("library", fixtures.library, "unchanged");
      const written = fs.statSync(path.join(temp, "unchanged/library.mocks.ts")).mtimeMs;

      const result = await generate("library", fixtures.library, "unchanged");

      expect(result.files.map(({ changed }) => changed)).toStrictEqual([false, false]);
      expect(fs.statSync(path.join(temp, "unchanged/library.mocks.ts")).mtimeMs).toBe(written);
    });
  });

  describe("When the schema holds text that looks like code", () => {
    it("should write it as data", async () => {
      const example = {
        ["__proto__"]: { admin: true },
        "it's": '"; globalThis.injected = true; "',
        // oxlint-disable-next-line no-template-curly-in-string -- the placeholder is the text under test
        "*/ code": "`${globalThis.injected}` \u2028 </script>",
      };
      fs.outputJsonSync(path.join(temp, "injection/openapi.json"), {
        openapi: "3.0.0",
        info: { title: "Injection", version: "1.0.0" },
        paths: {
          "/items/{itemId}": {
            get: {
              operationId: "getItem",
              responses: {
                "200": { description: "ok", content: { "application/json": { schema: { type: "object" }, example } } },
              },
            },
          },
        },
      });
      await generate("injection", "injection/openapi.json", "injection");

      const { mockData }: GeneratedMocks = await import(path.join(temp, "injection/injection.mocks.ts"));
      const data = mockData["items.$itemId.$get"];

      expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
      expect(JSON.stringify(data)).toBe(JSON.stringify(example));
      expect(Object.keys(data as object)).toStrictEqual(["__proto__", "it's", "*/ code"]);
      expect("injected" in globalThis).toBeFalse();
    });
  });

  describe("When choosing the success response", () => {
    it("should pick the lowest 2xx with a body, read from a schema or an example", async () => {
      const ok = (body: unknown) => ({ description: "ok", content: { "application/json": body } });
      fs.outputJsonSync(path.join(temp, "responses/openapi.json"), {
        openapi: "3.0.0",
        info: { title: "Responses", version: "1.0.0" },
        paths: {
          "/sorted": {
            get: {
              operationId: "getSorted",
              responses: {
                "202": ok({ schema: { type: "string" }, example: "accepted" }),
                "200": ok({ schema: { type: "string" }, example: "ok" }),
              },
            },
          },
          "/example-only": {
            get: {
              operationId: "getExampleOnly",
              responses: { "200": { description: "empty" }, "201": ok({ example: "created" }) },
            },
          },
          "/undocumented": { get: { operationId: "getUndocumented" } },
        },
      });
      await generate("responses", "responses/openapi.json", "responses");

      const { mockData }: GeneratedMocks = await import(path.join(temp, "responses/responses.mocks.ts"));

      expect(mockData["sorted.$get"]).toBe("ok");
      expect(mockData["exampleOnly.$get"]).toBe("created");
      expect(mockData["undocumented.$get"]).toBeNull();
    });
  });

  describe("When type-checking the mocks against their SDK", () => {
    it("should compile the mocks of every fixture", async () => {
      const directory = path.join(temp, "typecheck");
      await Promise.all(
        Object.entries(fixtures).map(async ([name, source]) => {
          await generate(name, source, `typecheck/${name}`);
          fs.writeFileSync(
            path.join(directory, name, "usage.ts"),
            [
              `import { createClient } from "@hyper-fetch/core";`,
              `import { createSdk } from "./${name}.sdk";`,
              `import { createMocks, mocks } from "./${name}.mocks";`,
              `const client = createClient({ url: "http://localhost" });`,
              `export const sdk = createSdk(client, { defaults: mocks });`,
              `export const delayed = createSdk(client).$configure(createMocks({}, { requestTime: 1, responseTime: 1 }));`,
            ].join("\n"),
          );
        }),
      );
      // The library fixture's types are asserted against the SDK's own types
      fs.writeFileSync(
        path.join(directory, "library/assertions.ts"),
        `import type { GetBookResponseType, GetBookErrorType } from "./library.sdk";
import { createMocks, mockData, mockErrors } from "./library.mocks";

export const book: GetBookResponseType = mockData["books.$bookId.$get"];
export const notFound: GetBookErrorType = mockErrors["books.$bookId.$get"][404];
export const failing = createMocks({ "books.$bookId.$get": 500, "books.$post": 422 });
// @ts-expect-error 403 is not a documented error status of the operation
createMocks({ "books.$bookId.$get": 403 });
// @ts-expect-error an operation without documented errors cannot fail
createMocks({ "health.$get": 500 });
// @ts-expect-error the data follows the response type
export const wrong: typeof mockData = { ...mockData, "books.$bookId.$get": { id: 1 } };
`,
      );
      fs.writeJsonSync(path.join(directory, "tsconfig.json"), {
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          lib: ["ES2022", "DOM"],
          types: [],
        },
        include: ["**/*.ts"],
      });

      const { exitCode, stdout } = await execa("tsgo", ["-p", directory], {
        preferLocal: true,
        localDir: __dirname,
        reject: false,
      });

      expect(stdout).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  describe("When sending requests with the mocks", () => {
    let generated: GeneratedMocks;
    let sdkModule: GeneratedSdk;
    const client = createClient({ url: "http://library.test" });

    beforeAll(async () => {
      await generate("library", fixtures.library, "runtime");
      sdkModule = await import(path.join(temp, "runtime/library.sdk.ts"));
      generated = await import(path.join(temp, "runtime/library.mocks.ts"));
    });

    it("should answer with the success mock", async () => {
      const sdk = sdkModule.createSdk(client, { defaults: generated.mocks });

      const response = await sdk.books.$bookId.$get.setParams({ bookId: "1" }).send();

      expect(response.data).toBe(generated.mockData["books.$bookId.$get"]);
      expect(response.status).toBe(200);
      expect(response.success).toBeTrue();
    });

    it("should answer with the documented success status", async () => {
      const sdk = sdkModule.createSdk(client, { defaults: generated.mocks });

      const created = await sdk.books.$post.setPayload({}).send();
      const deleted = await sdk.books.$bookId.$delete.setParams({ bookId: "1" }).send();

      expect(created.status).toBe(201);
      expect(created.data).toStrictEqual(expect.objectContaining({ title: "Dune" }));
      expect(deleted.status).toBe(204);
      expect(deleted.data).toBeNull();
    });

    it("should answer with the error mock of the chosen status", async () => {
      const sdk = sdkModule.createSdk(client, { defaults: generated.createMocks({ "books.$bookId.$get": 500 }) });

      const failed = await sdk.books.$bookId.$get.setParams({ bookId: "1" }).send();
      const listed = await sdk.books.$get.send();

      expect(failed.success).toBeFalse();
      expect(failed.status).toBe(500);
      expect(failed.error).toBe(generated.mockErrors["books.$bookId.$get"][500]);
      expect(listed.data).toBe(generated.mockData["books.$get"]);
    });

    it("should delay the mocks by requestTime and responseTime", async () => {
      const sdk = sdkModule.createSdk(client, {
        defaults: generated.createMocks({}, { requestTime: 100, responseTime: 100 }),
      });

      const response = await sdk.books.$get.send();

      expect(response.responseTimestamp - response.requestTimestamp).toBeGreaterThanOrEqual(195);
    });
  });
});
