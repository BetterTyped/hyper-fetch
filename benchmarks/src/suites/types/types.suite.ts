import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type Metric, formatMs, log, median, root, round, saveResult } from "../../shared/harness";
import { type Probe, type TypeLib, generate, typeLibs } from "./generate";
import { TsServer } from "./tsserver";

/**
 * Type checking cost of a growing API, in every library's idiomatic style.
 * - `tsc --extendedDiagnostics`: check time, type instantiations, memory.
 * - tsserver (what VS Code runs): project load, autocomplete, hover and red squiggles after an edit.
 */
const tsc = join(root, "node_modules/typescript/lib/tsc.js");

export type TscResult = {
  checkMs: number;
  totalMs: number;
  instantiations: number;
  types: number;
  memoryMb: number;
  errors: string[];
};
export type EditorResult = { loadMs: number; completionMs: number; hoverMs: number; diagnosticsMs: number };

export const runTsc = (dir: string): TscResult => {
  const out = spawnSync(process.execPath, ["--max-old-space-size=8192", tsc, "-p", dir, "--extendedDiagnostics"], {
    encoding: "utf8",
  });
  const text = `${out.stdout}${out.stderr}`;
  const num = (label: string) => Number(text.match(new RegExp(`${label}:\\s+([\\d.]+)`))?.[1] ?? Number.NaN);
  return {
    checkMs: num("Check time") * 1000,
    totalMs: num("Total time") * 1000,
    instantiations: num("Instantiations"),
    types: num("Types"),
    memoryMb: num("Memory used") / 1024,
    errors: text
      .split("\n")
      .filter((line) => line.includes("error TS"))
      .slice(0, 5),
  };
};

const position = (file: string, needle: string, after = true) => {
  const lines = readFileSync(file, "utf8").split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const at = lines[i].lastIndexOf(needle);
    if (at >= 0) return { line: i + 1, offset: at + 1 + (after ? needle.length : 0) };
  }
  throw new Error(`"${needle}" not found in ${file}`);
};

export const runEditor = async (dir: string, probe: Probe, samples: number): Promise<EditorResult> => {
  const file = join(dir, "usage.ts");
  const server = new TsServer();
  try {
    const loadStart = performance.now();
    server.notify("open", { file, projectRootPath: dir });
    const diagnostics = await server.request<{ text: string }[]>("semanticDiagnosticsSync", { file });
    const loadMs = performance.now() - loadStart;
    if (diagnostics.length) throw new Error(`${dir}: ${diagnostics[0].text}`);

    const complete = position(file, probe.text);
    const hover = position(file, "const one", true);
    const end = position(file, `${probe.text}${probe.member}${probe.rest ?? ""};`);
    const completion: number[] = [];
    const hovers: number[] = [];
    const diag: number[] = [];

    for (let i = 0; i < samples; i += 1) {
      /* Typing invalidates the checker's caches, as it does in the editor */
      const edit = () =>
        server.notify("change", {
          file,
          line: end.line,
          offset: end.offset,
          endLine: end.line,
          endOffset: end.offset,
          insertString: " ",
        });

      edit();
      const c = await server.time("completionInfo", { file, line: complete.line, offset: complete.offset });
      const entries = (c.body as { entries: { name: string }[] }).entries.map((e) => e.name);
      if (!entries.includes(probe.member))
        throw new Error(`${dir}: completion misses ${probe.member}: ${entries.slice(0, 10).join(", ")}`);
      completion.push(c.ms);

      edit();
      hovers.push((await server.time("quickinfo", { file, line: hover.line, offset: hover.offset - 2 })).ms);

      edit();
      diag.push((await server.time("semanticDiagnosticsSync", { file })).ms);
    }
    return { loadMs, completionMs: median(completion), hoverMs: median(hovers), diagnosticsMs: median(diag) };
  } finally {
    server.close();
  }
};

/**
 * A library is compared with the ones that get their types the same way. Types inferred from zod schemas cost the
 * checker more than types written by hand whatever the library, so the two never share a chart.
 */
const categories: { id: string; name: string; libs: TypeLib[] }[] = [
  {
    id: "declared",
    name: "Types written by hand",
    libs: ["hyper-fetch-requests", "hyper-fetch-sdk", "openapi-fetch", "trpc-no-zod", "hono"],
  },
  {
    id: "zod",
    name: "Types inferred from zod",
    libs: ["hyper-fetch-zod", "trpc", "orpc", "hono-zod"],
  },
];

export const runTypes = async (filter: string[] = []) => {
  const sizes = (process.env.TYPES_SIZES ?? "20,100,200").split(",").map(Number);
  const rounds = Number(process.env.ROUNDS ?? 3);
  const libs = typeLibs.filter((id) => !filter.length || filter.includes(id));
  const results: { lib: TypeLib; resources: number; endpoints: number; tsc: TscResult; editor: EditorResult }[] = [];

  for (const resources of sizes) {
    for (const lib of libs) {
      const dir = join(root, ".generated/types", `${lib}-${resources}`);
      const probe = generate(dir, lib, resources);
      const tscRuns: TscResult[] = [];
      for (let i = 0; i < rounds; i += 1) {
        log(`types tsc ${lib} ${resources * 5} endpoints ${i + 1}/${rounds}`);
        tscRuns.push(runTsc(dir));
      }
      if (tscRuns[0].errors.length) throw new Error(`${lib} ${resources}: ${tscRuns[0].errors.join("\n")}`);
      const editors: EditorResult[] = [];
      for (let i = 0; i < Math.max(1, rounds - 1); i += 1) {
        log(`types editor ${lib} ${resources * 5} endpoints ${i + 1}`);
        editors.push(await runEditor(dir, probe, 10));
      }
      const pick = <T>(runs: T[], key: keyof T) => median(runs.map((r) => r[key] as number));
      results.push({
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
      const last = results.at(-1)!;
      log(
        `  check ${round(last.tsc.checkMs, 0)} ms, ${last.tsc.instantiations} inst, ${round(last.tsc.memoryMb, 0)} MB, ` +
          `load ${round(last.editor.loadMs, 0)} ms, completion ${round(last.editor.completionMs, 1)} ms, diagnostics ${round(last.editor.diagnosticsMs, 0)} ms`,
      );
    }
  }

  const largest = Math.max(...sizes);
  const endpoints = largest * 5;
  const ms = formatMs;
  const count = (v: number) => (v >= 1_000_000 ? `${round(v / 1_000_000, 2)}M` : `${Math.round(v / 1000)}k`);
  type Result = (typeof results)[number];
  type Read = (r: Result) => number;

  const metrics: Metric[] = [];
  for (const category of categories) {
    const ids = category.libs.filter((lib) => libs.includes(lib));
    if (ids.length < 2) continue;
    const eyebrow = (area: string) => `${category.name} · ${area}`;
    /* One row per library, one bar per API size */
    const grouped = (id: string, area: string, title: string, subtitle: string, read: Read, format = ms) =>
      metrics.push({
        kind: "grouped",
        id: `${id}-${category.id}`,
        eyebrow: eyebrow(area),
        title,
        subtitle,
        unit: format === ms ? "ms" : "",
        better: "lower",
        groups: sizes.map((size) => `${size * 5} endpoints`),
        entries: ids.map((lib) => {
          const values = sizes.map((size) => read(results.find((r) => r.lib === lib && r.resources === size)!));
          return { lib, values: values.map((v) => round(v, 2)), labels: values.map(format) };
        }),
      });
    /* One bar per library, at the largest API */
    const bar = (id: string, area: string, title: string, subtitle: string, unit: string, read: Read, format = ms) =>
      metrics.push({
        kind: "bar",
        id: `${id}-${category.id}`,
        eyebrow: eyebrow(area),
        title,
        subtitle,
        unit,
        better: "lower",
        entries: results
          .filter((r) => r.resources === largest && ids.includes(r.lib))
          .map((r) => ({ lib: r.lib, value: round(read(r), 2), label: format(read(r)) })),
      });

    grouped(
      "types-check",
      "type checking",
      "Check time as the API grows",
      "tsc semantic check time for the API definition and code that calls every endpoint",
      (r) => r.tsc.checkMs,
    );
    grouped(
      "types-instantiations",
      "type checking",
      "Type instantiations as the API grows",
      "How much work the type checker does, from tsc --extendedDiagnostics",
      (r) => r.tsc.instantiations,
      count,
    );
    grouped(
      "types-completion",
      "editor",
      "Autocomplete as the API grows",
      "Time for tsserver to offer the last step of an endpoint call after a keystroke",
      (r) => r.editor.completionMs,
    );
    grouped(
      "types-diagnostics",
      "editor",
      "Red squiggles as the API grows",
      "Time for tsserver to re-check the file that calls every endpoint after one edit",
      (r) => r.editor.diagnosticsMs,
    );
    bar(
      "types-memory",
      "type checking",
      `Compiler memory for ${endpoints} endpoints`,
      "Memory used by tsc to check the project",
      "MB",
      (r) => r.tsc.memoryMb,
      (v) => `${Math.round(v)} MB`,
    );
    bar(
      "types-editor-load",
      "editor",
      `Opening a file of a ${endpoints} endpoint API`,
      "From opening the file in tsserver until its errors are known, as when VS Code opens it",
      "ms",
      (r) => r.editor.loadMs,
    );
    bar(
      "types-hover",
      "editor",
      `Hover with ${endpoints} endpoints`,
      "Time for tsserver to show the type of a response after a keystroke",
      "ms",
      (r) => r.editor.hoverMs,
    );
  }
  return saveResult({ suite: "types", metrics, raw: results });
};
