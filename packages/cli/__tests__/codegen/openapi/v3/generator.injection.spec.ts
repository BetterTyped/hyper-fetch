/**
 * @vitest-environment node
 */
import { createClient } from "@hyper-fetch/core";
import type { RequestInstance } from "@hyper-fetch/core";
import { OpenapiRequestGenerator } from "codegen/openapi";
import * as fs from "fs-extra";
import * as path from "node:path";

const okResponse = {
  "200": { description: "ok", content: { "application/json": { schema: { type: "string" } } } },
};

/** Paths a schema from someone else can hold. Written into the file as they are, each ends a string literal early */
const quotedPath = '/files/"quoted"/back\\slash';
const newlinePath = "/notes/line\nbreak";
const quotedKebabPath = '/user-"profiles"';
/** A segment with code. Paths lose their braces before they reach the file, so it must stay one plain key */
const codePath = "/a: string; (globalThis as any).generatorInjected = 1; type Injected = b";

const schema = {
  openapi: "3.0.0",
  info: { title: "Untrusted", version: "1.0.0" },
  paths: {
    [quotedPath]: { get: { operationId: "getQuoted", responses: okResponse } },
    [newlinePath]: { get: { operationId: "getNewline", responses: okResponse } },
    [quotedKebabPath]: { get: { operationId: "getQuotedKebab", responses: okResponse } },
    [codePath]: { get: { operationId: "getCode", responses: okResponse } },
  },
};

type GeneratedSdk = Record<string, any>;

describe("Generator [ Untrusted schema ]", () => {
  const outputDirectory = path.join(__dirname, "../__temp__/injection");
  let generatedPath: string;
  let sdk: GeneratedSdk;

  beforeAll(async () => {
    const generator = new OpenapiRequestGenerator(schema);
    generatedPath = await generator.generateFile({
      config: {
        tsx: true,
        aliases: { api: "api", hooks: "hooks", ui: "ui", components: "components", lib: "lib" },
        resolvedPaths: {
          cwd: __dirname,
          api: outputDirectory,
          hooks: outputDirectory,
          ui: outputDirectory,
          components: outputDirectory,
          lib: outputDirectory,
        },
      },
      fileName: "injection.client",
    });
    const generated: { createSdk: (client: unknown) => GeneratedSdk } = await import(generatedPath);
    sdk = generated.createSdk(createClient({ url: "http://untrusted.test" }));
  });

  afterAll(() => {
    fs.removeSync(outputDirectory);
    delete (globalThis as Record<string, unknown>).generatorInjected;
  });

  const getEndpoint = (request: RequestInstance) => request.endpoint;

  it("should write quotes and backslashes of a path as they are", () => {
    expect(getEndpoint(sdk.files['"quoted"']["back\\slash"].$get)).toBe(quotedPath);
  });

  it("should write a line break of a path as it is", () => {
    expect(getEndpoint(sdk.notes["line\nbreak"].$get)).toBe(newlinePath);
  });

  it("should quote a key that holds a quote", () => {
    expect(getEndpoint(sdk['user-"profiles"'].$get)).toBe(quotedKebabPath);
  });

  it("should type each endpoint with the path of the schema", () => {
    const contents = fs.readFileSync(generatedPath, "utf8");

    // Prettier picks the quotes that need fewer escapes
    expect(contents).toContain(`endpoint: '/files/"quoted"/back\\\\slash';`);
    expect(contents).toContain(`endpoint: "/notes/line\\nbreak";`);
  });

  it("should keep a segment with code as one key and run nothing from it", () => {
    expect(getEndpoint(sdk[codePath.slice(1)].$get)).toBe(codePath);
    expect((globalThis as Record<string, unknown>).generatorInjected).toBeUndefined();
  });
});
