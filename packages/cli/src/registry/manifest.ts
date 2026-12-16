import { z } from "zod";

import { INTEGRITY_PATTERN } from "./integrity";

const nameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and `-`, it names the SDK file")
  .describe("Names the entry and the SDK file `<name>.sdk.ts`");

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https, or http on this machine for a registry under development */
const isSecureUrl = (value: string) => {
  if (!URL.canParse(value)) {
    return false;
  }
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" || (protocol === "http:" && LOOPBACK_HOSTS.has(hostname));
};

const authSchema = z
  .union([z.enum(["none", "bearer", "basic"]), z.object({ header: z.string().min(1) })])
  .describe("How the API authenticates: `none`, `bearer`, `basic`, or `{ header }` for an API key header");

/**
 * A registry manifest: where an API's document is, pinned by hash, and how to set up a client for it. It never holds
 * generated code, `add` runs the user's own generator.
 */
export const registryManifestSchema = z.object({
  name: nameSchema,
  title: z.string().min(1).describe("The API's name in plain words"),
  description: z.string().min(1).describe("One sentence on what the API does"),
  homepage: z.url().describe("The API's reference documentation"),
  source: z.object({
    url: z
      .url()
      .refine(isSecureUrl, "Use an https URL")
      .describe("An immutable copy of the document: a commit, a tag or a release asset, never a branch"),
    integrity: z.string().regex(INTEGRITY_PATTERN, "Use `sha256-` followed by the base64 hash"),
    version: z.string().min(1).describe("The document's version, as its owner names it"),
  }),
  client: z
    .object({
      url: z.url().describe("The base URL the setup snippet passes to `createClient`"),
      auth: authSchema,
    })
    .describe("Used only for the setup snippet. The user's client owns the base URL and auth."),
});

/** One line of `index.json`, what the prompt and the docs list */
export const registryIndexEntrySchema = registryManifestSchema
  .pick({ name: true, title: true, description: true, homepage: true })
  .extend({ version: z.string().min(1) });

/** `registry/index.json`: every entry of the registry, sorted by name */
export const registryIndexSchema = z.object({
  entries: z.array(registryIndexEntrySchema),
});

export type RegistryManifest = z.infer<typeof registryManifestSchema>;
export type RegistryIndexEntry = z.infer<typeof registryIndexEntrySchema>;
export type RegistryIndex = z.infer<typeof registryIndexSchema>;
export type RegistryAuth = RegistryManifest["client"]["auth"];
