import { transformAsync } from "@babel/core";
import type { Plugin } from "esbuild";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { root } from "./harness";

const SHARED = /^(react|react-dom|scheduler|graphql|graphql-tag|axios)(\/.*)?$/;

/**
 * The HyperFetch packages are linked from the monorepo, so their imports of React, graphql and axios would resolve to
 * the monorepo's copies. An app has one copy of each: resolve them all from the benchmarks' own node_modules, so no
 * library is bundled twice and no library pays for another one's duplicate.
 *
 * Resolution goes through esbuild itself, so package.json `module`/`exports` fields are honored (ESM builds that tree
 * shake) and `external` still applies.
 */
export const singleCopies: Plugin = {
  name: "single-copies",
  setup(build) {
    const external = new Set(build.initialOptions.external ?? []);
    build.onResolve({ filter: SHARED }, async (args) => {
      if (external.has(args.path)) return { path: args.path, external: true };
      if (args.pluginData === "single-copies") return undefined;
      const resolved = await build.resolve(args.path, {
        kind: args.kind,
        resolveDir: root,
        pluginData: "single-copies",
      });
      if (resolved.errors.length) return { errors: resolved.errors };
      return { path: resolved.path, external: resolved.external, sideEffects: resolved.sideEffects };
    });
  },
};

type CompilerEvent = { kind: string; fnName?: string | null; fnLoc?: { start: { line: number } } | null };

/**
 * Runs React Compiler over the components of the benchmark pages, as an app that turned the compiler on has them.
 * Only files of the given folder are compiled: the libraries come from `node_modules` already built, and the compiler
 * of an app does not touch them either.
 *
 * `compiled` receives the name of every component and hook the compiler memoized, so the caller can refuse a page
 * whose component the compiler silently left alone.
 */
export const reactCompiler = (folder: string, compiled: Set<string>): Plugin => ({
  name: "react-compiler",
  setup(build) {
    const prefix = join(folder, "/");
    build.onLoad({ filter: /\.tsx$/ }, async (args) => {
      if (!args.path.startsWith(prefix)) return undefined;
      const source = readFileSync(args.path, "utf8");
      const lines = source.split("\n");
      /* The components are arrow functions, which the compiler reports without a name: it is read from their line */
      const nameAt = (line: number | undefined) =>
        (line && lines[line - 1]?.match(/(\w+)\s*[:=]\s*(?:async\s*)?\(/)?.[1]) || `line ${line ?? "?"}`;
      const result = await transformAsync(source, {
        filename: args.path,
        babelrc: false,
        configFile: false,
        sourceType: "module",
        /* Babel only reads TypeScript and JSX here and prints them back: esbuild compiles them as for the other pages */
        parserOpts: { plugins: ["typescript", "jsx"] },
        plugins: [
          [
            "babel-plugin-react-compiler",
            {
              target: "19",
              /* A component the compiler cannot handle fails the build instead of shipping as it was */
              panicThreshold: "all_errors",
              logger: {
                logEvent: (_file: string | null, event: CompilerEvent) => {
                  if (event.kind !== "CompileSuccess") return;
                  compiled.add(`${relative(folder, args.path)}:${event.fnName ?? nameAt(event.fnLoc?.start.line)}`);
                },
              },
            },
          ],
        ],
      });
      if (!result?.code) return { errors: [{ text: `React Compiler returned nothing for ${args.path}` }] };
      return { contents: result.code, loader: "tsx" };
    });
  },
});
