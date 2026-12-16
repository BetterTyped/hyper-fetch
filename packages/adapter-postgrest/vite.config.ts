/// <reference types="vitest/config" />
import path from "path";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import tsconfigPaths from "vite-tsconfig-paths";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";

export default defineConfig({
  build: {
    lib: {
      // `db` is its own entry: it loads the optional `@hyper-fetch/db`, which the main entry must never load
      entry: { index: "src/index.ts", db: "src/db/index.ts" },
      fileName: (_format, name) => `${name}.mjs`,
      formats: ["es"],
    },
    minify: false,
    rollupOptions: {
      external: getRollupExternalsFromPackageJson(__dirname),
    },
    sourcemap: true,
  },
  plugins: [tsconfigPaths(), dts({ entryRoot: "src" })],
  test: {
    alias: {
      "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
      "@hyper-fetch/db": path.resolve(__dirname, "../db/src/index.ts"),
      "@hyper-fetch/sockets": path.resolve(__dirname, "../sockets/src/index.ts"),
    },
    coverage: {
      exclude: ["**/*.spec.*", "**/types.*", "**/constants.*", "**/index.ts"],
      include: ["src/**/*.{ts,tsx}"],
      provider: "v8",
    },
    environment: "node",
    // The specs share one PostgREST server and reset its rows before each test, so they run one file at a time
    fileParallelism: false,
    globals: true,
    // The specs talk to a fake PostgREST in memory, or to real PostgREST when `pnpm test:backend` sets `POSTGREST_URL`
    include: ["__tests__/**/*.spec.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    exclude: ["__tests__/**/*.types.spec.ts"],
    // Type specs never run: vitest checks them with the compiler
    typecheck: {
      enabled: true,
      include: ["__tests__/**/*.types.spec.ts"],
      tsconfig: "./__tests__/tsconfig.json",
    },
  },
});
