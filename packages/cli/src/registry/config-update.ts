import { CONFIG_FILE_NAMES, findConfigFile, loadConfigFile } from "config/hyper-fetch-config";
import type { ConfigEntry, SdkEntry } from "config/hyper-fetch-config";
import { isSchemaEntry } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import { createRequire } from "node:module";
import * as path from "node:path";

/** The config file of a project as `add` found it */
export type ProjectConfig =
  | { status: "missing"; file: string }
  | { status: "loaded"; file: string; sdks: ConfigEntry[] }
  | { status: "invalid"; file: string; reason: string };

/** What `add` did to the config file */
export type ConfigUpdate =
  | { status: "created"; file: string }
  | { status: "updated"; file: string }
  | { status: "unchanged"; file: string }
  | { status: "manual"; file: string; reason: string; snippet: string };

/** Reads the config file of `cwd`, if there is one. A file that does not load is reported, not thrown. */
export const readProjectConfig = async (cwd: string): Promise<ProjectConfig> => {
  const file = findConfigFile(cwd);
  if (!file) {
    return { status: "missing", file: path.join(cwd, CONFIG_FILE_NAMES[0]) };
  }
  try {
    const { sdks } = await loadConfigFile(file);
    return { status: "loaded", file, sdks };
  } catch (error) {
    // A broken config is the user's to fix, `add` prints the entries to paste instead of editing it
    return { status: "invalid", file, reason: error instanceof Error ? error.message : String(error) };
  }
};

/** A database or TrailBase entry has no integrity, it is read live */
const integrityOf = (entry: ConfigEntry) => (isSchemaEntry(entry) ? entry.integrity : undefined);

const isSameEntry = (a: ConfigEntry, b: ConfigEntry) => {
  return (
    isSchemaEntry(a) === isSchemaEntry(b) &&
    a.source === b.source &&
    integrityOf(a) === integrityOf(b) &&
    a.output === b.output
  );
};

/**
 * The entries the config does not hold yet. An entry whose name the config already uses for another source throws, so
 * `add` never replaces an SDK the user set up.
 */
export const getMissingEntries = (config: ProjectConfig, entries: SdkEntry[]): SdkEntry[] => {
  if (config.status !== "loaded") {
    return entries;
  }
  return entries.filter((entry) => {
    const existing = config.sdks.find((sdk) => sdk.name === entry.name);
    if (existing && !isSameEntry(existing, entry)) {
      throw new Error(
        `${path.basename(config.file)} already has an SDK named "${entry.name}" with another source or output. ` +
          "Remove or rename it, then run add again. Nothing was written.",
      );
    }
    return !existing;
  });
};

const formatEntry = (entry: SdkEntry, indent: string, unit: string) => {
  const fields = [
    ["name", entry.name],
    ["source", entry.source],
    ["integrity", entry.integrity],
    ["output", entry.output],
  ].filter((field): field is [string, string] => field[1] !== undefined);

  const lines = fields.map(([key, value]) => `${indent}${unit}${key}: ${JSON.stringify(value)},`);
  return [`${indent}{`, ...lines, `${indent}},`].join("\n");
};

/** The entries as they go into the `sdks` array, for the user to paste */
export const formatEntries = (entries: SdkEntry[], indent = "    ", unit = "  ") => {
  return entries.map((entry) => formatEntry(entry, indent, unit)).join("\n");
};

/** Whether `@hyper-fetch/cli` resolves from the project, so the config can import `defineConfig` from it */
const isCliInstalled = (cwd: string) => {
  try {
    createRequire(path.join(cwd, "package.json")).resolve("@hyper-fetch/cli/package.json");
    return true;
  } catch {
    // Run through npx: the config must not import a package the project does not have
    return false;
  }
};

const createConfigText = (cwd: string, entries: SdkEntry[]) => {
  const sdks = `  sdks: [\n${formatEntries(entries)}\n  ],`;
  if (isCliInstalled(cwd)) {
    return `import { defineConfig } from "@hyper-fetch/cli";\n\nexport default defineConfig({\n${sdks}\n});\n`;
  }
  return (
    "// Install @hyper-fetch/cli and wrap this object in its `defineConfig` to type it\n" +
    `export default {\n${sdks}\n};\n`
  );
};

/** The code with every string, template literal and comment replaced by spaces, so brackets in them are not counted */
const maskLiterals = (code: string) => {
  let masked = "";
  let index = 0;

  while (index < code.length) {
    const char = code[index];
    const next = code[index + 1];
    let end = index + 1;

    if (char === "/" && next === "/") {
      end = code.indexOf("\n", index);
      end = end === -1 ? code.length : end;
    } else if (char === "/" && next === "*") {
      // The file loaded before it is edited, so every block comment is closed
      end = code.indexOf("*/", index + 2) + 2;
    } else if (char === '"' || char === "'" || char === "`") {
      end = index + 1;
      while (end < code.length && code[end] !== char) {
        end += code[end] === "\\" ? 2 : 1;
      }
      end = Math.min(end + 1, code.length);
    } else {
      masked += char;
      index += 1;
      // eslint-disable-next-line no-continue
      continue;
    }

    masked += code.slice(index, end).replaceAll(/[^\n]/g, " ");
    index = end;
  }
  return masked;
};

/**
 * Inserts entries at the end of the one `sdks: [...]` array literal of a config file. Returns undefined when the file
 * has no such array, or more than one, so the caller falls back to printing the entries.
 */
const insertEntries = (code: string, entries: SdkEntry[]): string | undefined => {
  const masked = maskLiterals(code);
  const pattern = /(^|[{,\s])sdks\s*:\s*\[/g;
  if (masked.match(pattern)?.length !== 1) {
    return undefined;
  }

  // The character before `sdks` is never `[`, so the first `[` from the match is the array's
  const open = masked.indexOf("[", masked.search(pattern));
  // The file loaded before it is edited, so the array is closed
  let close = open + 1;
  for (let depth = 1; ; close += 1) {
    if (masked[close] === "[") {
      depth += 1;
    } else if (masked[close] === "]") {
      depth -= 1;
    }
    if (depth === 0) {
      break;
    }
  }

  let last = close - 1;
  while (last > open && /\s/.test(masked[last])) {
    last -= 1;
  }

  const lineStart = code.lastIndexOf("\n", open) + 1;
  const line = code.slice(lineStart, open);
  const baseIndent = line.slice(0, line.length - line.trimStart().length);
  const unit = baseIndent.includes("\t") ? "\t" : "  ";
  const needsComma = last !== open && masked[last] !== ",";
  const closesOnOwnLine = code.slice(last + 1, close).includes("\n");

  const inserted =
    `${needsComma ? "," : ""}\n${formatEntries(entries, baseIndent + unit, unit)}` +
    `${closesOnOwnLine ? "" : `\n${baseIndent}`}`;

  return code.slice(0, last + 1) + inserted + code.slice(last + 1);
};

/**
 * Writes entries into the config file, or creates it. An existing file is edited only when its `sdks` array is a plain
 * literal, and the edit is kept only when the file loads afterwards with exactly the added entries. Otherwise the file
 * is left as it was and the result holds the entries to paste.
 */
export const writeConfigEntries = async ({
  cwd,
  config,
  entries,
}: {
  cwd: string;
  config: ProjectConfig;
  entries: SdkEntry[];
}): Promise<ConfigUpdate> => {
  const { file } = config;
  const manual = (reason: string): ConfigUpdate => ({
    status: "manual",
    file,
    reason,
    snippet: formatEntries(entries),
  });

  if (entries.length === 0) {
    return { status: "unchanged", file };
  }
  if (config.status === "missing") {
    await fs.writeFile(file, createConfigText(cwd, entries));
    return { status: "created", file };
  }
  if (config.status === "invalid") {
    return manual(config.reason);
  }

  const original = fs.readFileSync(file, "utf8");
  const updated = insertEntries(original, entries);
  if (!updated) {
    return manual("Its `sdks` is not a single array literal, so it was not edited.");
  }

  await fs.writeFile(file, updated);
  const reloaded = await readProjectConfig(cwd);
  const expected = [...config.sdks, ...entries];
  const matches =
    reloaded.status === "loaded" &&
    reloaded.sdks.length === expected.length &&
    reloaded.sdks.every((sdk, index) => sdk.name === expected[index].name && isSameEntry(sdk, expected[index]));

  if (!matches) {
    await fs.writeFile(file, original);
    return manual("Adding the entries did not give the expected config, so the file was left as it was.");
  }
  return { status: "updated", file };
};
