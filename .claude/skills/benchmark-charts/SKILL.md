---
name: benchmark-charts
description:
  Run the benchmark suites a change can move, render their charts and put them in the pull request, pinned to the commit
  that holds them. Use for every `perf` PR and every PR that touches `benchmarks/` (new suites, libraries, scenarios or
  chart changes), before asking to merge it, and whenever the user asks for "images", "charts" or "bench results" on a
  PR.
metadata:
  internal: true
---

# Charts for benchmark PRs

A `perf` PR or a `benchmarks/` PR is reviewed by its charts. It is not ready to merge until its body shows the charts of
every suite the change can move, rendered from results committed on the PR branch. Numbers in the body come from those
results and from the two-build comparisons, never from memory.

## 1. Pick the suites

Run every suite that the changed code feeds. A suite is run with all its libraries: `--only` rewrites the whole result
file with fewer rows, so it is for iterating, never for a PR.

| Changed                                      | Suites                                             |
| -------------------------------------------- | -------------------------------------------------- |
| `packages/core` request path, adapter, cache | `runtime`, `data`, `react`, `startup`, `internals` |
| `packages/core` types only (emitted `.d.ts`) | `types`                                            |
| `packages/react`                             | `react`                                            |
| `packages/adapter-graphql`                   | `data`, `react`, `startup`                         |
| `trpc`, `orpc`, `hono`, `elysia` adapters    | `clients`                                          |
| `packages/db`                                | `db`                                               |
| A suite, scenario, library or the renderer   | that suite, or only `pnpm render` for drawing      |

Packages no suite loads, such as `adapter-axios`, need no run. The `types` and `clients` suites take hours. Run them
only when types change. A change that alters no result, such as a renderer fix, needs only `pnpm render`.

## 2. Run them

Build every package the suites load first (`benchmarks/README.md`, "Run"), from the PR branch. Check the load with
`uptime` and the process list. Never start a run while another benchmark or a heavy test run is going, and run nothing
heavy beside it. Run the suites in one command, in the background, with the full-run setting:

```bash
ROUNDS=5 pnpm bench runtime data react startup internals
```

Never use `--quick` results in a PR: they go to `results/quick` and are not for publishing.

## 3. Render and look

```bash
pnpm render
```

Open the charts the change was meant to move, and a few others, and check them:

- every library of the suite has its row;
- bars of different lengths never show the same number;
- the longest bar fills the track;
- HyperFetch's numbers agree with the two-build comparisons within the noise. If they don't, find out why before
  publishing.

Revert any result or image of a suite you did not run, as `pnpm render` redraws them all.

## 4. Commit and push

Commit `benchmarks/results/*.json` and `benchmarks/images/*.png` of the suites you ran on the PR branch, staged by path,
as `chore(benchmarks): 🤖 <what the run is>`. Then push.

## 5. Put the charts in the body

Link every image to `raw.githubusercontent.com` at the full sha of that commit:

```
https://raw.githubusercontent.com/BetterTyped/hyper-fetch/<sha>/benchmarks/images/<chart>.png
```

A link to the branch breaks once the branch is deleted, and a later run would change it under the PR.

- Show the charts the change moved open, at `width="720"`.
- Put every chart of the rerun suites below, grouped by suite in `<details>` blocks.
- Say which suites were run, with which `ROUNDS`, and which charts keep older results.

Write the body to a file and update it with `gh pr edit <number> --body-file <file>`. Keep the text sections apart from
the generated chart section, so a second run replaces the charts instead of appending another copy.

## 6. After another change

A commit that changes what the charts measure makes them stale. Run the suites again, then commit, push and replace the
chart section with links to the new sha.
