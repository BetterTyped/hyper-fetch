import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const srcDir = join(__dirname, "../../../src");
const packageJson = JSON.parse(readFileSync(join(__dirname, "../../../package.json"), "utf8")) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const listFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listFiles(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".spec.ts") ? [path] : [];
  });

/**
 * The declarations of the package keep the imports of its sources, type imports included. A module a source imports
 * has to be one of the package's own folders or a dependency, or the users of the package get a type error for a
 * module they do not have.
 */
describe("Package [ Imports ]", () => {
  it("should import only its own folders and its dependencies", () => {
    const ownFolders = readdirSync(srcDir).filter((name) => statSync(join(srcDir, name)).isDirectory());
    const dependencies = Object.keys({
      ...packageJson.dependencies,
      ...packageJson.peerDependencies,
    });

    const foreign = listFiles(srcDir).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/from "([^."][^"]*)"/g)]
        .map(([, specifier]) => specifier)
        .filter((specifier) => {
          const root = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
          return !ownFolders.includes(root) && !dependencies.includes(root);
        })
        .map((specifier) => `${file.slice(srcDir.length + 1)}: ${specifier}`),
    );

    expect(foreign).toEqual([]);
  });
});
