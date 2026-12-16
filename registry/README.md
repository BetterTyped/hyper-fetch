# Registry

The SDK registry that `hyper-fetch add` reads. Each `<name>.json` is a manifest: where one public API publishes its
OpenAPI document, pinned to one exact copy by its hash, and how to set up a client for it. The registry holds no
generated code. `add` downloads the pinned document and runs the user's own generator. See
[ADR 0006](../docs/adr/0006-sdk-registry.md).

jsDelivr serves this folder from GitHub. A CLI release reads the folder at its own tag `v<version>`, and
`--registry latest` reads `main`.

## Add an entry

Only APIs whose owner publishes the OpenAPI or Swagger document. Never write or maintain a document for someone
else's API.

1. Find the document in the owner's repository and pin it to a commit or a release asset, never a branch:
   `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/<path>` or
   `https://github.com/<owner>/<repo>/releases/download/<tag>/<file>`.
2. Hash it:

   ```bash
   curl -sL "<url>" | openssl dgst -sha256 -binary | base64
   ```

3. Write `registry/<name>.json`. Name the API in plain words, with no logos or branding:

   ```json
   {
     "name": "billing",
     "title": "Billing API",
     "description": "Invoices and payments of the billing service.",
     "homepage": "https://example.com/docs/billing",
     "source": {
       "url": "https://raw.githubusercontent.com/example/billing/<commit>/openapi.json",
       "integrity": "sha256-<hash>",
       "version": "2.4.0"
     },
     "client": { "url": "https://billing.example.com", "auth": "bearer" }
   }
   ```

   `client.auth` is `bearer`, `basic`, `none`, or `{ "header": "<name>" }` for an API key header. `client` only feeds
   the setup snippet `add` prints.

4. Rebuild the index and try the entry from this folder:

   ```bash
   node registry/scripts/build-index.mjs
   pnpm --filter @hyper-fetch/cli build
   node packages/cli/dist/cli.js add <name> --yes --registry ./registry --cwd <scratch project>
   ```

The `packages/cli` specs check every manifest, its immutable URL and the index.
