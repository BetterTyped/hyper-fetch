/**
 * Generates a small project per library and type checks it, to prove the generated code is valid before timing it.
 *
 *   pnpm exec tsx src/suites/types/check.ts [resources]
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { root } from "../../shared/harness";
import { generate, typeLibs } from "./generate";

const resources = Number(process.argv[2] ?? 2);
let failed = false;
for (const lib of typeLibs) {
  const dir = join(root, ".generated/types-check", `${lib}-${resources}`);
  generate(dir, lib, resources);
  const out = spawnSync(process.execPath, [join(root, "node_modules/typescript/lib/tsc.js"), "-p", dir], {
    encoding: "utf8",
  });
  const errors = `${out.stdout}${out.stderr}`.trim();
  console.log(`${errors ? "✖" : "✔"} ${lib}`);
  if (errors) {
    failed = true;
    console.log(errors.split("\n").slice(0, 12).join("\n"));
  }
}
process.exit(failed ? 1 : 0);
