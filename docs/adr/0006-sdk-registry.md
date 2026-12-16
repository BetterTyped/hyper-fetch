# 0006 - SDK registry for `hyper-fetch add`

- Status: proposed
- Date: 2026-12-16
- Area: `packages/cli` (`add`), a new `registry/` folder in this repository

API names in this record are working names. The rules behind them are the decision.

## Context

`hyper-fetch add` exists. It prompts for SDKs from a registry, but the registry is commented out, the prompt has no
choices and the install loop is a `TODO`. The docs do not list the command.

Many public APIs publish an OpenAPI document: GitHub, Stripe, OpenAI, Twilio, Cloudflare, DigitalOcean, Spotify and
others. Using one with HyperFetch today means finding the document, checking which version it is and running `generate`
by hand. A registry makes that `npx @hyper-fetch/cli add stripe`.

There are two ways to ship a registry entry:

- **Prebuilt SDK files.** We generate each SDK and host the file. Installing is a download. The file was made by one CLI
  version and has to match the user's `@hyper-fetch/core`, so every core change that affects generated code means
  rebuilding every entry.
- **Source manifests.** We host where the document is and how to read it. Installing runs the user's own generator, so
  the output always matches the user's CLI and core.

## Decision

The registry holds **manifests**, not generated code. `add` resolves a manifest, downloads the pinned document, checks
it, and runs the ADR 0005 pipeline locally.

### Manifest

```json
{
  "name": "stripe",
  "title": "Stripe API",
  "homepage": "https://docs.stripe.com/api",
  "source": {
    "url": "https://raw.githubusercontent.com/stripe/openapi/<commit>/openapi/spec3.json",
    "integrity": "sha256-...",
    "version": "2026-11-17"
  },
  "client": { "url": "https://api.stripe.com", "auth": "bearer" },
  "emit": { "sdk": true, "mocks": true },
  "overrides": {}
}
```

- `source.url` points at an immutable copy: a commit, a tag or a versioned release asset, never a branch.
- `integrity` is checked before generation. A mismatch stops `add` with an error and writes nothing.
- `client` is documentation for the generated setup snippet, not configuration the SDK reads. The user's Client always
  owns the base URL and auth.
- `overrides` holds what ADR 0005's config would hold: collection keys, cursors, `perspective`.

### Hosting

- Manifests live in `registry/<name>.json` in this repository, with an `index.json` the prompt reads.
- They are served through jsDelivr from GitHub, the same way the sponsors feed is, so the registry needs no server.
- The CLI pins the registry to its own release tag by default, so one CLI version always sees the same manifests.
  `--registry latest` reads `main`.

### What `add` does

```bash
npx @hyper-fetch/cli add stripe github
```

1. Reads `index.json` and resolves each name. Unknown names fail before anything is written.
2. Downloads and checks each source.
3. Adds an entry to `hyper-fetch.config.ts`, or creates the file, so `generate` and the Vite plugin keep the SDK current
   from then on.
4. Generates the files and prints a setup snippet with the Client, the SDK and the auth header.

`add <url>` accepts a manifest URL, for registries outside this repository. It follows the same rules, and the CLI
prints the host it reads from.

### Keeping entries current

- A weekly GitHub Actions job checks each entry's upstream for a newer document, runs `hyper-fetch diff` against the
  pinned one and opens one PR per entry with the new pin and the diff report.
- Every entry is generated and type-checked in CI. An entry that stops generating is fixed or removed in the same week.

### Which entries

- Only APIs whose owner publishes the document. We never write or maintain a document for someone else's API.
- Entries are named for the API in plain words. No logos or branding in the CLI or docs.
- Start with ten widely used APIs and grow on request.

## Consequences

### Positive

- Output always matches the user's own CLI and core.
- An entry is a small JSON file, so contributions are easy to review.
- The integrity check means a moved or changed upstream document cannot change generated code without a reviewed pin
  change.
- Entries are the best fixtures the generator could have. Every upstream release tests it against a real API.

### Negative

- Large documents (Stripe, GitHub) generate large files. Splitting output by tag (ADR 0005 open question) matters more
  with the registry.
- The weekly job makes PRs that someone has to review.
- Upstream documents with errors need `overrides`, and some may not be usable at all.

## Rejected alternatives

- **Prebuilt SDK files.** They would tie each file to one core version and need a rebuild of every entry on each
  release.
- **An npm package per API** (`@hyper-fetch/sdk-stripe`). Each would need publishing, versioning and trust setup, and it
  would still lag the upstream document.
- **A registry server.** jsDelivr from GitHub covers reads, and PRs cover writes.

## Plan

1. Manifest schema (zod), `index.json`, the jsDelivr reader with the CLI tag pin, and the integrity check.
2. `add` on top of the ADR 0005 config: resolve, download, check, write the config entry, generate, print the snippet.
3. The first ten entries, each with a CI job that generates and type-checks it.
4. The weekly update job with `diff` reports.
5. Docs: a `cli/commands/add` page and a registry page listing the entries, generated from `index.json`.

Phase 1 of ADR 0005 has to land first. `add` builds on its config file and pipeline.

## Open questions

- Should `add` also accept an MCP server (ADR 0007), so the registry can list public MCP servers next to REST APIs?
- Should the registry page on the docs site run the generator in the browser to preview an SDK before installing it?
