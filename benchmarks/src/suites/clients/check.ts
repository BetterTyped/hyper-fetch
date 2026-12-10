/**
 * Generates a small project per client and proves it before anything is timed: it type checks with zero errors, the
 * linked HyperFetch packages share one copy of each backend package with the backend file, and one read through the
 * client returns the row the backend answers with.
 *
 *   pnpm exec tsx src/suites/clients/check.ts [resources]
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { root, runChild } from "../../shared/harness";
import { backends, callClientsOf, generateBackend, generateClient } from "./generate";

const resources = Number(process.argv[2] ?? 2);
const tsc = join(root, "node_modules/typescript/lib/tsc.js");
const child = join(root, "src/suites/clients/clients.child.ts");

/** The backend packages a project must load once: a second copy shows up as a second `package.json` folder */
const copies = (files: string[]) => {
  const found: Record<string, Set<string>> = {};
  for (const file of files) {
    const match = file.match(/^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//);
    if (!match) continue;
    const name = match[2];
    if (!/^(@trpc\/|@orpc\/|@tanstack\/|hono$|elysia$)/.test(name)) continue;
    (found[name] ??= new Set()).add(match[1]);
  }
  return found;
};

let failed = false;
const fail = (message: string) => {
  failed = true;
  console.log(message);
};

for (const backend of backends) {
  const dir = join(root, ".generated/clients-check", `${backend}-${resources}`);
  generateBackend(dir, backend, resources);
  for (const lib of callClientsOf(backend)) {
    const project = generateClient(dir, lib, resources, true);
    const out = spawnSync(process.execPath, [tsc, "-p", project.dir, "--listFiles"], { encoding: "utf8" });
    const lines = `${out.stdout}${out.stderr}`.trim().split("\n");
    const errors = lines.filter((line) => line.includes("error TS"));
    const packages = copies(lines.filter((line) => line.startsWith("/")));
    const duplicated = Object.entries(packages).filter(([, folders]) => folders.size > 1);
    const loaded = Object.entries(packages)
      .map(([name, folders]) => `${name} x${folders.size}`)
      .join(", ");

    console.log(`${errors.length || duplicated.length ? "✖" : "✔"} ${lib}: types, one copy of ${loaded || "nothing"}`);
    if (errors.length) fail(lines.slice(0, 12).join("\n"));
    for (const [name, folders] of duplicated) fail(`  ${name} loaded from:\n    ${[...folders].join("\n    ")}`);

    try {
      const result = await runChild<{ checked: number }>(child, [lib, dir, "check"]);
      console.log(`✔ ${lib}: ${result.checked} calls returned the expected row`);
    } catch (error) {
      fail(`✖ ${lib}: ${error instanceof Error ? error.message : error}`);
    }
  }
}
process.exit(failed ? 1 : 0);
