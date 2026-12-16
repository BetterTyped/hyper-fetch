/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import tsconfigPaths from "vite-tsconfig-paths";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";
import { sourceAliases } from "./vitest.aliases";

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
    alias: sourceAliases,
    coverage: {
      exclude: ["**/*.spec.*", "**/*.types.ts", "**/*.constants.ts", "**/index.ts"],
      include: ["src/**/*.{ts,tsx}"],
      provider: "v8",
      thresholds: { 100: true },
    },
    environment: "node",
    globals: true,
    include: ["__tests__/**/*.spec.{ts,tsx}"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
