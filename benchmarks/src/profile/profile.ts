/**
 * Profiles one HyperFetch scenario with the V8 CPU profiler and prints where the time goes: by function and by
 * source file. The `.cpuprofile` stays in `.generated/profiles` and opens in Chrome DevTools or VS Code.
 *
 *   pnpm exec tsx src/profile/profile.ts send
 *   pnpm exec tsx src/profile/profile.ts dedup 40     # top 40 functions
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { root } from "../shared/harness";
import { type Profile, printProfile } from "./summary";

const [scenario = "send", topArg = "25"] = process.argv.slice(2);
const dir = join(root, ".generated/profiles", scenario.replace(/[^a-z0-9.-]/gi, "_"));
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const child = spawnSync(
  process.execPath,
  ["--cpu-prof", "--cpu-prof-dir", dir, "--import", "tsx", join(root, "src/profile/scenarios.ts"), scenario],
  {
    cwd: root,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, NODE_ENV: "production" },
  },
);
if (child.status !== 0) process.exit(child.status ?? 1);

const file = readdirSync(dir).find((name) => name.endsWith(".cpuprofile"));
if (!file) throw new Error("No profile written");
const profile = JSON.parse(readFileSync(join(dir, file), "utf8")) as Profile;

printProfile(profile, Number(topArg));
console.log(`\nProfile: ${join(dir, file)}`);
