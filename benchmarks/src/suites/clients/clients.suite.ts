import { join } from "node:path";

import { type Metric, formatMs, log, median, root, round, runChild, saveResult, summarize } from "../../shared/harness";
import { type EditorResult, type TscResult, runEditor, runTsc } from "../types/types.suite";
import {
  type Backend,
  type ClientLib,
  backendOf,
  backends,
  callClientsOf,
  clientLibs,
  clientsOf,
  generateBackend,
  generateClient,
} from "./generate";

/**
 * For a backend you already have, what HyperFetch's client costs next to the client that backend ships. Every chart
 * has one backend and its clients, which import the same generated backend file.
 * - Types: the measurements of the `types` suite, as the API grows, for the shipped client and HyperFetch.
 * - One call: a read through each client, answered by the backend's own fetch handler in the same process. Apps call
 *   these clients through TanStack Query, so the shipped client inside its `QueryClient` is a row too. HyperFetch runs
 *   in client mode there, the mode a browser gets, so it keeps a cache like that row; the bare client is the floor.
 */
type CallTask = { hz: number; mean: number; p75: number; p99: number; rme: number; samples: number };
type CallResult = { lib: ClientLib; call: CallTask };

const child = join(root, "src/suites/clients/clients.child.ts");

/** The one call goes to a backend of this many resources: a router of 100 endpoints, the smallest of the type sizes */
const CALL_RESOURCES = 20;

/**
 * The client a backend ships, called on its own, keeps no cache, while HyperFetch and the TanStack Query row do. In the
 * one call chart it is the floor: drawn with that said under its name, and never the best other library.
 */
const bareClient = { detail: "no cache", compare: false } as const;

const backendNames: Record<Backend, string> = { trpc: "tRPC", orpc: "oRPC", hono: "Hono", elysia: "Elysia" };

export const runClients = async (only: string[] = []) => {
  const sizes = (process.env.CLIENTS_SIZES ?? "20,100,200").split(",").map(Number);
  const rounds = Number(process.env.ROUNDS ?? 3);
  const libs = clientLibs.filter((id) => !only.length || only.includes(id));
  const types: { lib: ClientLib; resources: number; endpoints: number; tsc: TscResult; editor: EditorResult }[] = [];

  /* Types, measured as the `types` suite measures them */
  for (const resources of sizes) {
    for (const backend of backends) {
      const ids = clientsOf[backend].filter((lib) => libs.includes(lib));
      if (!ids.length) continue;
      const dir = join(root, ".generated/clients", `${backend}-${resources}`);
      generateBackend(dir, backend, resources);
      for (const lib of ids) {
        const project = generateClient(dir, lib, resources);
        const tscRuns: TscResult[] = [];
        for (let i = 0; i < rounds; i += 1) {
          log(`clients tsc ${lib} ${resources * 5} endpoints ${i + 1}/${rounds}`);
          tscRuns.push(runTsc(project.dir));
        }
        if (tscRuns[0].errors.length) throw new Error(`${lib} ${resources}: ${tscRuns[0].errors.join("\n")}`);
        const editors: EditorResult[] = [];
        for (let i = 0; i < Math.max(1, rounds - 1); i += 1) {
          log(`clients editor ${lib} ${resources * 5} endpoints ${i + 1}`);
          editors.push(await runEditor(project.dir, project.probe, 10));
        }
        const pick = <T>(runs: T[], key: keyof T) => median(runs.map((r) => r[key] as number));
        types.push({
          lib,
          resources,
          endpoints: resources * 5,
          tsc: {
            checkMs: pick(tscRuns, "checkMs"),
            totalMs: pick(tscRuns, "totalMs"),
            instantiations: tscRuns[0].instantiations,
            types: tscRuns[0].types,
            memoryMb: pick(tscRuns, "memoryMb"),
            errors: [],
          },
          editor: {
            loadMs: pick(editors, "loadMs"),
            completionMs: pick(editors, "completionMs"),
            hoverMs: pick(editors, "hoverMs"),
            diagnosticsMs: pick(editors, "diagnosticsMs"),
          },
        });
        const last = types.at(-1)!;
        log(
          `  check ${round(last.tsc.checkMs, 0)} ms, ${last.tsc.instantiations} inst, ${round(last.tsc.memoryMb, 0)} MB, ` +
            `load ${round(last.editor.loadMs, 0)} ms, completion ${round(last.editor.completionMs, 1)} ms, diagnostics ${round(last.editor.diagnosticsMs, 0)} ms`,
        );
      }
    }
  }

  /* One call, a fresh process per client and round, in alternating order like the runtime suite */
  for (const backend of backends) {
    const dir = join(root, ".generated/clients", `call-${backend}`);
    generateBackend(dir, backend, CALL_RESOURCES);
    for (const lib of callClientsOf(backend)) generateClient(dir, lib, CALL_RESOURCES, true);
  }
  const calls: Record<string, CallResult[]> = {};
  for (let round_ = 0; round_ < rounds; round_ += 1) {
    const order = round_ % 2 ? [...libs].reverse() : libs;
    for (const lib of order) {
      log(`clients call ${round_ + 1}/${rounds} ${lib}`);
      const dir = join(root, ".generated/clients", `call-${backendOf(lib)}`);
      (calls[lib] ??= []).push(await runChild<CallResult>(child, [lib, dir]));
    }
  }

  const largest = Math.max(...sizes);
  const endpoints = largest * 5;
  const ms = formatMs;
  const count = (v: number) => (v >= 1_000_000 ? `${round(v / 1_000_000, 2)}M` : `${Math.round(v / 1000)}k`);
  type Result = (typeof types)[number];
  type Read = (r: Result) => number;

  const metrics: Metric[] = [];
  for (const backend of backends) {
    const ids: ClientLib[] = clientsOf[backend].filter((lib) => libs.includes(lib));
    if (ids.length < 2) continue;
    const eyebrow = (area: string) => `${backendNames[backend]} backend · ${area}`;
    /* One row per client, one bar per API size */
    const grouped = (id: string, area: string, title: string, subtitle: string, read: Read, format = ms) =>
      metrics.push({
        kind: "grouped",
        id: `${id}-${backend}`,
        eyebrow: eyebrow(area),
        title,
        subtitle,
        unit: format === ms ? "ms" : "",
        better: "lower",
        groups: sizes.map((size) => `${size * 5} endpoints`),
        entries: ids.map((lib) => {
          const values = sizes.map((size) => read(types.find((r) => r.lib === lib && r.resources === size)!));
          return { lib, values: values.map((v) => round(v, 2)), labels: values.map(format) };
        }),
      });
    /* One bar per client, at the largest API */
    const bar = (id: string, area: string, title: string, subtitle: string, unit: string, read: Read, format = ms) =>
      metrics.push({
        kind: "bar",
        id: `${id}-${backend}`,
        eyebrow: eyebrow(area),
        title,
        subtitle,
        unit,
        better: "lower",
        entries: types
          .filter((r) => r.resources === largest && ids.includes(r.lib))
          .map((r) => ({ lib: r.lib, value: round(read(r), 2), label: format(read(r)) })),
      });

    grouped(
      "clients-check",
      "type checking",
      "Check time as the API grows",
      "tsc semantic check time for the backend and code that calls every endpoint through the client",
      (r) => r.tsc.checkMs,
    );
    grouped(
      "clients-instantiations",
      "type checking",
      "Type instantiations as the API grows",
      "How much work the type checker does, from tsc --extendedDiagnostics",
      (r) => r.tsc.instantiations,
      count,
    );
    grouped(
      "clients-completion",
      "editor",
      "Autocomplete as the API grows",
      "Time for tsserver to offer the last step of an endpoint call after a keystroke",
      (r) => r.editor.completionMs,
    );
    grouped(
      "clients-diagnostics",
      "editor",
      "Red squiggles as the API grows",
      "Time for tsserver to re-check the file that calls every endpoint after one edit",
      (r) => r.editor.diagnosticsMs,
    );
    bar(
      "clients-memory",
      "type checking",
      `Compiler memory for ${endpoints} endpoints`,
      "Memory used by tsc to check the project",
      "MB",
      (r) => r.tsc.memoryMb,
      (v) => `${Math.round(v)} MB`,
    );
    bar(
      "clients-editor-load",
      "editor",
      `Opening a file of a ${endpoints} endpoint API`,
      "From opening the file in tsserver until its errors are known, as when VS Code opens it",
      "ms",
      (r) => r.editor.loadMs,
    );
    bar(
      "clients-hover",
      "editor",
      `Hover with ${endpoints} endpoints`,
      "Time for tsserver to show the type of a response after a keystroke",
      "ms",
      (r) => r.editor.hoverMs,
    );
    metrics.push({
      kind: "bar",
      id: `clients-call-${backend}`,
      eyebrow: eyebrow("one call"),
      title: "Cost of one query",
      subtitle: `One read through the client, answered by the backend's own fetch handler in the same process`,
      unit: "µs",
      better: "lower",
      entries: callClientsOf(backend)
        .filter((lib) => libs.includes(lib))
        .map((lib) => {
          const { value, spread } = summarize(calls[lib].map((r) => r.call.mean));
          const entry = { lib, value: round(value * 1000, 1), label: `${round(value * 1000, 1)} µs`, spread };
          // The bare client keeps no cache, as `fetch` in the other suites: the floor, drawn but not the best other row
          return lib === clientsOf[backend][0] ? { ...entry, ...bareClient } : entry;
        }),
    });
  }
  return saveResult({ suite: "clients", metrics, raw: { types, calls } });
};
