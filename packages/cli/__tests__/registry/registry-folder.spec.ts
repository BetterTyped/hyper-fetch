import * as fs from "fs-extra";
import * as path from "node:path";
import { registryIndexSchema, registryManifestSchema } from "registry/manifest";

/** The `registry/` folder at the root of the repository, which jsDelivr serves to `hyper-fetch add` */
const folder = path.resolve(__dirname, "../../../../registry");

const readManifests = () =>
  fs
    .readdirSync(folder)
    .filter((file) => file.endsWith(".json") && file !== "index.json")
    .map((file) => ({ file, content: fs.readJsonSync(path.join(folder, file)) as unknown }));

const COMMIT = /^[\da-f]{40}$/;

/**
 * Whether a URL can only ever serve one document: a file at a commit, or a release asset. Branches move, and so can
 * tags on raw files, so neither is accepted.
 */
const isImmutableUrl = (value: string) => {
  const { hostname, pathname } = new URL(value);
  const segments = pathname.split("/").filter(Boolean);

  if (hostname === "raw.githubusercontent.com") {
    return COMMIT.test(segments[2] ?? "");
  }
  if (hostname === "github.com") {
    return segments[2] === "releases" && segments[3] === "download" && segments.length >= 6;
  }
  if (hostname === "cdn.jsdelivr.net" && segments[0] === "gh") {
    return COMMIT.test(segments[2]?.split("@")[1] ?? "");
  }
  return false;
};

describe("Registry [ Folder ]", () => {
  it("should accept only immutable source URLs", () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";

    expect(isImmutableUrl(`https://raw.githubusercontent.com/stripe/openapi/${commit}/openapi/spec3.json`)).toBeTrue();
    expect(isImmutableUrl("https://github.com/o/r/releases/download/v1.0.0/openapi.yaml")).toBeTrue();
    expect(isImmutableUrl(`https://cdn.jsdelivr.net/gh/o/r@${commit}/openapi.yaml`)).toBeTrue();
    expect(isImmutableUrl("https://raw.githubusercontent.com/stripe/openapi/master/openapi/spec3.json")).toBeFalse();
    expect(isImmutableUrl("https://raw.githubusercontent.com/o/r/v1.0.0/openapi.yaml")).toBeFalse();
    expect(isImmutableUrl("https://cdn.jsdelivr.net/gh/o/r@main/openapi.yaml")).toBeFalse();
    expect(isImmutableUrl("https://api.example.com/openapi.json")).toBeFalse();
  });

  it("should hold valid manifests, each named like its file and pinned to an immutable URL", () => {
    const problems = readManifests().flatMap(({ file, content }) => {
      const result = registryManifestSchema.safeParse(content);
      if (!result.success) {
        return [`${file}: ${result.error.message}`];
      }
      const manifest = result.data;
      return [
        manifest.name === file.replace(/\.json$/, "") ? null : `${file}: named "${manifest.name}"`,
        isImmutableUrl(manifest.source.url) ? null : `${file}: ${manifest.source.url} is not a commit or release asset`,
      ].filter((problem): problem is string => problem !== null);
    });

    expect(problems).toStrictEqual([]);
  });

  it("should list every manifest in index.json, sorted by name", () => {
    const index = registryIndexSchema.parse(fs.readJsonSync(path.join(folder, "index.json")));
    const expected = readManifests()
      .map(({ content }) => registryManifestSchema.parse(content))
      .map(({ name, title, description, homepage, source }) => ({
        name,
        title,
        description,
        homepage,
        version: source.version,
      }))
      .toSorted((a, b) => a.name.localeCompare(b.name));

    // `node registry/scripts/build-index.mjs` writes the index
    expect(index.entries).toStrictEqual(expected);
  });
});
