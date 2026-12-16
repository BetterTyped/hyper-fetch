import * as fs from "fs-extra";
import * as path from "node:path";

import { loadDocument } from "./document/document";
import type { SchemaFormat } from "./document/document.types";
import type { ResourceCollectionsConfig } from "./emitters/collections/collections";
import { emitCollections } from "./emitters/collections/collections";
import { emitMocks } from "./emitters/mocks/mocks";
import { dereferenceDocument } from "./emitters/operations";
import { OpenapiRequestGenerator } from "./openapi/generator";
import type { Document } from "./openapi/openapi.types";

/** The files generated next to the SDK. The SDK is always generated, the other files import it. */
export type EmitOptions = {
  /** Writes `<name>.mocks.ts`: `mockData`, `mockErrors`, `createMocks` and `mocks` for the SDK's `$configure` */
  mocks?: boolean;
  /**
   * Writes `<name>.db.ts`: `createCollections(sdk)`, a `@hyper-fetch/db` collection for every resource, and
   * `<name>.schemas.ts` with the schemas that validate their rows unless `collections.validate` is false
   */
  collections?: boolean;
};

export type GenerateSdkOptions = {
  /** Names the files: `<name>.sdk.ts`, `<name>.mocks.ts`, `<name>.db.ts`, `<name>.schemas.ts` */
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
  /** Whether the collections of `<name>.db.ts` validate rows, and what the schema does not tell about each */
  collections?: ResourceCollectionsConfig;
};

/** One generated file */
export type GeneratedFile = {
  /** What the file holds */
  emitter: "sdk" | "mocks" | "collections" | "schemas";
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
  /** Resources and lists that got no collection, with the reason, one line each */
  skipped: string[];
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
  collections,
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

  const skipped: string[] = [];
  const dereferenced = emit.mocks || emit.collections ? await dereferenceDocument(document) : document;
  if (emit.mocks) {
    codes.push({
      emitter: "mocks",
      path: path.join(directory, `${name}.mocks.ts`),
      code: await emitMocks({ document: dereferenced, sdkImport }),
    });
  }
  if (emit.collections) {
    const result = await emitCollections({
      document: dereferenced,
      sdkImport,
      schemasImport: `./${name}.schemas`,
      collections,
    });
    skipped.push(...result.skipped);
    codes.push({ emitter: "collections", path: path.join(directory, `${name}.db.ts`), code: result.code });
    if (result.schemas) {
      codes.push({ emitter: "schemas", path: path.join(directory, `${name}.schemas.ts`), code: result.schemas });
    }
  }

  const files: GeneratedFile[] = [];
  // One after another, so the files are written in a stable order
  for (const file of codes) {
    // eslint-disable-next-line no-await-in-loop
    files.push({ emitter: file.emitter, path: file.path, changed: await writeIfChanged(file.path, file.code) });
  }

  const [sdk] = files;
  return { path: sdk.path, format, changed: sdk.changed, files, skipped, document };
};
