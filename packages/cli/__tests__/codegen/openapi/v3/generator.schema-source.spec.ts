import { OpenapiRequestGenerator } from "codegen/openapi";
import type { Config } from "config/schema";
import * as fs from "fs-extra";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";

const schema = { openapi: "3.0.0", info: { title: "Pets", version: "1.0.0" }, paths: {} };

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

describe("Generator [ Schema source ]", () => {
  let cwd: string;
  let config: Config;
  let server: http.Server;
  let handler: Handler;
  let url: string;

  beforeEach(async () => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-schema-source-"));
    config = {
      tsx: true,
      aliases: { api: "src/api", hooks: "src/hooks", ui: "src/ui", components: "src/components", lib: "src/lib" },
      resolvedPaths: { cwd, api: cwd, hooks: cwd, ui: cwd, components: cwd, lib: cwd },
    };
    handler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(schema));
    };
    server = http.createServer((req, res) => handler(req, res));
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openapi.json`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    fs.removeSync(cwd);
  });

  it("should read the schema from a file relative to the working directory", async () => {
    fs.writeFileSync(path.join(cwd, "openapi.json"), JSON.stringify(schema));

    await expect(OpenapiRequestGenerator.getSchemaFromUrl({ url: "openapi.json", config })).resolves.toStrictEqual(
      schema,
    );
  });

  it("should download the schema from an url", async () => {
    await expect(OpenapiRequestGenerator.getSchemaFromUrl({ url, config })).resolves.toStrictEqual(schema);
  });

  it("should throw the error returned by the server", async () => {
    handler = (_req, res) => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Schema not found" }));
    };

    await expect(OpenapiRequestGenerator.getSchemaFromUrl({ url, config })).rejects.toStrictEqual({
      message: "Schema not found",
    });
  });

  it("should throw when the server answers without a schema", async () => {
    handler = (_req, res) => {
      res.writeHead(200);
      res.end();
    };

    await expect(OpenapiRequestGenerator.getSchemaFromUrl({ url, config })).rejects.toThrow("Failed to fetch schema");
  });

  it("should tell when the server cannot be reached", async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    await expect(OpenapiRequestGenerator.getSchemaFromUrl({ url, config })).rejects.toThrow(
      `Cannot reach the server: ${url}`,
    );
  });
});
