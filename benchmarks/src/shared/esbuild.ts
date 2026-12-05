import type { Plugin } from "esbuild";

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
