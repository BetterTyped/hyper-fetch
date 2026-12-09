/**
 * Runs benchmark suites and writes `results/<suite>.json`. Render the images afterwards with `pnpm render`.
 *
 *   pnpm bench                       # every suite
 *   pnpm bench runtime memory        # only these suites
 *   pnpm bench runtime --only=axios,hyper-fetch
 *
 * ROUNDS=5 pnpm bench runtime       # more rounds, steadier medians
 */
import { cpus, loadavg } from "node:os";

import { log } from "./shared/harness";

const args = process.argv.slice(2);
const only =
  args
    .find((a) => a.startsWith("--only="))
    ?.slice("--only=".length)
    .split(",") ?? [];
const requested = args.filter((a) => !a.startsWith("--"));

const suites: Record<string, () => Promise<unknown>> = {
  runtime: async () => (await import("./suites/runtime/runtime.suite")).runRuntime(only),
  data: async () => (await import("./suites/data/data.suite")).runData(only),
  types: async () => (await import("./suites/types/types.suite")).runTypes(only),
  clients: async () => (await import("./suites/clients/clients.suite")).runClients(only),
  db: async () => (await import("./suites/db/db.suite")).runDb(only),
  react: async () => (await import("./suites/react/react.suite")).runReact(only),
  startup: async () => (await import("./suites/startup/startup.suite")).runStartup(only),
  internals: async () => (await import("./suites/internals/internals.suite")).runInternals(),
};

const [load] = loadavg();
if (load > cpus().length / 2) {
  log(
    `⚠ Load average is ${load.toFixed(1)} on ${cpus().length} cores. Other processes will skew the timings: close them before publishing numbers.`,
  );
}

const names = requested.length ? requested : Object.keys(suites);
for (const name of names) {
  const suite = suites[name];
  if (!suite) throw new Error(`Unknown suite "${name}". Suites: ${Object.keys(suites).join(", ")}`);
  const start = performance.now();
  log(`\n▶ ${name}`);
  try {
    await suite();
    log(`✔ ${name} in ${((performance.now() - start) / 1000).toFixed(0)}s`);
  } catch (error) {
    /* One broken suite must not throw away the hours the others took */
    process.exitCode = 1;
    log(`✖ ${name} failed: ${error instanceof Error ? error.stack : error}`);
  }
}
