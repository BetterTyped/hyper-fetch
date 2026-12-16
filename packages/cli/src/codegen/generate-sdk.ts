import * as fs from "fs-extra";
import * as path from "node:path";

import { loadDocument } from "./document/document";
import type { SchemaFormat } from "./document/document.types";
import { OpenapiRequestGenerator } from "./openapi/generator";

export type GenerateSdkOptions = {
  /** Names the file: `<name>.sdk.ts` */
  name: string;
  /** A URL, or a path to a file relative to `cwd`. OpenAPI 3 or Swagger 2.0, in JSON or YAML. */
  source: string;
  /** The directory the file is written to, relative to `cwd` */
  output: string;
  /** The directory `source` and `output` are relative to */
  cwd: string;
  /** Headers sent when `source` is a URL */
  headers?: Record<string, string>;
  /** The `sha256-<base64>` hash the schema text must match. A mismatch throws and writes nothing. */
  integrity?: string;
};

export type GenerateSdkResult = {
  /** The absolute path of the SDK file */
  path: string;
  /** The format the schema was written in */
  format: SchemaFormat;
  /** False when the file already held the same code, so it was not written */
  changed: boolean;
};

/**
 * Generates one SDK file from a schema. The file is written only when its code changed, so watchers and bundlers are
 * not woken for nothing.
 */
export const generateSdk = async ({
  name,
  source,
  output,
  cwd,
  headers,
  integrity,
}: GenerateSdkOptions): Promise<GenerateSdkResult> => {
  const { format, document } = await loadDocument({ source, cwd, headers, integrity });
  const code = await new OpenapiRequestGenerator(document).generateSource();
  const filePath = path.resolve(cwd, output, `${name}.sdk.ts`);

  const changed = !fs.existsSync(filePath) || fs.readFileSync(filePath, "utf8") !== code;
  if (changed) {
    await fs.mkdirp(path.dirname(filePath));
    await fs.writeFile(filePath, code);
  }

  return { path: filePath, format, changed };
};
