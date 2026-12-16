#!/usr/bin/env node
// Adds every registry entry to a scratch project with the built CLI, the way a user runs `hyper-fetch add`, then
// type-checks the generated SDK and the printed setup snippet against the built @hyper-fetch/core. Needs network
// access for the documents, and `pnpm --filter @hyper-fetch/core --filter @hyper-fetch/cli build` first.
//
//   node registry/scripts/check-entries.mjs            every entry
//   node registry/scripts/check-entries.mjs github     some entries

import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const registry = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(registry, "..");
const cli = join(root, "packages/cli/dist/cli.js");
const tsgo = join(root, "node_modules/.bin/tsgo");
// Inside the repository, so the project resolves @hyper-fetch/core and @types/node from the root node_modules
const scratch = join(root, "node_modules/.cache/registry-check");

const names = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(registry)
      .filter((file) => file.endsWith(".json") && file !== "index.json")
      .map((file) => file.replace(/\.json$/, ""));

const tsconfig = {
  compilerOptions: {
    strict: true,
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2022", "DOM"],
    types: ["node"],
    skipLibCheck: true,
    noEmit: true,
  },
  include: ["src"],
};

/** The code `add` prints after `Set up <title> in <file>:`, up to the next log line */
const readSnippet = (stdout) => {
  const lines = stdout.split("\n");
  const start = lines.findIndex((line) => line.includes("Set up ") && line.trimEnd().endsWith(".client.ts:"));
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^[ℹ✔⚠✖] /.test(line));
  return `${rest
    .slice(0, end === -1 ? undefined : end)
    .join("\n")
    .trim()}\n`;
};

const check = (name) => {
  const project = join(scratch, name);
  rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: `registry-check-${name}`, private: true }));
  writeFileSync(join(project, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));

  const started = Date.now();
  const add = spawnSync(process.execPath, [cli, "add", name, "--yes", "--registry", registry, "--cwd", project], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (add.status !== 0) {
    return { name, ok: false, reason: `add failed:\n${add.stdout}${add.stderr}` };
  }

  const snippet = readSnippet(add.stdout);
  if (!snippet) {
    return { name, ok: false, reason: `add printed no setup snippet:\n${add.stdout}` };
  }
  writeFileSync(join(project, "src/api", `${name}.client.ts`), snippet);

  const sdkSize = statSync(join(project, "src/api", `${name}.sdk.ts`)).size;
  const typecheck = spawnSync(tsgo, ["-p", join(project, "tsconfig.json")], { encoding: "utf8" });
  if (typecheck.status !== 0) {
    const errors = `${typecheck.stdout}${typecheck.stderr}`.split("\n");
    return {
      name,
      ok: false,
      reason: `type errors (${errors.filter((line) => line.includes("error TS")).length}):\n${errors.slice(0, 30).join("\n")}`,
    };
  }

  return {
    name,
    ok: true,
    reason: `${(sdkSize / 1024).toFixed(0)} KB SDK, ${((Date.now() - started) / 1000).toFixed(1)}s`,
  };
};

const results = names.map((name) => {
  const result = check(name);
  console.log(`${result.ok ? "✔" : "✖"} ${name}: ${result.reason}`);
  return result;
});

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} entries generate and type-check.`);
process.exit(failed.length ? 1 : 0);
