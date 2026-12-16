import * as fs from "fs-extra";
import { createJiti } from "jiti";
import * as path from "node:path";
import { z } from "zod";

import { INTEGRITY_PATTERN } from "../registry/integrity";

const sdkEntrySchema = z.object({
  name: z
    .string()
    .regex(/^[\w.-]+$/, "Use letters, digits, `.`, `_` and `-`, it names the file")
    .describe("Names the file: `<name>.sdk.ts`"),
  source: z
    .string()
    .min(1)
    .describe("A URL, or a path relative to the config file. OpenAPI 3 or Swagger 2.0, JSON or YAML."),
  output: z.string().min(1).describe("The directory the SDK is written to, relative to the config file"),
  headers: z.record(z.string(), z.string()).optional().describe("Headers sent when `source` is a URL"),
  integrity: z
    .string()
    .regex(INTEGRITY_PATTERN, "Use `sha256-` followed by the base64 hash")
    .optional()
    .describe("The `sha256-<base64>` hash the schema must match, checked before every generation"),
  emit: z
    .object({
      mocks: z.boolean().optional().describe("Writes `<name>.mocks.ts` with a mock of every operation"),
    })
    .optional()
    .describe("The files to generate next to `<name>.sdk.ts`, which is always generated"),
});

const hyperFetchConfigSchema = z.object({
  sdks: z.array(sdkEntrySchema).min(1),
});

/** One SDK generated from one schema */
export type SdkEntry = z.infer<typeof sdkEntrySchema>;

/** The contents of `hyper-fetch.config.ts` */
export type HyperFetchConfig = z.infer<typeof hyperFetchConfigSchema>;

/**
 * Types the contents of `hyper-fetch.config.ts`, the SDKs `hyper-fetch generate` writes.
 *
 * @example
 * import { defineConfig } from "@hyper-fetch/cli";
 *
 * export default defineConfig({
 *   sdks: [{ name: "petstore", source: "./openapi.yaml", output: "src/api", emit: { mocks: true } }],
 * });
 */
export const defineConfig = (config: HyperFetchConfig): HyperFetchConfig => config;

/** File names of the config, in the order they are looked for */
export const CONFIG_FILE_NAMES = [
  "hyper-fetch.config.ts",
  "hyper-fetch.config.mts",
  "hyper-fetch.config.js",
  "hyper-fetch.config.mjs",
];

/** The path of the config file in `cwd`, or undefined when there is none */
export const findConfigFile = (cwd: string): string | undefined => {
  return CONFIG_FILE_NAMES.map((name) => path.join(cwd, name)).find((file) => fs.existsSync(file));
};

/**
 * Loads and checks a config file. TypeScript is transpiled on the fly, so the file needs no build step. Invalid content
 * throws an error that names the file and every problem in it.
 */
export const loadConfigFile = async (file: string): Promise<HyperFetchConfig> => {
  const jiti = createJiti(file, { moduleCache: false });
  // `jiti.import` hands `.mjs` files to Node, which caches them for the life of the process, so an edited file would
  // load stale. Evaluating the text reads every change.
  const module: unknown = await jiti.evalModule(fs.readFileSync(file, "utf8"), {
    filename: file,
    async: true,
    forceTranspile: true,
  });
  // ES modules come back with their default export on `default`, CommonJS ones as `module.exports`
  const exported = typeof module === "object" && module !== null && "default" in module ? module.default : module;
  const result = hyperFetchConfigSchema.safeParse(exported);

  if (!result.success) {
    throw new Error(`Invalid config in ${file}:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
};
