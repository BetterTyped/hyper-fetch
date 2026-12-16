#!/usr/bin/env node
// Writes registry/index.json from the manifests next to it, sorted by name. With --check it writes nothing and
// fails when the committed index is stale. `hyper-fetch add` reads the index for its prompt, the docs list it.
//
//   node registry/scripts/build-index.mjs
//   node registry/scripts/build-index.mjs --check

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexFile = join(folder, "index.json");

const entries = readdirSync(folder)
  .filter((file) => file.endsWith(".json") && file !== "index.json")
  .map((file) => JSON.parse(readFileSync(join(folder, file), "utf8")))
  .map(({ name, title, description, homepage, source }) => ({
    name,
    title,
    description,
    homepage,
    version: source.version,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const index = `${JSON.stringify({ entries }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (readFileSync(indexFile, "utf8") !== index) {
    console.error("registry/index.json is stale. Run: node registry/scripts/build-index.mjs");
    process.exit(1);
  }
  console.log(`registry/index.json lists all ${entries.length} entries.`);
} else {
  writeFileSync(indexFile, index);
  console.log(`Wrote registry/index.json with ${entries.length} entries.`);
}
