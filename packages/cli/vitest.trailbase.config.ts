/// <reference types="vitest/config" />
import path from "path";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Specs of the `trailbase` reader against a real TrailBase server. `globalSetup` starts it in Docker with the depot in
 * `__tests__/trailbase/traildepot` and stops it after the run, so Docker has to be running. CI runs them in the
 * `trailbase-tests` job, and `nx affected` never does, because they are not the package's `test` target.
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    alias: {
      "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
    },
    environment: "node",
    globals: true,
    fileParallelism: false,
    globalSetup: ["./__tests__/trailbase/global-setup.ts"],
    // The same specs run in `vitest run`, against the answers recorded from the server
    include: [
      "__tests__/codegen/readers/trailbase/trailbase.server.spec.ts",
      "__tests__/commands/generate/generate.trailbase.spec.ts",
    ],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
