import path from "path";
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import tsconfigPaths from "vite-tsconfig-paths";
import { configDefaults } from "vitest/config";

import { getRollupExternalsFromPackageJson } from "../../scripts/vite-lib-externals-from-package";

export default defineConfig({
  build: {
    lib: {
      entry: {
        cli: "src/cli/index.ts",
        index: "src/index.ts",
        // `@hyper-fetch/cli/vite`, its own entry so the CLI and the main entry never load the plugin
        vite: "src/vite/index.ts",
      },
      formats: ["cjs"],
    },
    minify: false,
    // The CLI runs in Node: without the ssr target Vite builds for the browser and
    // swaps `fs`, `path` and friends for an empty stub, which crashes on startup.
    ssr: true,
    rollupOptions: {
      // jiti loads its transpiler from files next to its own, so it cannot be bundled
      external: [...getRollupExternalsFromPackageJson(__dirname), "@hyper-fetch/core", "jiti"],
    },
    sourcemap: true,
  },
  // Dependencies stay bundled, only Node builtins (and peers above) are left as `require` calls
  ssr: {
    noExternal: true,
    resolve: {
      // Output is CJS, so prefer the CJS build of dual packages (ESM entries of some of them
      // touch `module.exports` and break once bundled)
      mainFields: ["main", "module"],
    },
  },
  plugins: [tsconfigPaths(), dts({ entryRoot: "src" })],
  test: {
    alias: {
      "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
      // Generated collections import the db, the specs run them on its sources like core
      "@hyper-fetch/db": path.resolve(__dirname, "../db/src/index.ts"),
    },
    coverage: {
      exclude: ["**/*.spec.*", "**/types.*", "**/constants.*", "**/index.ts"],
      include: ["src/**/*.{ts,tsx}"],
      provider: "v8",
      // CI runs the specs with --coverage, so a change below 100% fails the build
      thresholds: { 100: true },
    },
    environment: "node",
    globals: true,
    include: ["__tests__/**/*.spec.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    // Specs against real databases run with `pnpm test:backend`, see vitest.backend.config.ts
    exclude: [...configDefaults.exclude, "__tests__/backend/**", "__tests__/trailbase/**"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
