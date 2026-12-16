import * as fs from "fs-extra";
import * as path from "node:path";

import { loadDocument } from "./document/document";
import type { SchemaFormat } from "./document/document.types";
import { emitMocks } from "./emitters/mocks/mocks";
import { dereferenceDocument } from "./emitters/operations";
import { OpenapiRequestGenerator } from "./openapi/generator";
import type { Document } from "./openapi/openapi.types";

/** The files generated next to the SDK. The SDK is always generated, the other files import it. */
export type EmitOptions = {
  /** Writes `<name>.mocks.ts`: `mockData`, `mockErrors`, `createMocks` and `mocks` for the SDK's `$configure` */
  mocks?: boolean;
};

export type GenerateSdkOptions = {
  /** Names the files: `<name>.sdk.ts`, `<name>.mocks.ts` */
  name: string;
  /** A URL, or a path to a file relative to `cwd`. OpenAPI 3 or Swagger 2.0, in JSON or YAML. */
  source: string;
  /** The directory the files are written to, relative to `cwd` */
  output: string;
  /** The directory `source` and `output` are relative to */
  cwd: string;
  /** Headers sent when `source` is a URL */
  headers?: Record<string, string>;
  /** The `sha256-<base64>` hash the schema text must match. A mismatch throws and writes nothing. */
  integrity?: string;
  /** The files to generate next to the SDK. By default only the SDK is generated. */
  emit?: EmitOptions;
};

/** One generated file */
export type GeneratedFile = {
  /** What the file holds */
  emitter: "sdk" | "mocks";
  /** The absolute path of the file */
  path: string;
  /** False when the file already held the same code, so it was not written */
  changed: boolean;
};

export type GenerateSdkResult = {
  /** The absolute path of the SDK file */
  path: string;
  /** The format the schema was written in */
  format: SchemaFormat;
  /** False when the SDK file already held the same code, so it was not written */
  changed: boolean;
  /** The schema as it was read, as an OpenAPI 3 document. Swagger 2.0 is converted. */
  document: Document;
  /** Every generated file, the SDK first */
  files: GeneratedFile[];
};

/** Writes a file only when its code changed, and tells whether it did */
const writeIfChanged = async (filePath: string, code: string) => {
  const changed = !fs.existsSync(filePath) || fs.readFileSync(filePath, "utf8") !== code;
  if (changed) {
    await fs.mkdirp(path.dirname(filePath));
    await fs.writeFile(filePath, code);
  }
  return changed;
};

/**
 * Generates the SDK file of a schema, and the files `emit` asks for next to it. A file is written only when its code
 * changed, so watchers and bundlers are not woken for nothing. Every file is generated before any is written, so a
 * schema that fails leaves the files on disk as they were.
 */
export const generateSdk = async ({
  name,
  source,
  output,
  cwd,
  headers,
  integrity,
  emit = {},
}: GenerateSdkOptions): Promise<GenerateSdkResult> => {
  const { format, document } = await loadDocument({ source, cwd, headers, integrity });
  const directory = path.resolve(cwd, output);
  const sdkImport = `./${name}.sdk`;

  const codes: { emitter: GeneratedFile["emitter"]; path: string; code: string }[] = [
    {
      emitter: "sdk",
      path: path.join(directory, `${name}.sdk.ts`),
      // The generator adds `$id`s to the schemas it reads, the copy keeps `document` as it was read
      code: await new OpenapiRequestGenerator(structuredClone(document)).generateSource(),
    },
  ];

  if (emit.mocks) {
    const dereferenced = await dereferenceDocument(document);
    codes.push({
      emitter: "mocks",
      path: path.join(directory, `${name}.mocks.ts`),
      code: await emitMocks({ document: dereferenced, sdkImport }),
    });
  }

  const files: GeneratedFile[] = [];
  // One after another, so the files are written in a stable order
  for (const file of codes) {
    // eslint-disable-next-line no-await-in-loop
    files.push({ emitter: file.emitter, path: file.path, changed: await writeIfChanged(file.path, file.code) });
  }

  const [sdk] = files;
  return { path: sdk.path, format, changed: sdk.changed, files, document };
};
