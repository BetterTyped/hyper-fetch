# OpenAPI Vite plugin

Generate a typed HyperFetch SDK from a local openapi.yaml with the @hyper-fetch/plugin-vite Vite plugin, regenerated
whenever the schema changes.

- [Read the walkthrough](https://hyperfetch.bettertyped.com/examples/integrations/openapi-vite-plugin)
- [Open in StackBlitz](https://stackblitz.com/github/BetterTyped/hyper-fetch/tree/main/examples/react/openapi-vite-plugin)
- [Open in CodeSandbox](https://codesandbox.io/s/github/BetterTyped/hyper-fetch/tree/main/examples/react/openapi-vite-plugin)

## Run it locally

```bash
npx tiged BetterTyped/hyper-fetch/examples/react/openapi-vite-plugin hyper-fetch-openapi-vite-plugin
cd hyper-fetch-openapi-vite-plugin
npm install
npm run dev
```

Edit `openapi.yaml` while the dev server runs: `src/api/petstore.sdk.ts` is written again and the editor shows the new
types.
