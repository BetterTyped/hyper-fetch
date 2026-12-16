import { getSetupSnippet } from "registry/setup-snippet";

import { createManifest } from "../shared/registry";

describe("Registry [ Setup snippet ]", () => {
  const snippet = (overrides: Parameters<typeof createManifest>[1]) =>
    getSetupSnippet(createManifest("https://registry.example.com", overrides));

  it("should name the client and the SDK after the entry, in camelCase", () => {
    const code = snippet({ name: "open-ai", client: { url: "https://api.openai.com/v1", auth: "none" } });

    expect(code).toBe(
      [
        'import { createClient } from "@hyper-fetch/core";',
        'import { createSdk } from "./open-ai.sdk";',
        "",
        'export const openAiClient = createClient({ url: "https://api.openai.com/v1" });',
        "",
        "export const openAi = createSdk(openAiClient);",
      ].join("\n"),
    );
  });

  it("should read a bearer token from the environment", () => {
    const code = snippet({ name: "open-ai", client: { url: "https://api.openai.com/v1", auth: "bearer" } });

    // eslint-disable-next-line no-template-curly-in-string
    expect(code).toContain("Authorization: `Bearer ${process.env.OPEN_AI_TOKEN}`");
    expect(code).toBe(
      [
        'import { createClient } from "@hyper-fetch/core";',
        'import { createSdk } from "./open-ai.sdk";',
        "",
        'export const openAiClient = createClient({ url: "https://api.openai.com/v1" });',
        "",
        "openAiClient.onAuth((request) =>",
        "  request.setHeaders({",
        "    ...request.headers,",
        // eslint-disable-next-line no-template-curly-in-string
        "    Authorization: `Bearer ${process.env.OPEN_AI_TOKEN}`,",
        "  }),",
        ");",
        "",
        "export const openAi = createSdk(openAiClient);",
      ].join("\n"),
    );
  });

  it("should encode basic credentials from the environment", () => {
    const code = snippet({ name: "store", client: { url: "https://store.example.com", auth: "basic" } });

    expect(code).toContain(
      // eslint-disable-next-line no-template-curly-in-string
      "Authorization: `Basic ${btoa(`${process.env.STORE_USERNAME}:${process.env.STORE_PASSWORD}`)}`",
    );
  });

  it("should send an API key header from the environment", () => {
    const code = snippet({
      name: "store",
      client: { url: "https://store.example.com", auth: { header: "X-Api-Key" } },
    });

    expect(code).toContain('    "X-Api-Key": process.env.STORE_API_KEY ?? "",');
  });
});
