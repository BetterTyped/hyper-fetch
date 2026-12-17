import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { build, createLogger, createServer } from "vite";
import type { Logger, Plugin, ViteDevServer } from "vite";
import type { MockInstance } from "vitest";

import { hyperFetch } from "../src";
import type { HyperFetchPluginOptions } from "../src";

const fixture = path.resolve(__dirname, "fixtures/petstore-expanded.json");
const LOGOUT = 'endpoint: "/user/logout"';

/**
 * The petstore schema. `removeLogout` removes `/user/logout`, so a regenerated file is easy to tell apart and the
 * change is breaking. `addHealth` adds `/health`, a change that breaks nothing.
 */
const petstore = ({ removeLogout = false, addHealth = false } = {}) => {
  const schema = JSON.parse(fs.readFileSync(fixture, "utf8"));
  if (removeLogout) {
    delete schema.paths["/user/logout"];
  }
  if (addHealth) {
    schema.paths["/health"] = { get: { operationId: "health", responses: { "200": { description: "Up" } } } };
  }
  return JSON.stringify(schema);
};

/** A schema server whose answer the test changes, counting the requests it gets */
const createSchemaServer = async () => {
  const state = { status: 200, body: petstore(), hits: 0 };
  const server = http.createServer((_req, res) => {
    state.hits += 1;
    res.writeHead(state.status, { "content-type": "application/json" });
    res.end(state.status === 200 ? state.body : "Service unavailable");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    state,
    url: `http://127.0.0.1:${port}/openapi.json`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
};

describe("Vite plugin [ hyperFetch ]", () => {
  let root: string;
  let logger: Logger;
  let warn: MockInstance<Logger["warn"]>;
  let info: MockInstance<Logger["info"]>;
  let servers: ViteDevServer[];
  let schemaServer: Awaited<ReturnType<typeof createSchemaServer>> | undefined;

  const sdkFile = () => path.join(root, "src/api/petstore.sdk.ts");
  const readSdk = () => fs.readFileSync(sdkFile(), "utf8");
  const local = [{ name: "petstore", source: "openapi.json", output: "src/api" }];
  const messages = (spy: MockInstance<Logger["warn"]> | MockInstance<Logger["info"]>) =>
    spy.mock.calls.map(([message]) => message).filter((message) => message.startsWith("[hyper-fetch]"));

  /** Exposes the dev server to the test before the plugin's `buildStart` runs */
  const spyPlugin = (onServer: (server: ViteDevServer) => void): Plugin => ({
    name: "spy",
    configureServer: onServer,
  });

  const startDev = async (options: HyperFetchPluginOptions, { plugins = [] as Plugin[], viteRoot = root } = {}) => {
    const server = await createServer({
      root: viteRoot,
      configFile: false,
      customLogger: logger,
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true },
      plugins: [...plugins, hyperFetch(options)],
    });
    servers.push(server);
    return server;
  };

  const runBuild = (options: HyperFetchPluginOptions) => {
    // The entry imports the generated file, so the build only resolves when the SDK was written first
    fs.writeFileSync(path.join(root, "main.ts"), `export { createSdk } from "./src/api/petstore.sdk";`);
    return build({
      root,
      configFile: false,
      customLogger: logger,
      logLevel: "silent",
      plugins: [hyperFetch(options)],
      build: {
        write: false,
        lib: { entry: "main.ts", formats: ["es"] },
        rollupOptions: { external: [/^@hyper-fetch\//] },
      },
    });
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-vite-")));
    fs.writeFileSync(path.join(root, "openapi.json"), petstore());
    logger = createLogger("silent");
    warn = vi.spyOn(logger, "warn");
    info = vi.spyOn(logger, "info");
    servers = [];
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    await schemaServer?.close();
    schemaServer = undefined;
    vi.useRealTimers();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("when the dev server starts", () => {
    it("should write the SDK of each entry before the server is ready", async () => {
      await startDev({ sdks: local });

      expect(readSdk()).toContain("export const createSdk = ");
      expect(messages(info)).toStrictEqual([`[hyper-fetch] ${path.join("src", "api", "petstore.sdk.ts")} written`]);
    });

    it("should read hyper-fetch.config.ts from the Vite root without the sdks option", async () => {
      fs.writeFileSync(
        path.join(root, "hyper-fetch.config.ts"),
        `export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api" }] };`,
      );

      await startDev({});

      expect(readSdk()).toContain("export const createSdk = ");
    });

    it("should leave database entries of the config to hyper-fetch generate", async () => {
      fs.writeFileSync(
        path.join(root, "hyper-fetch.config.ts"),
        `export default { sdks: [
          { name: "petstore", source: "./openapi.json", output: "src/api" },
          { name: "app", reader: "postgres", source: "postgres://localhost:1/app", output: "src/db" },
        ] };`,
      );

      await startDev({});

      expect(readSdk()).toContain("export const createSdk = ");
      expect(fs.existsSync(path.join(root, "src/db"))).toBe(false);
      expect(messages(info)).toContain(
        "[hyper-fetch] app reads postgres, run `hyper-fetch generate` to write its files",
      );
    });

    it("should prefer the sdks option over the config file", async () => {
      fs.writeFileSync(
        path.join(root, "hyper-fetch.config.ts"),
        `export default { sdks: [{ name: "other", source: "./openapi.json", output: "src/api" }] };`,
      );

      await startDev({ sdks: local });

      expect(fs.existsSync(sdkFile())).toBe(true);
      expect(fs.existsSync(path.join(root, "src/api/other.sdk.ts"))).toBe(false);
    });

    it("should fail to start without a config file or the sdks option", async () => {
      await expect(startDev({})).rejects.toThrow("No hyper-fetch.config.ts");
    });

    it("should not write a file whose code did not change", async () => {
      await startDev({ sdks: local });
      const written = fs.statSync(sdkFile()).mtimeMs;
      info.mockClear();

      await startDev({ sdks: local });

      expect(fs.statSync(sdkFile()).mtimeMs).toBe(written);
      expect(messages(info)).toStrictEqual([]);
    });

    it("should warn and keep the server running when a local source cannot be read", async () => {
      await startDev({ sdks: [{ name: "petstore", source: "missing.json", output: "src/api" }] });

      expect(messages(warn)).toStrictEqual([expect.stringContaining("petstore.sdk.ts does not exist yet")]);
    });
  });

  describe("when a local source changes in dev", () => {
    it("should watch every local source and the config file", async () => {
      fs.mkdirSync(path.join(root, "app"), { recursive: true });
      fs.mkdirSync(path.join(root, "schemas"), { recursive: true });
      fs.renameSync(path.join(root, "openapi.json"), path.join(root, "schemas/openapi.json"));
      fs.writeFileSync(
        path.join(root, "app/hyper-fetch.config.ts"),
        `export default { sdks: [{ name: "petstore", source: "../schemas/openapi.json", output: "src/api" }] };`,
      );
      let add: MockInstance<ViteDevServer["watcher"]["add"]> | undefined;

      await startDev(
        {},
        {
          viteRoot: path.join(root, "app"),
          plugins: [
            spyPlugin((server) => {
              add = vi.spyOn(server.watcher, "add");
            }),
          ],
        },
      );

      expect(add).toHaveBeenCalledWith([
        path.join(root, "schemas/openapi.json"),
        path.join(root, "app/hyper-fetch.config.ts"),
      ]);
    });

    it("should generate again, so HMR picks up the new file", async () => {
      const server = await startDev({ sdks: local });
      expect(readSdk()).toContain(LOGOUT);

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));
      server.watcher.emit("change", path.join(root, "openapi.json"));

      await vi.waitFor(() => expect(readSdk()).not.toContain(LOGOUT));
    });

    it("should ignore changes to other files", async () => {
      const server = await startDev({ sdks: local });
      const written = fs.statSync(sdkFile()).mtimeMs;

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));
      server.watcher.emit("change", path.join(root, "other.json"));
      await server.close();

      expect(fs.statSync(sdkFile()).mtimeMs).toBe(written);
    });

    it("should warn and keep the file when the changed source is broken", async () => {
      const server = await startDev({ sdks: local });
      const before = readSdk();

      const keep = expect.stringContaining("Keeping src/api/petstore.sdk.ts as it is on disk.");

      fs.writeFileSync(path.join(root, "openapi.json"), "{ not json");
      server.watcher.emit("change", path.join(root, "openapi.json"));

      await vi.waitFor(() => expect(messages(warn)).toContainEqual(keep));
      // The server's own watcher may see the write as well, and every failed run warns, so the count is not fixed
      messages(warn).forEach((message) => expect(message).toStrictEqual(keep));
      expect(readSdk()).toBe(before);
    });

    it("should restart the server when the config file changes", async () => {
      const configFile = path.join(root, "hyper-fetch.config.ts");
      fs.writeFileSync(
        configFile,
        `export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api" }] };`,
      );
      let restart: MockInstance<ViteDevServer["restart"]> | undefined;

      const server = await startDev(
        {},
        {
          plugins: [
            spyPlugin((devServer) => {
              restart = vi.spyOn(devServer, "restart").mockResolvedValue();
            }),
          ],
        },
      );
      server.watcher.emit("change", configFile);

      expect(restart).toHaveBeenCalledOnce();
    });

    it("should log an error when the server cannot restart", async () => {
      const configFile = path.join(root, "hyper-fetch.config.ts");
      fs.writeFileSync(
        configFile,
        `export default { sdks: [{ name: "petstore", source: "./openapi.json", output: "src/api" }] };`,
      );
      const error = vi.spyOn(logger, "error");

      const server = await startDev(
        {},
        {
          plugins: [
            spyPlugin((devServer) => {
              vi.spyOn(devServer, "restart").mockRejectedValue(new Error("Port 5173 is in use"));
            }),
          ],
        },
      );
      server.watcher.emit("change", configFile);

      await vi.waitFor(() => expect(error).toHaveBeenCalledWith("[hyper-fetch] Port 5173 is in use"));
    });

    it("should generate once more for changes that arrive while it generates", async () => {
      const server = await startDev({ sdks: local });
      info.mockClear();

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));
      server.watcher.emit("change", path.join(root, "openapi.json"));
      server.watcher.emit("change", path.join(root, "openapi.json"));
      server.watcher.emit("change", path.join(root, "openapi.json"));
      await server.close();

      expect(readSdk()).not.toContain(LOGOUT);
      // One write for the new schema, and one more run for the changes that came in meanwhile, which finds nothing new
      expect(messages(info)).toStrictEqual([expect.stringContaining("src/api/petstore.sdk.ts written")]);
    });

    it("should finish a running generation before the server closes", async () => {
      const server = await startDev({ sdks: local });

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));
      server.watcher.emit("change", path.join(root, "openapi.json"));
      await server.close();

      expect(readSdk()).not.toContain(LOGOUT);
    });
  });

  describe("when a regeneration in dev breaks SDK calls", () => {
    const BREAKING =
      /^\[hyper-fetch\] src\/api\/petstore\.sdk\.ts has 1 breaking change from openapi\.json:\n {2}sdk\.user\.logout\.\$get \(GET \/user\/logout\)\n {4}- the operation was removed$/;

    it("should print the breaking changes in the terminal and send them to the browser", async () => {
      let send: MockInstance | undefined;
      const server = await startDev(
        { sdks: local },
        {
          plugins: [
            spyPlugin((devServer) => {
              send = vi.spyOn(devServer.ws, "send");
            }),
          ],
        },
      );

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));
      server.watcher.emit("change", path.join(root, "openapi.json"));

      await vi.waitFor(() => expect(messages(warn)).toStrictEqual([expect.stringMatching(BREAKING)]));
      expect(send).toHaveBeenCalledWith({
        type: "custom",
        event: "hyper-fetch:breaking-changes",
        data: { message: expect.stringMatching(BREAKING) },
      });
    });

    it("should stay quiet when nothing breaks", async () => {
      const server = await startDev({ sdks: local });

      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ addHealth: true }));
      server.watcher.emit("change", path.join(root, "openapi.json"));

      await vi.waitFor(() => expect(readSdk()).toContain('endpoint: "/health"'));
      await server.close();
      expect(messages(warn)).toStrictEqual([]);
    });

    it("should not compare with the files on disk when the server starts", async () => {
      const first = await startDev({ sdks: local });
      // A running server watches the schema and would report the change itself, so it stops before the schema changes
      await first.close();
      fs.writeFileSync(path.join(root, "openapi.json"), petstore({ removeLogout: true }));

      await startDev({ sdks: local });

      expect(readSdk()).not.toContain(LOGOUT);
      expect(messages(warn)).toStrictEqual([]);
    });

    it("should add the browser listener to index.html", async () => {
      const server = await startDev({ sdks: local });

      const html = await server.transformIndexHtml("/index.html", "<html><head></head><body></body></html>");

      expect(html).toContain('import { createHotContext } from "/@vite/client";');
      expect(html).toContain('.on("hyper-fetch:breaking-changes", ({ message }) => console.warn(message));');
    });

    it("should count every breaking change", async () => {
      const server = await startDev({ sdks: local });
      const schema = JSON.parse(petstore({ removeLogout: true }));
      delete schema.paths["/user/login"];

      fs.writeFileSync(path.join(root, "openapi.json"), JSON.stringify(schema));
      server.watcher.emit("change", path.join(root, "openapi.json"));

      await vi.waitFor(() =>
        expect(messages(warn)).toStrictEqual([
          expect.stringMatching(
            /^\[hyper-fetch\] src\/api\/petstore\.sdk\.ts has 2 breaking changes from openapi\.json:/,
          ),
        ]),
      );
    });

    it("should leave the pages of a build without the browser listener", async () => {
      fs.writeFileSync(
        path.join(root, "index.html"),
        `<html><head></head><body><script type="module">console.log("app");</script></body></html>`,
      );

      const output = await build({
        root,
        configFile: false,
        customLogger: logger,
        logLevel: "silent",
        plugins: [hyperFetch({ sdks: local })],
        build: { write: false },
      });
      const files = [output].flat().flatMap((result) => ("output" in result ? result.output : []));
      const page = files.find((file) => file.fileName === "index.html");

      expect(page).toMatchObject({ type: "asset" });
      expect(page?.type === "asset" && String(page.source)).not.toContain("hyper-fetch:breaking-changes");
    });
  });

  describe("when the source is remote in dev", () => {
    it("should fetch it once without refresh", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      schemaServer = await createSchemaServer();

      await startDev({ sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }] });
      vi.advanceTimersByTime(60 * 60_000);

      expect(readSdk()).toContain(LOGOUT);
      expect(schemaServer.state.hits).toBe(1);
    });

    it("should fetch it again at the refresh interval", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      schemaServer = await createSchemaServer();
      await startDev({ sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }], refresh: "30s" });

      schemaServer.state.body = petstore({ removeLogout: true });
      vi.advanceTimersByTime(29_999);
      expect(schemaServer.state.hits).toBe(1);
      vi.advanceTimersByTime(1);

      await vi.waitFor(() => expect(readSdk()).not.toContain(LOGOUT));
      expect(schemaServer.state.hits).toBe(2);
    });

    it("should stop polling when the server closes", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      schemaServer = await createSchemaServer();
      const server = await startDev({
        sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }],
        refresh: "30s",
      });

      await server.close();
      vi.advanceTimersByTime(60_000);

      expect(schemaServer.state.hits).toBe(1);
    });

    it("should warn and keep the files on disk when it cannot be fetched at start", async () => {
      schemaServer = await createSchemaServer();
      await startDev({ sdks: local });
      const before = readSdk();
      schemaServer.state.status = 503;

      await startDev({ sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }] });

      expect(readSdk()).toBe(before);
      expect(messages(warn)).toStrictEqual([
        expect.stringMatching(/Service unavailable\. Keeping src\/api\/petstore\.sdk\.ts as it is on disk\.$/),
      ]);
    });

    it("should warn once while polling fails, and say when it recovers", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      schemaServer = await createSchemaServer();
      await startDev({ sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }], refresh: "30s" });
      const before = readSdk();

      schemaServer.state.status = 503;
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(() => expect(messages(warn)).toHaveLength(1));
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(() => expect(schemaServer?.state.hits).toBe(3));
      expect(readSdk()).toBe(before);

      schemaServer.state.status = 200;
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(() => expect(messages(info)).toContain(`[hyper-fetch] ${schemaServer?.url} can be read again`));
      expect(messages(warn)).toHaveLength(1);
    });
  });

  describe("when Vite builds", () => {
    it("should write the SDK before the modules are resolved", async () => {
      const output = await runBuild({ sdks: local });

      expect(JSON.stringify(output)).toContain("createSdk");
      expect(readSdk()).toContain("export const createSdk = ");
    });

    it("should fail when a local source cannot be read", async () => {
      await expect(
        runBuild({ sdks: [{ name: "petstore", source: "missing.json", output: "src/api" }] }),
      ).rejects.toThrow("Could not generate src/api/petstore.sdk.ts from missing.json");
    });

    it("should fail when a remote source cannot be fetched", async () => {
      schemaServer = await createSchemaServer();
      schemaServer.state.status = 503;

      await expect(
        runBuild({ sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }] }),
      ).rejects.toThrow('Set `offline: "use-existing"`');
    });

    it("should build with the file on disk when offline is use-existing", async () => {
      await runBuild({ sdks: local });
      const before = readSdk();
      schemaServer = await createSchemaServer();
      schemaServer.state.status = 503;

      await runBuild({
        sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }],
        offline: "use-existing",
      });

      expect(readSdk()).toBe(before);
      expect(messages(warn)).toStrictEqual([expect.stringContaining("Keeping src/api/petstore.sdk.ts")]);
    });

    it("should fail with offline use-existing when there is no file to use", async () => {
      schemaServer = await createSchemaServer();
      schemaServer.state.status = 503;

      await expect(
        runBuild({
          sdks: [{ name: "petstore", source: schemaServer.url, output: "src/api" }],
          offline: "use-existing",
        }),
      ).rejects.toThrow("Could not generate src/api/petstore.sdk.ts");
    });
  });

  describe("when the options are invalid", () => {
    it("should throw on a refresh interval it cannot read", () => {
      // @ts-expect-error a unit is required
      expect(() => hyperFetch({ refresh: "30" })).toThrow('Invalid refresh interval "30"');
      expect(() => hyperFetch({ refresh: "0s" })).toThrow('Invalid refresh interval "0s"');
    });
  });
});
