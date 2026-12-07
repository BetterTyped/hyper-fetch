import { type Plugin, build } from "esbuild";
/**
 * "What if" sizes for HyperFetch: the same entry bundled as it ships today, with the packages marked side-effect free,
 * and with one side-effect free file per source file, to see how much a bundler could drop if the packages allowed it.
 *
 *   pnpm exec tsx src/suites/bundle/whatif.ts
 */
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { singleCopies } from "../../shared/esbuild";
import { root } from "../../shared/harness";

const pure: Plugin = {
  name: "pure-hyper-fetch",
  setup(b) {
    b.onResolve({ filter: /^@hyper-fetch\// }, async (args) => {
      if (args.pluginData === "pure") return undefined;
      const resolved = await b.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, pluginData: "pure" });
      return { ...resolved, sideEffects: false, pluginData: undefined };
    });
  },
};

const packages = join(root, "../packages");
const sources: Record<string, string> = {
  "@hyper-fetch/core": join(packages, "core/src/index.ts"),
  "@hyper-fetch/react": join(packages, "react/src/index.ts"),
  "@hyper-fetch/sockets": join(packages, "sockets/src/index.ts"),
};

/**
 * What a build with one output file per source file and `"sideEffects": false` would allow: the packages are bundled
 * from their sources, and every source file is marked side-effect free, so a file nobody imports from is dropped.
 */
const perFile: Plugin = {
  name: "per-file-hyper-fetch",
  setup(b) {
    b.onResolve({ filter: /^@hyper-fetch\/(core|react|sockets)$/ }, (args) => ({
      path: sources[args.path],
      sideEffects: false,
    }));
    b.onResolve({ filter: /.*/ }, async (args) => {
      if (args.pluginData === "per-file" || !args.importer.startsWith(packages)) return undefined;
      const resolved = await b.resolve(args.path, {
        kind: args.kind,
        resolveDir: args.resolveDir,
        importer: args.importer,
        pluginData: "per-file",
      });
      if (resolved.errors.length || !resolved.path.startsWith(packages)) return undefined;
      return { ...resolved, sideEffects: false, pluginData: undefined };
    });
  },
};

const size = async (code: string, loader: "ts" | "tsx", plugins: Plugin[]) => {
  const result = await build({
    stdin: { contents: code, loader, resolveDir: root },
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    conditions: ["production"],
    external: ["react", "react-dom", "react/jsx-runtime"],
    plugins,
    logLevel: "silent",
  });
  const bytes = result.outputFiles[0].contents;
  return `${(bytes.length / 1024).toFixed(1)} KB min, ${(gzipSync(bytes, { level: 9 }).length / 1024).toFixed(1)} KB gzip`;
};

const client = `import { createClient } from "@hyper-fetch/core"; const client = createClient({ url: "/api" });`;
const request = `const r = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:userId" });`;

const entries: Record<string, [string, "ts" | "tsx"]> = {
  "one util (Time)": [`import { Time } from "@hyper-fetch/core"; export const a = Time.MIN;`, "ts"],
  "createClient only": [`${client} export { client };`, "ts"],
  "one request": [`${client} ${request} export const run = () => r.send({ params: { userId: 1 } });`, "ts"],
  useFetch: [
    `import { useFetch } from "@hyper-fetch/react"; ${client} ${request} export const App = () => { const { data } = useFetch(r.setParams({ userId: 1 })); return <div>{data?.id}</div>; };`,
    "tsx",
  ],
};

for (const [name, [code, loader]] of Object.entries(entries)) {
  const today = await size(code, loader, [singleCopies]);
  const shaken = await size(code, loader, [pure, singleCopies]);
  const files = await size(code, loader, [perFile, singleCopies]);
  console.log(
    `${name.padEnd(20)} today: ${today.padEnd(32)} side-effect free: ${shaken.padEnd(32)} per file: ${files}`,
  );
}

/* Which source folders the per-file bundle of the useFetch app is made of: what is left once unused files are gone */
const [code, loader] = entries.useFetch;
const { metafile } = await build({
  stdin: { contents: code, loader, resolveDir: root },
  bundle: true,
  minify: true,
  write: false,
  metafile: true,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  conditions: ["production"],
  external: ["react", "react-dom", "react/jsx-runtime"],
  plugins: [perFile, singleCopies],
  logLevel: "silent",
});
const folders = new Map<string, number>();
for (const [file, { bytesInOutput }] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
  const match = file.match(/packages\/([^/]+)\/src\/([^/]+)/);
  const folder = match ? `${match[1]} ${match[2]}` : file.replace(/^.*node_modules\//, "");
  folders.set(folder, (folders.get(folder) ?? 0) + bytesInOutput);
}
console.log("\nuseFetch app, per file, by source folder:");
for (const [folder, bytes] of [...folders.entries()].sort((a, b) => b[1] - a[1])) {
  if (bytes >= 512) console.log(`  ${(bytes / 1024).toFixed(1).padStart(6)} KB  ${folder}`);
}
