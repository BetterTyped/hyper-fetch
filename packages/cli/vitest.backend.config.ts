/// <reference types="vitest/config" />
import path from "path";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Specs of the database readers against real servers. `pnpm test:backend` starts Postgres and PostgREST in Docker
 * (the PostgREST adapter's stack) before the run and stops them after, so Docker has to be running. The `postgres`
 * reader's specs run here against that server, and in `vitest run` against Postgres compiled to WebAssembly. CI runs them in the
 * `postgrest-tests` job, and `nx affected` never does, because they are not the package's `test` target.
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    alias: {
      "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
    },
    environment: "node",
    globals: true,
    // Every spec file shares one database, so files run one at a time
    fileParallelism: false,
    // The database specs also run in `vitest run`, against Postgres compiled to WebAssembly
    include: [
      "__tests__/backend/**/*.spec.ts",
      "__tests__/codegen/readers/postgres/postgres.reader.spec.ts",
      "__tests__/commands/generate/generate.database.spec.ts",
    ],
    setupFiles: ["./__tests__/vitest.setup.ts"],
  },
});
