import { checkbox, confirm } from "@inquirer/prompts";
import { loadDocument } from "codegen/document/document";
import { generateSdk } from "codegen/generate-sdk";
import { isUrl } from "codegen/openapi/utils";
import { Command } from "commander";
import type { SdkEntry } from "config/hyper-fetch-config";
import * as path from "node:path";
import { getMissingEntries, readProjectConfig, writeConfigEntries } from "registry/config-update";
import type { ConfigUpdate, ProjectConfig } from "registry/config-update";
import type { RegistryManifest } from "registry/manifest";
import {
  describeRegistryLocation,
  readRegistryIndex,
  resolveManifests,
  resolveRegistryLocation,
} from "registry/registry";
import type { RegistryLocation } from "registry/registry";
import { getSetupSnippet } from "registry/setup-snippet";
import { handleError } from "utils/handle-error";
import { highlighter } from "utils/highlighter";
import { logger } from "utils/logger";
import { showHelp } from "utils/show-help";
import { spinner } from "utils/spinner";
import { z } from "zod";

/** The folder SDKs go to when neither `--output` nor the config names one */
const DEFAULT_OUTPUT = "src/api";

export const addOptionsSchema = z.object({
  names: z.array(z.string()).optional().describe("Registry names or manifest URLs. Asked when none are given"),
  output: z
    .string()
    .optional()
    .describe(`The folder the SDKs are written to. Defaults to the one the config uses, or ${DEFAULT_OUTPUT}`),
  registry: z
    .string()
    .optional()
    .describe("`latest`, a registry URL or a local folder. Defaults to the registry of this CLI version"),
  yes: z.boolean().optional().describe("Skip the confirmation prompt"),
  cwd: z.string().describe("The working directory. Defaults to the current directory"),
});

type AddOptions = z.infer<typeof addOptionsSchema>;

const promptForNames = async (location: RegistryLocation) => {
  const { entries } = await readRegistryIndex(location);
  return checkbox({
    message: "Which SDKs would you like to add?",
    choices: entries.map((entry) => ({
      name: `${entry.title} (${entry.name})`,
      value: entry.name,
      description: entry.description,
    })),
  });
};

/** The `--output` folder, else the one every SDK of the config shares, else `src/api` */
const getOutput = (output: string | undefined, config: ProjectConfig) => {
  if (output) {
    return output;
  }
  const outputs = new Set(config.status === "loaded" ? config.sdks.map((sdk) => sdk.output) : []);
  return outputs.size === 1 ? [...outputs][0] : DEFAULT_OUTPUT;
};

/** Downloads every document and checks it against its pinned hash and format, before anything is written */
const checkSources = async (manifests: RegistryManifest[], cwd: string) => {
  // One after another, so the spinners follow the order of the names
  for (const manifest of manifests) {
    const checkSpinner = spinner(`Downloading ${manifest.title} ${manifest.source.version}...`).start();
    try {
      // eslint-disable-next-line no-await-in-loop
      await loadDocument({ source: manifest.source.url, integrity: manifest.source.integrity, cwd });
      checkSpinner.succeed(`${manifest.title} ${manifest.source.version} matches its integrity hash`);
    } catch (error) {
      checkSpinner.fail(`${manifest.title} could not be checked`);
      throw error;
    }
  }
};

const reportConfigUpdate = (update: ConfigUpdate, cwd: string) => {
  const file = path.relative(cwd, update.file);
  if (update.status === "created") {
    logger.success(`Created ${highlighter.info(file)}`);
  } else if (update.status === "updated") {
    logger.success(`Added the SDKs to ${highlighter.info(file)}`);
  } else if (update.status === "unchanged") {
    logger.info(`${highlighter.info(file)} already lists these SDKs`);
  } else if (update.status === "manual") {
    logger.warn(`${highlighter.info(file)} was not edited. ${update.reason}`);
    logger.warn(`Add these entries to its ${highlighter.info("sdks")} array:`);
    logger.break();
    // eslint-disable-next-line no-console
    console.log(update.snippet);
    logger.break();
  }
};

const generateEntries = async (entries: SdkEntry[], cwd: string) => {
  for (const entry of entries) {
    const sdkSpinner = spinner(`Generating ${entry.name}.sdk.ts...`).start();
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await generateSdk({ ...entry, cwd });
      sdkSpinner.succeed(`${path.relative(cwd, result.path)} ${result.changed ? "written" : "unchanged"}`);
    } catch (error) {
      sdkSpinner.fail(`${entry.name}.sdk.ts could not be generated`);
      throw error;
    }
  }
};

const printSetupSnippets = (manifests: RegistryManifest[], output: string) => {
  manifests.forEach((manifest) => {
    logger.break();
    logger.info(`Set up ${manifest.title} in ${highlighter.info(`${output}/${manifest.name}.client.ts`)}:`);
    logger.break();
    // eslint-disable-next-line no-console
    console.log(getSetupSnippet(manifest));
  });
  logger.break();
  logger.info(`Docs of each API: ${manifests.map((manifest) => manifest.homepage).join(", ")}`);
};

const runAdd = async (options: AddOptions) => {
  const { cwd } = options;
  const location = resolveRegistryLocation({ registry: options.registry, cwd });

  const names = options.names?.length ? options.names : await promptForNames(location);
  if (names.length === 0) {
    logger.warn("No SDKs selected. Exiting.");
    return;
  }

  names
    .filter((name) => isUrl(name))
    .forEach((name) => logger.info(`Reading a manifest from ${highlighter.info(new URL(name).host)}`));
  const manifests = await resolveManifests({ names, location });

  const config = await readProjectConfig(cwd);
  const output = getOutput(options.output, config);
  const entries: SdkEntry[] = manifests.map((manifest) => ({
    name: manifest.name,
    source: manifest.source.url,
    integrity: manifest.source.integrity,
    output,
  }));
  const missing = getMissingEntries(config, entries);

  if (!options.yes) {
    const list = manifests.map((manifest) => `  - ${manifest.title} ${manifest.source.version} (${manifest.name})`);
    const proceed = await confirm({
      message: `Add these SDKs from ${describeRegistryLocation(location)} to ${output}?\n${list.join("\n")}\n`,
    });
    if (!proceed) {
      return;
    }
  }

  await checkSources(manifests, cwd);
  reportConfigUpdate(await writeConfigEntries({ cwd, config, entries: missing }), cwd);
  await generateEntries(entries, cwd);
  printSetupSnippets(manifests, output);
};

export const add = new Command()
  .name("Add")
  .description("Add an SDK from the registry: pins its schema in hyper-fetch.config.ts and generates it")
  .argument("[names...]", "registry names or manifest URLs")
  .option("-o, --output <output>", "the folder the SDKs are written to")
  .option("-r, --registry <registry>", "`latest`, a registry URL or a local folder")
  .option("-y, --yes", "skip the confirmation prompt", false)
  .option("-c, --cwd <cwd>", "the working directory. defaults to the current directory.", process.cwd())
  // Built-in help is off, the action renders help from the options schema
  .helpOption(false)
  .option("-h, --help", "display help for command")
  .action(async (names: string[], opts: Omit<AddOptions, "names">) => {
    try {
      const help = process.argv.includes("--help") || process.argv.includes("-h");
      if (help) {
        return showHelp(addOptionsSchema);
      }

      await runAdd(addOptionsSchema.parse({ ...opts, names }));
    } catch (error) {
      handleError(error);
    }
  });
