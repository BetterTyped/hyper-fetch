import { build } from "esbuild";
/**
 * Prints which files make up a bundle, biggest first, so a size regression can be traced to its source.
 *
 *   pnpm exec tsx src/suites/bundle/analyze.ts <entry.ts|entry.tsx>
 */
import { readFileSync } from "node:fs";

import { singleCopies } from "../../shared/esbuild";
import { root } from "../../shared/harness";

export const analyze = async (code: string, loader: "ts" | "tsx") => {
  const result = await build({
    stdin: { contents: code, loader, resolveDir: root },
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    metafile: true,
    define: { "process.env.NODE_ENV": '"production"' },
    /* Production builds of libraries that ship dev and prod variants (Apollo), as Vite and webpack pick them */
    conditions: ["production"],
    external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client"],
    plugins: [singleCopies],
    logLevel: "silent",
  });
  const output = Object.values(result.metafile.outputs)[0];
  const byPackage = new Map<string, number>();
  for (const [file, { bytesInOutput }] of Object.entries(output.inputs)) {
    const match =
      file.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules)/) ?? file.match(/packages\/([^/]+)\//);
    const key = match ? match[1] : file;
    byPackage.set(key, (byPackage.get(key) ?? 0) + bytesInOutput);
  }
  const files = Object.entries(output.inputs)
    .map(([file, { bytesInOutput }]) => ({
      file: file.replace(/^.*node_modules\//, "").replace(/^.*packages\//, "packages/"),
      bytes: bytesInOutput,
    }))
    .sort((a, b) => b.bytes - a.bytes);
  return { packages: [...byPackage.entries()].sort((a, b) => b[1] - a[1]), files };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  const { packages, files } = await analyze(readFileSync(file, "utf8"), file.endsWith("x") ? "tsx" : "ts");
  console.log("By package (minified bytes):");
  for (const [name, bytes] of packages) console.log(`  ${(bytes / 1024).toFixed(1).padStart(7)} KB  ${name}`);
  console.log("\nTop files:");
  for (const { file: name, bytes } of files.slice(0, 25))
    console.log(`  ${(bytes / 1024).toFixed(1).padStart(7)} KB  ${name}`);
}
