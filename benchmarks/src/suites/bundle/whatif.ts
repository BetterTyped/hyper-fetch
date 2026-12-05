import { type Plugin, build } from "esbuild";
/**
 * "What if" sizes for HyperFetch: the same entry bundled as it ships today, and with the packages marked side-effect
 * free, to see how much a bundler could drop if the packages allowed it.
 *
 *   pnpm exec tsx src/suites/bundle/whatif.ts
 */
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
  console.log(`${name.padEnd(20)} today: ${today.padEnd(32)} side-effect free: ${shaken}`);
}
