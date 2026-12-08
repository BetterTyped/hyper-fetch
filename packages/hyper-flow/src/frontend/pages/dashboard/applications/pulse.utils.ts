import type { Tone } from "@/components/module/status";
import type { Application } from "@/store/applications/apps.store";

/** The traffic chart and the sparklines cover the last 5 minutes in 5 second buckets. */
export const BUCKET_MS = 5000;
export const BUCKET_COUNT = 60;
export const WINDOW_MS = BUCKET_MS * BUCKET_COUNT;

export const PLUGIN_DOCS_URL = "https://hyperfetch.bettertyped.com/docs/integrations/plugin-devtools";
export const CONNECTING_GUIDE_URL = "https://hyperfetch.bettertyped.com/docs/hyper-flow/connecting";

export const openExternal = (url: string) => {
  // Electron hands window.open over to the system browser
  window.open(url, "_blank");
};

/** Series colors for apps. None of them is a status color, so a series never reads as ok, failed or stopped. */
const appColors = ["#60a5fa", "#a78bfa", "#22d3ee", "#f472b6", "#818cf8", "#2dd4bf", "#e879f9", "#94a3b8"];

const avatarGradients = [
  ["#3b82f6", "#8b5cf6"],
  ["#7c3aed", "#db2777"],
  ["#0891b2", "#10b981"],
  ["#be185d", "#f59e0b"],
  ["#4f46e5", "#06b6d4"],
  ["#0d9488", "#6366f1"],
  ["#c026d3", "#2563eb"],
  ["#475569", "#0ea5e9"],
];

const hash = (value: string) => {
  let result = 5381;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 33) ^ (value.codePointAt(index) ?? 0);
  }
  return Math.abs(result);
};

/**
 * One color per app. Apps are colored in name order, so every app gets its own color (until the palette runs out)
 * and keeps it while others go offline.
 */
export const getAppColors = (names: string[]): Record<string, string> => {
  return Object.fromEntries(
    names.toSorted((a, b) => a.localeCompare(b)).map((name, index) => [name, appColors[index % appColors.length]]),
  );
};

export const getAvatarGradient = (name: string) => {
  const [from, to] = avatarGradients[hash(name) % avatarGradients.length];
  return `linear-gradient(135deg, ${from}, ${to})`;
};

/** Two letters for the avatar: the first letters of the first two words, or the first two letters of one word. */
export const getInitials = (name: string) => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) {
    return "?";
  }
  const letters = words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0].slice(0, 2);
  return letters.toUpperCase();
};

/** Whether the app matches the search, by name, environment, adapter or url. */
export const matchesSearch = (application: Application, search: string) => {
  const term = search.trim().toLowerCase();
  if (!term) {
    return true;
  }
  return [application.name, application.environment, application.adapterName, application.url].some((value) =>
    String(value ?? "")
      .toLowerCase()
      .includes(term),
  );
};

/** `1284` as `1.28k`, `12400` as `12.4k`. */
export const formatCount = (value: number) => {
  if (value >= 10_000) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(2).replace(/0$/, "").replace(/\.$/, "")}k`;
  }
  return String(value);
};

/** A duration split into its number and unit, so the unit can be drawn smaller. */
export const formatDuration = (ms: number): { value: string; unit: string } => {
  if (ms >= 1000) {
    return { value: (ms / 1000).toFixed(ms >= 10_000 ? 0 : 1), unit: "s" };
  }
  return { value: String(Math.round(ms)), unit: "ms" };
};

export const formatPercent = (part: number, total: number) => {
  if (!total) {
    return "0%";
  }
  const percent = (part / total) * 100;
  return `${percent > 0 && percent < 0.1 ? "<0.1" : percent.toFixed(1).replace(/\.0$/, "")}%`;
};

/**
 * Counts the timestamps per bucket of the window that ends with the bucket holding `now`. Buckets start at multiples
 * of `BUCKET_MS`, so the chart moves in whole steps instead of shifting on every render.
 */
export const getBuckets = (timestamps: Iterable<number>, now: number) => {
  const buckets = Array.from({ length: BUCKET_COUNT }, () => 0);
  const end = (Math.floor(now / BUCKET_MS) + 1) * BUCKET_MS;
  const start = end - WINDOW_MS;
  for (const timestamp of timestamps) {
    if (timestamp >= start && timestamp < end) {
      buckets[Math.floor((timestamp - start) / BUCKET_MS)] += 1;
    }
  }
  return buckets;
};

/** The modules of an app, in the order of its rail. */
export const modules = ["network", "sockets", "cache", "queues", "db"] as const;

export type ModuleId = (typeof modules)[number];

/** What a module chip shows: a count, a tooltip and, when the module needs a look, the tone of its dot. */
export type ModuleSummary = {
  count: number;
  hint: string;
  attention?: Tone;
};
