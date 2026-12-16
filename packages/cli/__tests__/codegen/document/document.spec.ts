import {
  loadDocument,
  loadSchema,
  parseSchemaText,
  readDocument,
  SCHEMA_DOWNLOAD_TIMEOUT,
} from "codegen/document/document";
import * as fs from "fs-extra";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { stringify as stringifyYaml } from "yaml";

const openapi = { openapi: "3.1.0", info: { title: "Pets", version: "1.0.0" }, paths: {} };
const swagger = { swagger: "2.0", info: { title: "Pets", version: "1.0.0" }, basePath: "/api", paths: {} };

describe("Codegen [ Document ]", () => {
  describe("when schema text is parsed", () => {
    it("should parse JSON", () => {
      expect(parseSchemaText(JSON.stringify(openapi), "openapi.json")).toStrictEqual(openapi);
    });

    it.each(["openapi.yaml", "openapi.YML", "https://example.com/specs/openapi.yaml?v=2"])(
      "should parse %s as YAML",
      (source) => {
        expect(parseSchemaText(stringifyYaml(openapi), source)).toStrictEqual(openapi);
      },
    );

    it("should parse YAML from a source without an extension", () => {
      expect(parseSchemaText(stringifyYaml(openapi), "https://example.com/openapi")).toStrictEqual(openapi);
    });

    it("should report invalid JSON", () => {
      expect(() => parseSchemaText('{ "openapi": ', "openapi.json")).toThrow(SyntaxError);
    });
  });

  describe("when a document is read", () => {
    it("should return OpenAPI 3 as it is", () => {
      expect(readDocument(openapi, "openapi.json")).toStrictEqual({ format: "openapi", document: openapi });
    });

    it("should convert Swagger 2.0 to OpenAPI 3", () => {
      expect(readDocument(swagger, "swagger.json")).toStrictEqual({
        format: "swagger",
        document: { openapi: "3.0.3", info: swagger.info, servers: [{ url: "/api" }], paths: {}, components: {} },
      });
    });

    it("should tell that AsyncAPI is not read yet", () => {
      expect(() => readDocument({ asyncapi: "3.0.0" }, "events.yaml")).toThrow(
        "events.yaml is an AsyncAPI document, which the generator does not read yet.",
      );
    });

    it.each([
      ["another format", { swagger: "1.2" }],
      ["a value that is not an object", "openapi"],
      ["OpenAPI 2", { openapi: "2.0" }],
    ])("should reject %s", (_, value) => {
      expect(() => readDocument(value, "schema.json")).toThrow(
        'schema.json is not an OpenAPI 3 or Swagger 2.0 document: it has no "openapi" or "swagger" field.',
      );
    });
  });

  describe("when a schema is loaded", () => {
    let cwd: string;
    let server: http.Server;
    let requests: http.IncomingMessage[];
    let answer: { status: number; type: string; body: string };
    let url: string;

    beforeEach(async () => {
      cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-document-"));
      requests = [];
      answer = { status: 200, type: "application/yaml", body: stringifyYaml(swagger) };
      server = http.createServer((req, res) => {
        requests.push(req);
        res.writeHead(answer.status, { "Content-Type": answer.type });
        res.end(answer.body);
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openapi`;
    });

    afterEach(async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      fs.removeSync(cwd);
    });

    it("should read a YAML file relative to the working directory", async () => {
      fs.mkdirpSync(path.join(cwd, "specs"));
      fs.writeFileSync(path.join(cwd, "specs/openapi.yml"), stringifyYaml(openapi));

      await expect(loadSchema({ source: "specs/openapi.yml", cwd })).resolves.toStrictEqual(openapi);
    });

    it("should download YAML and send the headers", async () => {
      await expect(loadSchema({ source: url, cwd, headers: { Authorization: "Bearer token" } })).resolves.toStrictEqual(
        swagger,
      );
      expect(requests[0]?.headers.authorization).toBe("Bearer token");
    });

    it("should download JSON served as text", async () => {
      answer = { status: 200, type: "text/plain", body: JSON.stringify(openapi) };

      await expect(loadSchema({ source: url, cwd })).resolves.toStrictEqual(openapi);
    });

    describe("when the server is slow", () => {
      let respond: () => void;
      let received: Promise<void>;

      beforeEach(() => {
        // Only the timers, the server and the socket stay real
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        received = new Promise((resolve) => {
          server.removeAllListeners("request");
          server.on("request", (_req: http.IncomingMessage, res: http.ServerResponse) => {
            respond = () => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(openapi));
            resolve();
          });
        });
      });

      afterEach(() => {
        vi.useRealTimers();
        server.closeAllConnections();
      });

      const waitForRequest = async () => {
        const state = { arrived: false };
        received.then(() => {
          state.arrived = true;
        });
        // The dispatcher sends the request from a timer, so fake time moves in 1ms steps until the server has it
        while (!state.arrived) {
          // eslint-disable-next-line no-await-in-loop
          await vi.advanceTimersByTimeAsync(1);
        }
      };

      it("should keep downloading a large schema past the default request timeout", async () => {
        const loading = loadSchema({ source: url, cwd });
        await waitForRequest();

        await vi.advanceTimersByTimeAsync(60_000);
        respond();

        await expect(loading).resolves.toStrictEqual(openapi);
      });

      it("should give up on a server which never answers", async () => {
        const loading = loadSchema({ source: url, cwd });
        await waitForRequest();

        // Handled before the timeout fires, so the rejection is never unhandled while the timers run
        const rejected = expect(loading).rejects.toHaveProperty("message", "Request timeout");
        await vi.advanceTimersByTimeAsync(SCHEMA_DOWNLOAD_TIMEOUT);

        await rejected;
      });
    });

    it("should load and convert a document in one step", async () => {
      const { format, document } = await loadDocument({ source: url, cwd });

      expect(format).toBe("swagger");
      expect(document.openapi).toBe("3.0.3");
    });
  });
});
