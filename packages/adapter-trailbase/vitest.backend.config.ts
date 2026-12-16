/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

import { testAliases } from "./vite.config";

/**
 * Specs against a real TrailBase server. `globalSetup` starts it in Docker with the depot in
 * `__tests__/backend/traildepot` and stops it after the run, so Docker has to be running. CI runs them in the
 * `trailbase-tests` job, and `nx affected` never does, because they are not the package's `test` target.
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    alias: testAliases,
    environment: "node",
    globals: true,
    // Every spec file shares one server, so files run one at a time
    fileParallelism: false,
    globalSetup: ["./__tests__/backend/global-setup.ts"],
    include: ["__tests__/backend/**/*.spec.ts"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
