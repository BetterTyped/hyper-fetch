import * as fs from "fs-extra";
import { createHash } from "node:crypto";
import * as path from "node:path";
import type { RegistryManifest } from "registry/manifest";

/** The OpenAPI 3 petstore document, as text */
export const petstoreText = fs.readFileSync(
  path.resolve(__dirname, "../codegen/openapi/schemas/v3/petstore-expanded.json"),
  "utf8",
);

/** The Swagger 2.0 petstore document, as text */
export const swaggerPetstoreText = fs.readFileSync(
  path.resolve(__dirname, "../codegen/openapi/schemas/v2/petstore-expanded.json"),
  "utf8",
);

/** The SRI hash of a text, computed apart from the code under test */
export const sha256 = (text: string) => `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

/** A valid manifest whose document is served by the file server at `baseUrl` */
export const createManifest = (
  baseUrl: string,
  { name = "petstore", document = petstoreText, ...rest }: Partial<RegistryManifest> & { document?: string } = {},
): RegistryManifest => ({
  name,
  title: `${name[0].toUpperCase()}${name.slice(1)} API`,
  description: `The ${name} API.`,
  homepage: `https://${name}.example.com/docs`,
  source: { url: `${baseUrl}/documents/${name}.json`, integrity: sha256(document), version: "1.0.0" },
  client: { url: `https://${name}.example.com`, auth: "bearer" },
  ...rest,
});

/**
 * The files of a registry under `/registry/` and of its documents under `/documents/`, for the file server. Each
 * manifest's document is the petstore one unless `documents` says otherwise.
 */
export const createRegistryFiles = (manifests: RegistryManifest[], documents: Record<string, string> = {}) => {
  const files: Record<string, string> = {
    "/registry/index.json": JSON.stringify({
      entries: manifests.map(({ name, title, description, homepage, source }) => ({
        name,
        title,
        description,
        homepage,
        version: source.version,
      })),
    }),
  };
  manifests.forEach((manifest) => {
    files[`/registry/${manifest.name}.json`] = JSON.stringify(manifest);
    files[`/documents/${manifest.name}.json`] = documents[manifest.name] ?? petstoreText;
  });
  return files;
};
