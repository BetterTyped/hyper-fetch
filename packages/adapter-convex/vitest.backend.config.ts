/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

import { sourceAliases } from "./vitest.aliases";

/**
 * Specs against a running Convex backend. CI starts the self-hosted backend in Docker and deploys
 * `__backend__/convex`, see `__backend__/README.md`. They are not part of `test`, so `nx affected` never runs them.
 */
export default defineConfig({
  // The specs read core, sockets and db from source, whose imports go through their own tsconfig paths
  plugins: [tsconfigPaths()],
  test: {
    alias: sourceAliases,
    environment: "node",
    // Every spec file writes to the same tables of one deployment, so files run one at a time
    fileParallelism: false,
    globals: true,
    include: ["__backend__/**/*.spec.ts"],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
