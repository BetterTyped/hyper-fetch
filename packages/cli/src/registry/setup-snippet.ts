import type { RegistryAuth, RegistryManifest } from "./manifest";

const toCamelCase = (name: string) => name.replaceAll(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());

const toEnvName = (name: string) => name.replaceAll("-", "_").toUpperCase();

const getAuthHeader = (auth: RegistryAuth, env: string) => {
  if (auth === "bearer") {
    return `Authorization: \`Bearer \${process.env.${env}_TOKEN}\``;
  }
  if (auth === "basic") {
    return `Authorization: \`Basic \${btoa(\`\${process.env.${env}_USERNAME}:\${process.env.${env}_PASSWORD}\`)}\``;
  }
  if (typeof auth === "object") {
    return `${JSON.stringify(auth.header)}: process.env.${env}_API_KEY ?? ""`;
  }
  // `none`: the API needs no auth header
  return null;
};

/**
 * The code that sets up a client and the SDK of a registry entry, for a file next to the generated one. The base URL and
 * auth come from the manifest's `client`, and the user's own code owns them from then on.
 */
export const getSetupSnippet = (manifest: RegistryManifest) => {
  const variable = toCamelCase(manifest.name);
  const header = getAuthHeader(manifest.client.auth, toEnvName(manifest.name));
  const client = `createClient({ url: ${JSON.stringify(manifest.client.url)} })`;

  const authCode = header
    ? [
        "",
        `${variable}Client.onAuth((request) =>`,
        "  request.setHeaders({",
        "    ...request.headers,",
        `    ${header},`,
        "  }),",
        ");",
      ]
    : [];

  return [
    `import { createClient } from "@hyper-fetch/core";`,
    `import { createSdk } from "./${manifest.name}.sdk";`,
    "",
    `export const ${variable}Client = ${client};`,
    ...authCode,
    "",
    `export const ${variable} = createSdk(${variable}Client);`,
  ].join("\n");
};
