---
name: benchmark-charts
description:
  Write and review the text on the HyperFetch benchmark charts in benchmarks/ - the eyebrow, title and the subtitle
  under it - so a reader who never saw the benchmark code knows what was done and what the number means. Use whenever a
  benchmark metric is added or changed, a chart title or subtitle is written or reworded, charts are rendered for a
  post, the landing page or a release, or the user says a chart description is unclear, assumes knowledge of the bench,
  or they do not understand what a benchmark tests.
metadata:
  internal: true
---

# Benchmark charts

The charts in `benchmarks/images` go into release posts, social threads and the landing page. Most people who see them
never read the suite code. The title and the subtitle are all they get, so those two lines must say what the benchmark
does and what the bar measures.

## The reader

Write for a developer who uses a data-fetching library but has never seen `benchmarks/`. After reading the title and
subtitle they must be able to answer, without guessing:

1. What happened? (1,000 components mounted, one issue was edited, the editor asked for completions)
2. What was measured? (time until all show it, memory per query, requests sent)
3. What is a good result? (the chart says lower or higher is better; for counts, say what best is: "1 is best")

If any answer needs knowledge of the harness, rewrite the subtitle.

## The parts of a chart

- **Eyebrow:** the area and topic, set by the suite (`React hooks · REST`, `Client databases · memory`). Leave it.
- **Title:** the situation in a few plain words, as a user would name it: "Pushing new data to the screen", "A failed
  write is rolled back", "Autocomplete as the API grows".
- **Subtitle:** one or two short sentences. The first says what was measured. The second, if needed, says what happened
  or one fact the reader needs to trust the number.
- **Footer and note:** the machine, the versions and how runs were taken. Method details go there or in
  `benchmarks/README.md`, never in the subtitle.

## Subtitle patterns

Start from the measurement, not from the setup:

| Measures   | Pattern                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------- |
| A wait     | "Time until 1000 components that read the same user all show it."                                   |
| A duration | "Time to unmount 1000 components and clean up after them."                                          |
| Memory     | "Memory each open query takes, with 1,000 queries open that each match about one issue."            |
| A count    | "How many requests reach the server when 1000 callers ask for the same user at once. 1 is best."    |
| Two phases | "An edit to a visible issue at 10,000 rows. Time until it shows, and until the server confirms it." |

## Rules

- Name things the reader knows: components, users, issues, rows, endpoints, requests, the editor, the server.
- No harness words: tick, event loop turn, settle, subscriber is told, full GC, heap growth divided by, cache-first,
  in-process server, fixture, child process, subset. Say what they mean in user terms, or move them to the footer.
- Give the size the number depends on (1000 components, 10,000 rows, 1,000 queries). Write numbers the way the chart's
  own title and groups write them, so a chart never shows both 1000 and 1,000.
- Say what is mocked or held in memory only when it changes how the reader should read the number: "The network is
  mocked."
- Short sentences, about 20 words at most. No dashes joining clauses, no adverbs, no lists in parentheses. Follow
  `.cursor/rules/landing-copy-style.mdc`.
- One idea per chart. If the subtitle needs "and" twice, the chart measures two things: split it or cut one.
- Never claim more than the bar shows. Do not write "faster" or "better" in the subtitle; the chart's badge does that.

## Before and after

| Before                                                                                                           | After                                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Requests that reached the server when 1000 callers ask for the same user in the same tick                        | How many requests reach the server when 1000 callers ask for the same user at once. 1 is best. |
| Time to settle 200 parallel reads of 200 different users, with fetch answering from memory                       | Time until 200 requests for 200 different users all finish. The network is mocked.             |
| Every issue loaded from an in-process server that answers after one event loop turn, until the client holds them | Time to load every issue from the server into the client.                                      |
| Heap growth after loading 10,000 issues, divided by 10,000, after a full GC                                      | Memory each loaded issue takes, averaged over 10,000 issues.                                   |

## Where the text lives

- The suite writes it: `benchmarks/src/suites/<suite>/<suite>.suite.ts`, often as template strings with the sizes
  interpolated.
- Every run saves it in `benchmarks/results/<suite>.json`, and `pnpm render` draws the images from those files.

A wording change needs no new benchmark run. Change the suite source and the saved results the same way, then run
`pnpm typecheck` and `pnpm render` in `benchmarks/`. Check that the results diff changes exactly one subtitle line per
chart and no numbers.

## Check the result

1. Read each new title and subtitle to yourself as the reader above. Answer the three questions without opening the
   suite code.
2. Render, then look at the chart with the longest subtitle and one grouped chart. The subtitle must fit in two lines
   and leave the badge on the right clear.
3. Grep the old wording across the repo (`documentation/`, `README.md`, posts) and update any copy of it.
