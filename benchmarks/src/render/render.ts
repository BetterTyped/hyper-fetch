import { Resvg } from "@resvg/resvg-js";
/**
 * Turns `results/*.json` into PNG charts for posts and docs, with no browser: Satori lays the card out as SVG, resvg
 * turns it into a PNG. Same fonts and tokens as the launch code images.
 *
 *   pnpm render                 # every result
 *   pnpm render runtime types   # only these suites
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import satori from "satori";
import * as simpleIcons from "simple-icons";

import {
  type BarMetric,
  type GroupedMetric,
  type Metric,
  type SuiteResult,
  imagesDir,
  resultsDir,
  root,
} from "../shared/harness";
import { library } from "../shared/libraries";
import { HEIGHT, WIDTH, theme } from "./theme";

/* ------------------------------------------------------------------------------------------------------------------ */
/* Assets                                                                                                             */
/* ------------------------------------------------------------------------------------------------------------------ */

const font = (pkg: string, file: string) => readFileSync(join(root, "node_modules/@fontsource", pkg, "files", file));
const fonts = [
  {
    name: "Display",
    data: font("figtree", "figtree-latin-800-normal.woff"),
    weight: 800 as const,
    style: "normal" as const,
  },
  {
    name: "Display",
    data: font("figtree", "figtree-latin-700-normal.woff"),
    weight: 700 as const,
    style: "normal" as const,
  },
  {
    name: "Display",
    data: font("figtree", "figtree-latin-500-normal.woff"),
    weight: 500 as const,
    style: "normal" as const,
  },
  {
    name: "Mono",
    data: font("jetbrains-mono", "jetbrains-mono-latin-500-normal.woff"),
    weight: 500 as const,
    style: "normal" as const,
  },
  {
    name: "Mono",
    data: font("jetbrains-mono", "jetbrains-mono-latin-700-normal.woff"),
    weight: 700 as const,
    style: "normal" as const,
  },
];

const imgDir = join(root, "../documentation/static/img");
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

type El = { type: string; props: Record<string, unknown> };
const h = (
  type: string,
  style: Record<string, unknown>,
  children?: unknown,
  extra: Record<string, unknown> = {},
): El => ({
  type,
  props: { style: { display: "flex", ...style }, children, ...extra },
});

const logo = (id: string, size: number): El => {
  const lib = library(id);
  if (lib.logo) {
    return h("img", { width: size, height: size, objectFit: "contain" }, undefined, {
      src: svgUri(readFileSync(join(imgDir, lib.logo), "utf8")),
      width: size,
      height: size,
    });
  }
  if (lib.icon) {
    const key = `si${lib.icon[0].toUpperCase()}${lib.icon.slice(1)}` as keyof typeof simpleIcons;
    const icon = simpleIcons[key] as { path: string } | undefined;
    if (icon) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#e4e4e7" d="${icon.path}"/></svg>`;
      return h("img", { width: size * 0.82, height: size * 0.82, margin: size * 0.09 }, undefined, {
        src: svgUri(svg),
        width: size * 0.82,
        height: size * 0.82,
      });
    }
  }
  return h(
    "div",
    {
      width: size,
      height: size,
      borderRadius: size * 0.26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: `${lib.color}26`,
      border: `1.5px solid ${lib.color}66`,
      color: lib.color,
      fontFamily: "Display",
      fontWeight: 800,
      fontSize: size * 0.5,
    },
    lib.name[0].toUpperCase(),
  );
};

const hfVersion = (() => {
  try {
    const described = execSync("git describe --tags", { cwd: root, encoding: "utf8" }).trim();
    const tag = described.split("-")[0].replace(/^v/, "");
    return described.includes("-") ? `${tag}+` : tag;
  } catch {
    return "";
  }
})();

const packageOf: Record<string, string> = {
  axios: "axios",
  ky: "ky",
  ofetch: "ofetch",
  wretch: "wretch",
  got: "got",
  "tanstack-query": "@tanstack/react-query",
  swr: "swr",
  "rtk-query": "@reduxjs/toolkit",
  apollo: "@apollo/client",
  urql: "urql",
  trpc: "@trpc/server",
  "trpc-no-zod": "@trpc/server",
  orpc: "@orpc/server",
  hono: "hono",
  "hono-zod": "hono",
  "openapi-fetch": "openapi-fetch",
  "trpc-client": "@trpc/client",
  "orpc-client": "@orpc/client",
  "hono-client": "hono",
  eden: "@elysiajs/eden",
  /* Both packages are in these rows: the version shown is TanStack Query's, the client's is on its own row */
  "trpc-tanstack-query": "@tanstack/query-core",
  "orpc-tanstack-query": "@tanstack/query-core",
  "hono-tanstack-query": "@tanstack/query-core",
  "eden-tanstack-query": "@tanstack/query-core",
  "tanstack-db": "@tanstack/db",
  "tanstack-db-indexed": "@tanstack/db",
};

const versionOf = (id: string, result: SuiteResult) => {
  if (id.startsWith("hyper-fetch")) return hfVersion;
  if (id === "fetch") return "";
  const pkg = id === "urql" && result.suite === "data" ? "@urql/core" : packageOf[id];
  return (pkg && result.env.versions[pkg]) || "";
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Formatting                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

const contextLine = (result: SuiteResult, metric: Metric) => {
  const machine = `${result.env.cpu.replace(/\(R\)|\(TM\)|CPU|@.*$/g, "").trim()} · ${result.env.memoryGb} GB`;
  const node = `Node ${result.env.node} · ${machine}`;
  const by: Record<string, string> = {
    runtime: `${node} · ${metric.note ?? "median of runs"}, one process per library`,
    startup: `${node} · median of fresh processes`,
    data: `${node} · median of runs, one process per library`,
    types: `TypeScript ${result.env.versions.typescript} · tsc and tsserver · ${machine}`,
    clients: metric.id.startsWith("clients-call-")
      ? `${node} · median of runs, one process per client`
      : `TypeScript ${result.env.versions.typescript} · tsc and tsserver · ${machine}`,
    db: metric.id.startsWith("db-react-")
      ? `Chrome headless · React ${result.env.versions.react} production build · ${machine}`
      : `${node} · median of runs, one process per library and size`,
    react: `Chrome headless · React ${result.env.versions.react} production build · ${machine}`,
    internals: node,
  };
  /* Says what the grey figures after each value mean, on the charts that print them */
  const legend = metric.kind === "bar" && metric.entries.length > 1 ? " · N× the best result" : "";
  return `${by[result.suite] ?? machine}${legend}`;
};

const comparative: Record<string, string> = {
  ms: "faster",
  µs: "faster",
  s: "faster",
  KB: "smaller",
  MB: "less memory",
  requests: "fewer requests",
  renders: "fewer renders",
  "req/s": "more throughput",
  "": "less work",
};

/** A lead smaller than this is within what two runs of the same chart differ by, so it gets no callout */
const LEAD = 1.3;

/** "2.4× faster than the next best", only when HyperFetch leads */
const callout = (metric: BarMetric, sorted: BarMetric["entries"]) => {
  if (sorted.length < 2 || !library(sorted[0].lib).ours) return undefined;
  /* A row marked `compare: false` does a smaller job, so the lead is measured against the next one that does not */
  const next = sorted.find((e) => !library(e.lib).ours && e.compare !== false);
  if (!next) return undefined;
  const ratio = metric.better === "lower" ? next.value / sorted[0].value : sorted[0].value / next.value;
  if (!Number.isFinite(ratio) || ratio < LEAD) return undefined;
  let word = comparative[metric.unit] ?? "better";
  if (metric.unit === "KB" && metric.eyebrow === "Memory") word = "less memory";
  const times = ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10;
  return { big: `${times}×`, small: `${word} than ${displayName(next.lib)}` };
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Layout                                                                                                             */
/* ------------------------------------------------------------------------------------------------------------------ */

const PAD_X = 96;

const dotGrid = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">` +
    `<defs><pattern id="d" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="16" cy="16" r="1.3" fill="#ffffff" fill-opacity="0.09"/></pattern>` +
    `<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="0.6" stop-color="#fff" stop-opacity="0.3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<mask id="m"><rect width="100%" height="100%" fill="url(#f)"/></mask></defs>` +
    `<rect width="100%" height="100%" fill="url(#d)" mask="url(#m)"/></svg>`,
);

/**
 * Sizes that depend on the text: the title shrinks until it fits on one line, and the chart gets the height that is
 * left under the header, so rows never push the footer out of the image.
 */
const layout = (metric: Metric, hasSide: boolean) => {
  const maxWidth = hasSide ? 960 : 1150;
  const titleSize = Math.max(42, Math.min(62, Math.floor(maxWidth / (metric.title.length * 0.54))));
  const subtitleLines = metric.subtitle ? Math.ceil((metric.subtitle.length * 12.4) / maxWidth) : 0;
  const text = 24 + 12 + Math.round(titleSize * 1.05) + (subtitleLines ? 16 + subtitleLines * 34 : 0);
  /* The "3× faster" callout under the pill can be taller than the text */
  const callout = hasSide ? 46 + 18 + 64 + 32 + (metric.kind === "grouped" ? 24 : 0) : 46;
  const header = Math.max(text, callout);
  /* frame padding (64 + 48), body margins (26 + 22), footer (23 + 30) */
  const body = HEIGHT - 64 - 48 - 26 - 22 - 53 - header;
  return { maxWidth, titleSize, body };
};

const displayName = (id: string) => {
  const lib = library(id);
  return lib.tag && !lib.ours ? `${lib.name} (${lib.tag})` : lib.name;
};

const frame = (metric: Metric, result: SuiteResult, body: El, side?: El) => {
  const { maxWidth, titleSize } = layout(metric, Boolean(side));
  const better = h(
    "div",
    {
      alignItems: "center",
      gap: 10,
      padding: "10px 18px",
      borderRadius: 999,
      border: `1px solid ${theme.panelBorder}`,
      backgroundColor: theme.panel,
      color: theme.muted,
      fontFamily: "Display",
      fontWeight: 500,
      fontSize: 20,
    },
    [
      h("div", { color: theme.accent, fontSize: 20 }, metric.better === "lower" ? "↓" : "↑"),
      `${metric.better === "lower" ? "Lower" : "Higher"} is better`,
    ],
  );
  return h(
    "div",
    {
      position: "relative",
      flexDirection: "column",
      boxSizing: "border-box",
      width: WIDTH,
      height: HEIGHT,
      padding: `64px ${PAD_X}px 48px`,
      backgroundColor: theme.page,
      backgroundImage: theme.glow,
      fontFamily: "Display",
      color: theme.text,
    },
    [
      /* Faint dot grid, fading out downwards */
      h("img", { position: "absolute", top: 0, left: 0 }, undefined, { src: dotGrid, width: WIDTH, height: HEIGHT }),
      h("div", { justifyContent: "space-between", alignItems: "flex-start", gap: 40 }, [
        h("div", { flexDirection: "column", gap: 12, maxWidth }, [
          h(
            "div",
            { color: theme.accent, fontWeight: 700, fontSize: 24, letterSpacing: "0.14em", textTransform: "uppercase" },
            metric.eyebrow,
          ),
          h(
            "div",
            {
              color: theme.title,
              fontWeight: 800,
              fontSize: titleSize,
              letterSpacing: "-0.035em",
              lineHeight: 1.05,
              whiteSpace: "nowrap",
            },
            metric.title,
          ),
          metric.subtitle
            ? h(
                "div",
                { color: theme.muted, fontWeight: 500, fontSize: 25, lineHeight: 1.35, marginTop: 4 },
                metric.subtitle,
              )
            : h("div", {}),
        ]),
        h("div", { flexDirection: "column", alignItems: "flex-end", gap: 18, flexShrink: 0 }, [
          better,
          side ?? h("div", {}),
        ]),
      ]),
      h(
        "div",
        { flexGrow: 1, flexDirection: "column", justifyContent: "center", marginTop: 26, marginBottom: 22 },
        body,
      ),
      h(
        "div",
        {
          justifyContent: "space-between",
          alignItems: "center",
          borderTop: `1px solid ${theme.panelBorder}`,
          paddingTop: 22,
        },
        [
          h("div", { color: theme.faint, fontFamily: "Mono", fontSize: 17 }, contextLine(result, metric)),
          h("div", { alignItems: "center", gap: 12, color: theme.muted, fontWeight: 700, fontSize: 21 }, [
            logo("hyper-fetch", 30),
            "hyperfetch.bettertyped.com",
          ]),
        ],
      ),
    ],
  );
};

const nameBlock = (id: string, result: SuiteResult, detail: string | undefined, tag?: string, size = 46) => {
  const lib = library(id);
  const version = versionOf(id, result);
  const sub = [tag ?? lib.tag, version && `v${version}`].filter(Boolean).join(" · ");
  return h("div", { alignItems: "center", gap: 18, width: 400, flexShrink: 0 }, [
    lib.plain ? h("div", {}) : logo(id, size),
    h("div", { flexDirection: "column", gap: 3 }, [
      h(
        "div",
        { color: lib.ours ? theme.title : theme.text, fontWeight: 800, fontSize: 28, letterSpacing: "-0.01em" },
        lib.name,
      ),
      sub || detail
        ? h("div", { color: theme.faint, fontWeight: 500, fontSize: 17 }, [sub, detail].filter(Boolean).join("  ·  "))
        : h("div", {}),
    ]),
  ]);
};

/** The rows of a bar chart that are drawn */
const drawn = (metric: BarMetric) => metric.entries.filter((entry) => entry.chart !== false);

/**
 * A chart where every row has the same value compares nothing: six bars of the same length next to "1 request". The
 * number stays in the results and the standings, and the chart comes back by itself when a row differs.
 */
const tied = (metric: Metric) => {
  if (metric.kind !== "bar") return false;
  const rows = drawn(metric);
  return rows.length > 1 && rows.every((entry) => entry.value === rows[0].value);
};

/** The value behind a bar and the note behind the value: font sizes, the gaps before them and the room kept at the end */
const LABEL_SIZE = 26;
const LABEL_GAP = 18;
const NOTE_SIZE = 18;
const NOTE_GAP = 16;
const LABEL_END = 24;

const barChart = (metric: BarMetric, result: SuiteResult) => {
  const sorted = drawn(metric).sort((a, b) => (metric.better === "lower" ? a.value - b.value : b.value - a.value));
  const values = sorted.map((e) => e.value).sort((a, b) => b - a);
  /* One runaway value would flatten every other bar: scale to the rest and draw the runaway bar as broken */
  const runaway = values.length > 2 && values[0] > values[1] * 3;
  const max = runaway ? values[1] * 1.3 : values[0];
  const trackWidth = WIDTH - PAD_X * 2 - 400 - 24;
  const lead = callout(metric, sorted);
  const best = sorted[0].value;
  /* How many times the best result a row is, and how far its rounds were apart */
  const suffix = (entry: BarMetric["entries"][number]) => {
    const factor = metric.better === "lower" ? entry.value / best : best / entry.value;
    const parts = [
      Number.isFinite(factor) && factor >= 1.05
        ? `${factor >= 10 ? Math.round(factor) : factor.toFixed(factor < 1.5 ? 2 : 1)}×`
        : "",
      entry.spread !== undefined && entry.spread >= 0.5 ? `±${Math.round(entry.spread)}%` : "",
    ];
    return parts.filter(Boolean).join("  ");
  };
  const valueLabel = (entry: BarMetric["entries"][number]) => entry.label ?? `${entry.value} ${metric.unit}`;
  /*
   * The longest bar ends where the widest label of the chart still fits behind it, so a chart uses its whole track.
   * Both labels are set in a monospaced font: a character is 0.6 of the font size wide.
   */
  const labelRoom =
    Math.max(
      ...sorted.map((entry) => {
        const note = suffix(entry);
        return (
          LABEL_GAP +
          valueLabel(entry).length * LABEL_SIZE * 0.6 +
          (note ? NOTE_GAP + note.length * NOTE_SIZE * 0.6 : 0)
        );
      }),
    ) + LABEL_END;
  const rowHeight = Math.min(82, Math.floor(layout(metric, Boolean(lead)).body / sorted.length));
  const rows = sorted.map((entry, rank) => {
    const ours = library(entry.lib).ours;
    const broken = runaway && entry.value === values[0];
    /* A bar longer than the chart fills the whole track and carries its labels inside its end */
    const width = broken
      ? trackWidth
      : Math.max(10, Math.round((trackWidth - labelRoom) * Math.min(1, entry.value / (max || 1))));
    const barHeight = Math.min(46, rowHeight - 18);
    const labels = [
      h(
        "div",
        {
          marginLeft: LABEL_GAP,
          fontFamily: "Mono",
          fontWeight: 700,
          fontSize: LABEL_SIZE,
          color: broken && ours ? theme.page : ours ? theme.accent : rank === 0 ? theme.title : theme.text,
        },
        valueLabel(entry),
      ),
      h(
        "div",
        {
          marginLeft: NOTE_GAP,
          fontFamily: "Mono",
          fontWeight: 500,
          fontSize: NOTE_SIZE,
          color: broken ? (ours ? theme.page : theme.muted) : theme.faint,
        },
        suffix(entry),
      ),
    ];
    return h("div", { alignItems: "center", gap: 24, height: rowHeight }, [
      nameBlock(entry.lib, result, entry.detail, entry.tag),
      h("div", { alignItems: "center", width: trackWidth, height: barHeight, position: "relative" }, [
        h("div", {
          position: "absolute",
          left: 0,
          top: 0,
          width: trackWidth,
          height: "100%",
          borderRadius: 12,
          backgroundColor: theme.track,
        }),
        h("div", {
          width,
          height: "100%",
          borderRadius: 12,
          backgroundImage: ours ? theme.ours : theme.bar,
          boxShadow: ours ? theme.oursGlow : "none",
        }),
        /* Two slanted cuts mark a bar that is longer than the chart, before the room of its labels */
        ...(broken
          ? [0, 16].map((offset) =>
              h("div", {
                position: "absolute",
                left: trackWidth - labelRoom - 92 + offset,
                top: -6,
                width: 8,
                height: barHeight + 12,
                backgroundColor: theme.page,
                transform: "skewX(-20deg)",
              }),
            )
          : []),
        ...(broken
          ? [
              h(
                "div",
                {
                  position: "absolute",
                  left: trackWidth - labelRoom,
                  top: 0,
                  height: "100%",
                  alignItems: "center",
                },
                labels,
              ),
            ]
          : labels),
      ]),
    ]);
  });
  const side = lead
    ? h("div", { flexDirection: "column", alignItems: "flex-end" }, [
        h(
          "div",
          { color: theme.accent, fontWeight: 800, fontSize: 64, letterSpacing: "-0.04em", lineHeight: 1 },
          lead.big,
        ),
        h("div", { color: theme.muted, fontWeight: 500, fontSize: 20, marginTop: 6 }, lead.small),
      ])
    : undefined;
  return frame(metric, result, h("div", { flexDirection: "column", gap: 0 }, rows), side);
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Grouped bars                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------------ */

/** One row per library, one bar per group (for example per API size). Rows are ordered by the last group. */
const groupedChart = (metric: GroupedMetric, result: SuiteResult) => {
  const last = metric.groups.length - 1;
  const sorted = [...metric.entries].sort((a, b) =>
    metric.better === "lower" ? a.values[last] - b.values[last] : b.values[last] - a.values[last],
  );
  const max = Math.max(...sorted.flatMap((e) => e.values));
  const groupWidth = 150;
  const trackWidth = WIDTH - PAD_X * 2 - 400 - 24 - groupWidth;
  const labelRoom = 150;
  const best = sorted[0];
  const next = sorted.find((e) => !library(e.lib).ours && e.compare !== false);
  const ratio = next
    ? metric.better === "lower"
      ? next.values[last] / best.values[last]
      : best.values[last] / next.values[last]
    : 0;
  const leads = Boolean(library(best.lib).ours && next && Number.isFinite(ratio) && ratio >= LEAD);
  const rowHeight = Math.min(104, Math.floor(layout(metric, leads).body / sorted.length));
  const barGap = 4;
  const barHeight = Math.min(24, Math.floor((rowHeight - 16 - barGap * last) / metric.groups.length));

  const rows = sorted.map((entry, row) => {
    const ours = library(entry.lib).ours;
    return h(
      "div",
      {
        alignItems: "center",
        gap: 24,
        height: rowHeight,
        borderTop: row ? `1px solid ${theme.panelBorder}` : "1px solid rgba(0,0,0,0)",
      },
      [
        nameBlock(entry.lib, result, undefined, entry.tag),
        h(
          "div",
          { flexDirection: "column", gap: barGap },
          entry.values.map((value, index) => {
            const width = Math.max(6, Math.round(((trackWidth - labelRoom) * value) / (max || 1)));
            /* Bigger groups are brighter, so the eye reads growth inside a row */
            const strength = 0.45 + (0.55 * (index + 1)) / metric.groups.length;
            return h("div", { alignItems: "center", height: barHeight }, [
              h(
                "div",
                {
                  width: groupWidth,
                  color: index === last ? theme.muted : theme.faint,
                  fontFamily: "Mono",
                  fontSize: 15,
                  fontWeight: 500,
                },
                metric.groups[index],
              ),
              h("div", {
                width,
                height: barHeight,
                borderRadius: 6,
                opacity: strength,
                backgroundImage: ours ? theme.ours : theme.bar,
                backgroundColor: ours ? theme.accent : "rgba(161,161,170,0.5)",
              }),
              h(
                "div",
                {
                  marginLeft: 14,
                  fontFamily: "Mono",
                  fontWeight: 700,
                  fontSize: index === last ? 20 : 17,
                  color: ours ? theme.accent : index === last ? theme.text : theme.muted,
                },
                entry.labels[index],
              ),
            ]);
          }),
        ),
      ],
    );
  });

  let side: El | undefined;
  if (leads && next) {
    const times = ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10;
    side = h("div", { flexDirection: "column", alignItems: "flex-end" }, [
      h(
        "div",
        { color: theme.accent, fontWeight: 800, fontSize: 64, letterSpacing: "-0.04em", lineHeight: 1 },
        `${times}×`,
      ),
      h(
        "div",
        { color: theme.muted, fontWeight: 500, fontSize: 20, marginTop: 6 },
        `${comparative[metric.unit] ?? "better"} than ${displayName(next.lib)}`,
      ),
      h("div", { color: theme.faint, fontWeight: 500, fontSize: 17, marginTop: 2 }, `at ${metric.groups[last]}`),
    ]);
  }
  return frame(metric, result, h("div", { flexDirection: "column" }, rows), side);
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Main                                                                                                               */
/* ------------------------------------------------------------------------------------------------------------------ */

/** A label that starts with its number: "0.4 ms", "1.24 s", "631k" */
const numericLabel = /^(\d+(?:\.\d+)?)(\D.*)?$/;

type LabelCell = { value: number; label: string; set: (label: string) => void };

const labelCells = (metric: Metric): LabelCell[] =>
  metric.kind === "bar"
    ? metric.entries.flatMap((entry) =>
        entry.label === undefined
          ? []
          : [{ value: entry.value, label: entry.label, set: (l: string) => (entry.label = l) }],
      )
    : metric.entries.flatMap((entry) =>
        entry.labels.map((label, index) => ({
          value: entry.values[index],
          label,
          set: (l: string) => (entry.labels[index] = l),
        })),
      );

/** The step between the unit of the value and the unit of its label: 1 for "0.4 ms", 1000 for "1.24 s" or "631k" */
const unitStep = (ratio: number) => 1000 ** Math.round(Math.log(ratio) / Math.log(1000));

/** Two bars of different lengths with the same number on them, like 0.46 and 0.53 ms both shown as "0.5 ms" */
const sameLabelOtherValue = (cells: { value: number; label: string }[]) =>
  cells.some((a, i) =>
    cells.some(
      (b, j) =>
        j > i &&
        a.label === b.label &&
        Math.abs(a.value - b.value) > 0.005 * Math.max(Math.abs(a.value), Math.abs(b.value)),
    ),
  );

/**
 * The suites round their labels, so two bars of different lengths can carry the same number. The labels that read the
 * same then get one more decimal, up to three more, until they differ. The other labels of the chart stay as they are.
 */
export const withDistinctLabels = (source: Metric): Metric => {
  const metric = structuredClone(source);
  const byLabel = new Map<string, LabelCell[]>();
  for (const cell of labelCells(metric)) byLabel.set(cell.label, [...(byLabel.get(cell.label) ?? []), cell]);
  for (const [label, cells] of byLabel) {
    const match = numericLabel.exec(label);
    const shown = match ? Number(match[1]) : 0;
    if (!match || shown === 0 || !sameLabelOtherValue(cells)) continue;
    const decimals = match[1].split(".")[1]?.length ?? 0;
    const scale = unitStep(cells[0].value / shown);
    for (let extra = 1; extra <= 3; extra += 1) {
      const labels = cells.map((cell) => `${(cell.value / scale).toFixed(decimals + extra)}${match[2] ?? ""}`);
      if (!sameLabelOtherValue(cells.map((cell, index) => ({ value: cell.value, label: labels[index] })))) {
        cells.forEach((cell, index) => cell.set(labels[index]));
        break;
      }
    }
  }
  return metric;
};

const renderMetric = async (source: Metric, result: SuiteResult) => {
  const metric = withDistinctLabels(source);
  const card = metric.kind === "bar" ? barChart(metric, result) : groupedChart(metric, result);
  const svg = await satori(card as never, { width: WIDTH, height: HEIGHT, fonts });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: WIDTH * 2 }, font: { loadSystemFonts: false } })
    .render()
    .asPng();
  const file = join(imagesDir, `${metric.id}.png`);
  writeFileSync(file, png);
  return file;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2);
  mkdirSync(imagesDir, { recursive: true });
  if (!existsSync(resultsDir)) throw new Error("No results yet: run pnpm bench first");
  for (const name of readdirSync(resultsDir).filter((f) => f.endsWith(".json"))) {
    const result = JSON.parse(readFileSync(join(resultsDir, name), "utf8")) as SuiteResult;
    if (only.length && !only.includes(result.suite)) continue;
    for (const metric of result.metrics) {
      if (tied(metric)) {
        /* Also takes away the image an earlier run drew, when the rows still differed */
        rmSync(join(imagesDir, `${metric.id}.png`), { force: true });
        process.stdout.write(`skipped ${metric.id}: every row is ${drawn(metric as BarMetric)[0].label}\n`);
        continue;
      }
      const file = await renderMetric(metric, result);
      process.stdout.write(`${file}\n`);
    }
  }
}
