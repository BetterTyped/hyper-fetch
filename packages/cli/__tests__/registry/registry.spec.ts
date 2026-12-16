import * as fs from "fs-extra";
import * as os from "node:os";
import * as path from "node:path";
import { registryManifestSchema } from "registry/manifest";
import { getRegistryUrl, readRegistryIndex, resolveManifests, resolveRegistryLocation } from "registry/registry";
import type { RegistryLocation } from "registry/registry";

import { createFileServer } from "../shared/file-server";
import { createManifest, createRegistryFiles } from "../shared/registry";

describe("Registry [ Reader ]", () => {
  const server = createFileServer();
  let baseUrl = "";
  let location: RegistryLocation;

  beforeAll(async () => {
    baseUrl = await server.start();
  });

  beforeEach(() => {
    location = { kind: "url", url: `${baseUrl}/registry/` };
    server.setFiles(createRegistryFiles([createManifest(baseUrl), createManifest(baseUrl, { name: "store" })]));
  });

  afterAll(() => server.stop());

  describe("when the location is resolved", () => {
    const cwd = "/project";

    it("should read the registry at the release tag of the CLI", () => {
      expect(resolveRegistryLocation({ cwd, version: "10.15.0" })).toStrictEqual({
        kind: "url",
        url: "https://cdn.jsdelivr.net/gh/BetterTyped/hyper-fetch@v10.15.0/registry/",
      });
    });

    it("should read a prerelease at its own tag", () => {
      expect(resolveRegistryLocation({ cwd, version: "11.0.0-beta.1" })).toStrictEqual({
        kind: "url",
        url: getRegistryUrl("v11.0.0-beta.1"),
      });
    });

    it("should read main from a build without a released version", () => {
      expect(resolveRegistryLocation({ cwd, version: "0.0.0" })).toStrictEqual({
        kind: "url",
        url: getRegistryUrl("main"),
      });
    });

    it("should read main for latest, whatever the version", () => {
      expect(resolveRegistryLocation({ cwd, registry: "latest", version: "10.15.0" })).toStrictEqual({
        kind: "url",
        url: "https://cdn.jsdelivr.net/gh/BetterTyped/hyper-fetch@main/registry/",
      });
    });

    it.each([
      ["https://example.com/registry", "https://example.com/registry/"],
      ["https://example.com/registry/", "https://example.com/registry/"],
    ])("should read the folder at the URL %s", (registry, url) => {
      expect(resolveRegistryLocation({ cwd, registry })).toStrictEqual({ kind: "url", url });
    });

    describe("from a local folder", () => {
      let root = "";

      beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "hyper-fetch-registry-"));
      });

      afterEach(() => {
        fs.removeSync(root);
      });

      it("should read a folder relative to cwd", () => {
        fs.mkdirpSync(path.join(root, "registry"));
        fs.writeFileSync(path.join(root, "registry/index.json"), "{}");

        expect(resolveRegistryLocation({ cwd: root, registry: "./registry" })).toStrictEqual({
          kind: "folder",
          folder: path.join(root, "registry"),
        });
      });

      it("should stop on a folder without index.json", () => {
        expect(() => resolveRegistryLocation({ cwd: root, registry: "./registry" })).toThrow(
          `No registry in ${path.join(root, "registry")}: it has no index.json.`,
        );
      });

      it("should read the index and the manifests from the folder", async () => {
        Object.entries(createRegistryFiles([createManifest(baseUrl)])).forEach(([file, content]) => {
          fs.outputFileSync(path.join(root, file), content);
        });
        const folder = resolveRegistryLocation({ cwd: root, registry: "registry" });

        const manifests = await resolveManifests({ names: ["petstore"], location: folder });

        expect(manifests).toStrictEqual([createManifest(baseUrl)]);
        expect(server.requests).toBeEmpty();
      });
    });
  });

  describe("when the index is read", () => {
    it("should parse the entries", async () => {
      const index = await readRegistryIndex(location);

      expect(index.entries.map((entry) => entry.name)).toStrictEqual(["petstore", "store"]);
      expect(index.entries[0]).toStrictEqual({
        name: "petstore",
        title: "Petstore API",
        description: "The petstore API.",
        homepage: "https://petstore.example.com/docs",
        version: "1.0.0",
      });
    });

    it("should name a registry which cannot be found", async () => {
      server.setFiles({});

      await expect(readRegistryIndex(location)).rejects.toThrow(`Not found: ${baseUrl}/registry/index.json`);
    });

    it("should name a registry which cannot be reached", async () => {
      const unreachable = createFileServer();
      const url = await unreachable.start();
      await unreachable.stop();

      await expect(readRegistryIndex({ kind: "url", url: `${url}/registry/` })).rejects.toThrow(
        `Cannot reach the registry: ${url}/registry/index.json`,
      );
    });

    it("should name a registry which answers with an error", async () => {
      server.setFiles({
        "/registry/index.json": (response) => response.writeHead(500, { "Content-Type": "text/plain" }).end("Down"),
      });

      await expect(readRegistryIndex(location)).rejects.toThrow(
        new Error(`Cannot read ${baseUrl}/registry/index.json`),
      );
    });

    it("should name the network error of a dropped connection", async () => {
      server.setFiles({ "/registry/index.json": (response) => response.socket?.destroy() });

      await expect(readRegistryIndex(location)).rejects.toThrow(
        new Error(`Cannot read ${baseUrl}/registry/index.json: fetch failed`),
      );
    });

    it("should list every problem of an invalid index", async () => {
      server.setFiles({ "/registry/index.json": JSON.stringify({ entries: [{ name: "Petstore" }] }) });

      await expect(readRegistryIndex(location)).rejects.toThrow(
        new RegExp(`Invalid registry file ${baseUrl}/registry/index.json:\\n.*entries\\[0\\]\\.name`, "s"),
      );
    });
  });

  describe("when names are resolved", () => {
    it("should download the manifest of each name, in order", async () => {
      const manifests = await resolveManifests({ names: ["store", "petstore"], location });

      expect(manifests).toStrictEqual([createManifest(baseUrl, { name: "store" }), createManifest(baseUrl)]);
    });

    it("should stop on unknown names before downloading any manifest", async () => {
      await expect(resolveManifests({ names: ["petstore", "stripe", "github"], location })).rejects.toThrow(
        `Unknown SDKs: stripe, github. The registry at ${baseUrl}/registry/ has petstore, store.`,
      );
      expect(server.requests).toStrictEqual(["/registry/index.json"]);
    });

    it("should read a manifest URL without the index", async () => {
      const manifests = await resolveManifests({ names: [`${baseUrl}/registry/store.json`], location });

      expect(manifests).toStrictEqual([createManifest(baseUrl, { name: "store" })]);
      expect(server.requests).toStrictEqual(["/registry/store.json"]);
    });

    it("should stop on a manifest whose name is not its file's", async () => {
      server.setFiles({
        ...createRegistryFiles([createManifest(baseUrl)]),
        "/registry/petstore.json": JSON.stringify(createManifest(baseUrl, { name: "store" })),
      });

      await expect(resolveManifests({ names: ["petstore"], location })).rejects.toThrow(
        'The manifest petstore.json is named "store".',
      );
    });

    it("should stop on an index entry without a manifest", async () => {
      server.setFiles({
        "/registry/index.json": createRegistryFiles([createManifest(baseUrl)])["/registry/index.json"],
      });

      await expect(resolveManifests({ names: ["petstore"], location })).rejects.toThrow(
        `Not found: ${baseUrl}/registry/petstore.json`,
      );
    });
  });

  describe("when a manifest is checked", () => {
    const valid = () => createManifest("https://registry.example.com");

    it("should accept a valid manifest", () => {
      expect(registryManifestSchema.parse(valid())).toStrictEqual(valid());
    });

    it.each([
      ["an http source", { url: "http://example.com/openapi.json" }],
      ["a source which is not a URL", { url: "openapi.json" }],
      ["an integrity which is not sha256", { integrity: "sha512-abc" }],
      ["an empty version", { version: "" }],
    ])("should reject %s", (_, source) => {
      const manifest = { ...valid(), source: { ...valid().source, ...source } };

      expect(registryManifestSchema.safeParse(manifest).success).toBeFalse();
    });

    it.each(["http://localhost:4000/openapi.json", "http://127.0.0.1:4000/openapi.json"])(
      "should accept http on this machine, %s",
      (url) => {
        const manifest = { ...valid(), source: { ...valid().source, url } };

        expect(registryManifestSchema.safeParse(manifest).success).toBeTrue();
      },
    );

    it.each(["Stripe", "stripe api", "-stripe", "stripe/api"])("should reject the name %s", (name) => {
      expect(registryManifestSchema.safeParse({ ...valid(), name }).success).toBeFalse();
    });

    it.each(["none", "bearer", "basic", { header: "X-Api-Key" }])("should accept the auth %j", (auth) => {
      const manifest = { ...valid(), client: { ...valid().client, auth } };

      expect(registryManifestSchema.safeParse(manifest).success).toBeTrue();
    });

    it.each(["token", { header: "" }, { query: "api_key" }])("should reject the auth %j", (auth) => {
      const manifest = { ...valid(), client: { ...valid().client, auth } };

      expect(registryManifestSchema.safeParse(manifest).success).toBeFalse();
    });

    it("should ignore fields a newer registry adds", () => {
      expect(registryManifestSchema.parse({ ...valid(), emit: { mocks: true } })).toStrictEqual(valid());
    });
  });
});
