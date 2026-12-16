/// <reference types="vitest/config" />
import path from "path";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import tsconfigPaths from "vite-tsconfig-paths";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";

export const testAliases = {
  "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
  "@hyper-fetch/db": path.resolve(__dirname, "../db/src/index.ts"),
  "@hyper-fetch/sockets": path.resolve(__dirname, "../sockets/src/index.ts"),
};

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
    alias: testAliases,
    coverage: {
      exclude: ["**/*.spec.*", "**/*.types.*", "**/index.ts"],
      include: ["src/**/*.{ts,tsx}"],
      provider: "v8",
    },
    environment: "node",
    globals: true,
    // The specs against a running TrailBase have their own config, `vitest.backend.config.ts`
    include: ["__tests__/features/**/*.spec.{ts,tsx}"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
