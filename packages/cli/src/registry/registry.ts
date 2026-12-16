import { createClient } from "@hyper-fetch/core";
import * as fs from "fs-extra";
import * as path from "node:path";
import { z } from "zod";

import pkg from "../../package.json";
import { isUrl } from "../codegen/openapi/utils";
import { registryIndexSchema, registryManifestSchema } from "./manifest";
import type { RegistryIndex, RegistryManifest } from "./manifest";

/** The repository the registry folder is read from, through jsDelivr */
export const REGISTRY_REPOSITORY = "BetterTyped/hyper-fetch";

/**
 * Where the registry is read from: a URL of the folder that holds `index.json` and the manifests, or a local folder.
 */
export type RegistryLocation = { kind: "url"; url: string } | { kind: "folder"; folder: string };

/**
 * The jsDelivr URL of the `registry/` folder at a git ref of this repository. jsDelivr serves GitHub files with a long
 * cache, so the registry needs no server.
 */
export const getRegistryUrl = (ref: string) => `https://cdn.jsdelivr.net/gh/${REGISTRY_REPOSITORY}@${ref}/registry/`;

/**
 * Resolves the `--registry` option.
 *
 * - Without it, the registry at the release tag of this CLI version, so one version always sees the same manifests. A
 *   build without a released version reads `main`.
 * - `latest` reads `main`.
 * - An `http(s)` URL is the folder that holds `index.json`.
 * - Anything else is a local folder, relative to `cwd`.
 */
export const resolveRegistryLocation = ({
  registry,
  cwd,
  version = pkg.version,
}: {
  registry?: string;
  cwd: string;
  version?: string;
}): RegistryLocation => {
  if (!registry) {
    return { kind: "url", url: getRegistryUrl(version === "0.0.0" ? "main" : `v${version}`) };
  }
  if (registry === "latest") {
    return { kind: "url", url: getRegistryUrl("main") };
  }
  if (isUrl(registry)) {
    return { kind: "url", url: registry.endsWith("/") ? registry : `${registry}/` };
  }

  const folder = path.resolve(cwd, registry);
  if (!fs.existsSync(path.join(folder, "index.json"))) {
    throw new Error(`No registry in ${folder}: it has no index.json.`);
  }
  return { kind: "folder", folder };
};

/** Where a location reads from, for messages */
export const describeRegistryLocation = (location: RegistryLocation) => {
  return location.kind === "url" ? location.url : location.folder;
};

/** Reads and parses a JSON file from a URL. An unreachable server and an error response throw. */
const fetchJson = async (url: string): Promise<unknown> => {
  // The fetch adapter rejects with `TypeError("fetch failed")`, the network error code is on its `cause`
  const client = createClient<{ error: { message: string; cause?: { code?: string } } }>({ url });
  const request = client.createRequest<{ response: string }>()({ endpoint: "", options: { responseType: "text" } });
  const { data, error, status } = await request.send();

  if (data) {
    return JSON.parse(data);
  }
  if (status === 404) {
    throw new Error(`Not found: ${url}`);
  }
  if (error?.cause?.code === "ECONNREFUSED") {
    throw new Error(`Cannot reach the registry: ${url}`);
  }
  throw new Error(`Cannot read ${url}${error?.message ? `: ${error.message}` : ""}`);
};

/** Reads a JSON file from a URL or a local path and checks it against a schema */
const readJson = async <Schema extends z.ZodType>(file: string, schema: Schema): Promise<z.infer<Schema>> => {
  const content = isUrl(file) ? await fetchJson(file) : fs.readJsonSync(file);
  const result = schema.safeParse(content);

  if (!result.success) {
    throw new Error(`Invalid registry file ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
};

const getFile = (location: RegistryLocation, name: string) => {
  return location.kind === "url" ? new URL(name, location.url).toString() : path.join(location.folder, name);
};

/** Reads `index.json`, the list of entries the prompt offers */
export const readRegistryIndex = (location: RegistryLocation): Promise<RegistryIndex> => {
  return readJson(getFile(location, "index.json"), registryIndexSchema);
};

/** Reads a manifest from a URL or a local path and checks it */
export const readManifest = async (file: string): Promise<RegistryManifest> => {
  return readJson(file, registryManifestSchema);
};

/**
 * Resolves names and manifest URLs to manifests. Every name is looked up in `index.json` first, so an unknown name
 * fails before any manifest is downloaded.
 */
export const resolveManifests = async ({
  names,
  location,
}: {
  names: string[];
  location: RegistryLocation;
}): Promise<RegistryManifest[]> => {
  const registryNames = names.filter((name) => !isUrl(name));
  const index = registryNames.length > 0 ? await readRegistryIndex(location) : { entries: [] };
  const { entries } = index;
  const unknown = registryNames.filter((name) => !entries.some((entry) => entry.name === name));

  if (unknown.length > 0) {
    throw new Error(
      `Unknown SDK${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}. ` +
        `The registry at ${describeRegistryLocation(location)} has ${entries.map((entry) => entry.name).join(", ")}.`,
    );
  }

  return Promise.all(
    names.map(async (name) => {
      if (isUrl(name)) {
        return readManifest(name);
      }
      const manifest = await readManifest(getFile(location, `${name}.json`));
      if (manifest.name !== name) {
        throw new Error(`The manifest ${name}.json is named "${manifest.name}".`);
      }
      return manifest;
    }),
  );
};
