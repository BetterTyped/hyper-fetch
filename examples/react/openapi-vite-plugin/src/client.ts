import { createClient } from "@hyper-fetch/core";

// Written by the Vite plugin from openapi.yaml. Never edit it by hand, edit the schema.
import { createSdk } from "./api/petstore.sdk";

export const client = createClient({
  url: "https://petstore3.swagger.io/api/v3",
});

export const sdk = createSdk(client, {
  // OpenAPI paths are used as written (`/pet/findByStatus`), so keep the camelCase segments.
  camelCaseToKebabCase: false,
});
