/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";

export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      fileName: "index",
      formats: ["es"],
    },
    minify: false,
    // The plugin runs in Node, inside Vite's config: without the ssr target Vite builds for the browser and
    // swaps `fs` and `path` for an empty stub
    ssr: true,
    rollupOptions: {
      external: getRollupExternalsFromPackageJson(__dirname),
    },
    sourcemap: true,
  },
  plugins: [dts({ entryRoot: "src" })],
  test: {
    coverage: {
      exclude: ["**/*.spec.*", "**/*.types.ts", "**/index.ts"],
      include: ["src/**/*.ts"],
      provider: "v8",
      // CI runs the specs with --coverage, so a change below 100% fails the build
      thresholds: { 100: true },
    },
    environment: "node",
    globals: true,
    include: ["__tests__/**/*.spec.ts"],
  },
});
