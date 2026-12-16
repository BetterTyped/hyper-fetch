import { input, confirm } from "@inquirer/prompts";
import { readDocument } from "codegen/document/document";
import { generateDatabase } from "codegen/generate-database";
import { generateSdk } from "codegen/generate-sdk";
import { OpenapiRequestGenerator } from "codegen/openapi/generator";
import { describeDocument } from "codegen/readers/postgrest/postgrest.reader";
import { describeServer } from "codegen/readers/trailbase/trailbase.reader";
/* eslint-disable no-param-reassign */
import { Command } from "commander";
import type { DatabaseEntry } from "config/hyper-fetch-config";
import { findConfigFile, loadConfigFile } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as path from "node:path";
import { preFlightGenerate } from "preflights/preflight-generate";
import { getSdkFilePath } from "utils/get-sdk-file-path";
import { handleError } from "utils/handle-error";
import { logger } from "utils/logger";
import { showHelp } from "utils/show-help";
import { spinner } from "utils/spinner";
import { z } from "zod";

export const generateOptionsSchema = z.object({
  template: z
    .enum(["openapi", "swagger"])
    .optional()
    .describe("Kept for compatibility, the format is read from the schema"),
  url: z.string().describe("The URL or file to generate the schema from, OpenAPI 3 or Swagger 2.0, JSON or YAML"),
  fileName: z.string().describe("The output file for the SDK."),
  cwd: z.string().describe("The working directory. defaults to the current directory."),
  overwrite: z.boolean().optional().describe("Overwrite existing files."),
});

/** What a database entry reads, without credentials, for the spinner */
const describeEntry = (entry: DatabaseEntry) => {
  switch (entry.reader) {
    case "postgres": {
      return `schema "${entry.schema}"`;
    }
    case "postgrest": {
      return describeDocument(entry.source);
    }
    default: {
      return `the record APIs of ${describeServer(entry.source)}`;
    }
  }
};

/** Generates the types and collections of a database entry, and lists the tables that got no collection */
const generateDatabaseEntry = async (entry: DatabaseEntry, cwd: string) => {
  const entrySpinner = spinner(`Reading ${describeEntry(entry)} for ${entry.name}...`).start();
  try {
    const result = await generateDatabase({ ...entry, cwd });
    const files = result.files.map(
      (file) => `${path.relative(cwd, file.path)} ${file.changed ? "written" : "unchanged"}`,
    );
    entrySpinner.succeed(files.join(", "));
    result.unread.forEach(({ table, reason }) => logger.warn(`  ${table}: not read, ${reason}`));
    result.skipped.forEach(({ table, reason }) => logger.warn(`  ${table}: no collection, ${reason}`));
  } catch (error) {
    entrySpinner.fail(`${entry.name} could not be generated`);
    throw error;
  }
};

/** Generates every SDK of a config file, relative to the file's directory */
const generateFromConfig = async (configFile: string) => {
  const { sdks } = await loadConfigFile(configFile);
  const cwd = path.dirname(configFile);

  // One after another, so the output follows the order of the config
  for (const sdk of sdks) {
    if (sdk.reader === "postgres" || sdk.reader === "postgrest" || sdk.reader === "trailbase") {
      // eslint-disable-next-line no-await-in-loop
      await generateDatabaseEntry(sdk, cwd);
      continue;
    }
    const sdkSpinner = spinner(`Generating ${sdk.name}.sdk.ts from ${sdk.source}...`).start();
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await generateSdk({ ...sdk, cwd });
      sdkSpinner.succeed(
        result.files
          .map((file) => `${path.relative(cwd, file.path)} ${file.changed ? "written" : "unchanged"}`)
          .join(", "),
      );
      result.skipped.forEach((reason) => logger.warn(`  ${reason}`));
    } catch (error) {
      sdkSpinner.fail(`${sdk.name}.sdk.ts could not be generated from ${sdk.source}`);
      throw error;
    }
  }
};

export const generate = new Command()
  .name("Generate")
  .description(
    "Generate SDK from a schema, url or service. Without options, generates every SDK of hyper-fetch.config.ts",
  )
  .option("-t, --template <template>", "Kept for compatibility, the format is read from the schema")
  .option("-u, --url <url>", "The URL or file to generate the schema from, OpenAPI 3 or Swagger 2.0, JSON or YAML")
  .option("-f, --fileName <fileName>", "The output file for the SDK.")
  .option("-o, --overwrite", "overwrite existing files.")
  .option("-c, --cwd <cwd>", "the working directory. defaults to the current directory.", process.cwd())
  // Built-in help is off, the action renders help from the options schema
  .helpOption(false)
  .option("-h, --help", "display help for command")
  .action(async (opts: z.infer<typeof generateOptionsSchema>) => {
    try {
      const help = process.argv.includes("--help") || process.argv.includes("-h");

      if (help) {
        return showHelp(generateOptionsSchema);
      }
      // Without options, the SDKs of the config file are generated, without prompts
      const configFile = !opts.template && !opts.url && !opts.fileName ? findConfigFile(opts.cwd) : undefined;
      if (configFile) {
        await generateFromConfig(configFile);
        return process.exit(0);
      }

      const { config } = await preFlightGenerate(opts);

      if (!opts.url) {
        opts.url = await input({
          message: "Enter the URL to generate the schema from:",
          // The message of a zod error is the JSON of its issues, the prompt shows a readable one instead
          validate: (value) => z.url().safeParse(value).success || "Please enter a valid URL.",
        });
      }

      if (!opts.fileName) {
        opts.fileName = await input({
          message: "Enter the file name for the SDK:",
          default: "api.sdk.ts",
        });
      }

      const sdkFilePath = getSdkFilePath({ config, fileName: opts.fileName });
      const fileExists = fs.existsSync(sdkFilePath);
      if (opts.overwrite === undefined && fileExists) {
        opts.overwrite = await confirm({ message: "Overwrite existing files?" });
      }

      if (opts.overwrite === false && fileExists) {
        return logger.info(`File ${sdkFilePath} already exists. Use --overwrite to overwrite.`);
      }

      const options = generateOptionsSchema.parse(opts);

      const componentSpinner = spinner(`Writing ${options.fileName}...`).start();
      const schema = await OpenapiRequestGenerator.getSchemaFromUrl({ url: options.url, config });
      const { document } = readDocument(schema, options.url);
      const generator = new OpenapiRequestGenerator(document);
      await generator.generateFile({ fileName: options.fileName, config });
      componentSpinner.succeed();
      return process.exit(0);
    } catch (error) {
      handleError(error);
    }
  });
