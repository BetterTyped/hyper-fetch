import { diffApiModels } from "codegen/diff/diff";
import { formatDiffReport } from "codegen/diff/diff.format";
import { loadApiModel } from "codegen/model/model";
import { Command } from "commander";
import { handleError } from "utils/handle-error";
import { showHelp } from "utils/show-help";
import { z } from "zod";

const formatSchema = z
  .enum(["text", "md", "json"])
  .describe("text for the terminal, md for a pull request comment, json for scripts. Default text");
const failOnSchema = z
  .enum(["breaking"])
  .optional()
  .describe("Exit with code 1 when there is a breaking change, for CI. By default the exit code is 0");
const cwdSchema = z.string().describe("The directory paths are relative to. Defaults to the current directory");

export const diffOptionsSchema = z.object({
  old: z.string(),
  new: z.string(),
  format: formatSchema,
  failOn: failOnSchema,
  cwd: cwdSchema,
});

/** The flags as they are typed, for `--help` */
const diffHelpSchema = z.object({ format: formatSchema, "fail-on": failOnSchema, cwd: cwdSchema });

export const diff = new Command()
  .name("Diff")
  .description("Compare two versions of a schema by SDK path and report breaking and non-breaking changes")
  .argument("[old]", "The schema before the change, a URL or a path")
  .argument("[new]", "The schema after the change, a URL or a path")
  .option("--format <format>", "text, md or json", "text")
  .option("--fail-on <severity>", "Exit with code 1 on breaking changes")
  .option("-c, --cwd <cwd>", "the working directory. defaults to the current directory.", process.cwd())
  // Built-in help is off, the action renders help from the options schema
  .helpOption(false)
  .option("-h, --help", "display help for command")
  .action(async (oldSource: string | undefined, newSource: string | undefined, opts: Record<string, unknown>) => {
    try {
      if (opts.help) {
        // eslint-disable-next-line no-console
        console.log(
          "Usage: hyper-fetch diff <old> <new> [options]\n\n<old> and <new> are URLs or paths, JSON or YAML.",
        );
        return showHelp(diffHelpSchema);
      }
      if (!oldSource || !newSource) {
        throw new Error("Pass the schema before and after the change: hyper-fetch diff <old> <new>");
      }
      const options = diffOptionsSchema.parse({ ...opts, old: oldSource, new: newSource });

      const [before, after] = await Promise.all([
        loadApiModel({ source: options.old, cwd: options.cwd }),
        loadApiModel({ source: options.new, cwd: options.cwd }),
      ]);
      const report = diffApiModels(before, after);

      // The report goes to stdout as it is, so `--format json > report.json` is valid JSON
      // eslint-disable-next-line no-console
      console.log(formatDiffReport(report, options.format));
      return process.exit(options.failOn === "breaking" && report.breaking.length > 0 ? 1 : 0);
    } catch (error) {
      handleError(error);
    }
  });
