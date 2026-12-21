/// <reference types="vitest/config" />
import path from "path";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import tsconfigPaths from "vite-tsconfig-paths";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";

export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      fileName: "index",
      formats: ["es"],
    },
    minify: false,
    rollupOptions: {
      external: [...getRollupExternalsFromPackageJson(__dirname), "graphql", "graphql-tag"],
    },
    sourcemap: true,
  },
  plugins: [tsconfigPaths(), dts({ entryRoot: "src" })],
  test: {
    alias: {
      "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
      "@hyper-fetch/db": path.resolve(__dirname, "../db/src/index.ts"),
      "@hyper-fetch/react": path.resolve(__dirname, "../react/src/index.ts"),
      "@hyper-fetch/sockets": path.resolve(__dirname, "../sockets/src/index.ts"),
      "@hyper-fetch/testing": path.resolve(__dirname, "../testing/src/index.ts"),
    },
    coverage: {
      exclude: ["**/*.spec.*", "**/types.*", "**/constants.*", "**/index.ts"],
      include: ["src/**/*.{ts,tsx}"],
      provider: "v8",
    },
    environment: "node",
    globals: true,
    // The e2e server's graphql-ws must load the same graphql module as the specs - two copies reject each other's
    // schemas ("Cannot use GraphQLSchema from another module or realm")
    server: { deps: { inline: ["graphql-ws"] } },
    include: ["__tests__/**/*.spec.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
    // Users bring their own graphql, so every spec runs on each major in active use
    projects: [
      { extends: true, test: { name: "graphql-16", provide: { graphqlMajor: 16 } } },
      {
        extends: true,
        resolve: {
          alias: [{ find: /^graphql$/, replacement: path.resolve(__dirname, "node_modules/graphql-17/index.mjs") }],
        },
        test: {
          name: "graphql-17",
          provide: { graphqlMajor: 17 },
          // Inlined, so that their own graphql import follows the alias too
          server: { deps: { inline: ["graphql-tag"] } },
        },
      },
    ],
  },
});
