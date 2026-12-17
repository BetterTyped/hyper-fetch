import { hyperFetch } from "@hyper-fetch/plugin-vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Writes src/api/petstore.sdk.ts from openapi.yaml when Vite starts, and again on every save of the schema
  plugins: [hyperFetch(), react()],
});
