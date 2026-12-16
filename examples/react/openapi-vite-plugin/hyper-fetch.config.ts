import { defineConfig } from "@hyper-fetch/cli";

export default defineConfig({
  sdks: [{ name: "petstore", source: "./openapi.yaml", output: "src/api" }],
});
