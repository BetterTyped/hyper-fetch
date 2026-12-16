import type { SdkEntry } from "config/hyper-fetch-config";

/** A time span such as `"500ms"`, `"30s"`, `"5m"` or `"1h"` */
export type RefreshInterval = `${number}${"ms" | "s" | "m" | "h"}`;

/** Options of the `hyperFetch()` Vite plugin */
export type HyperFetchPluginOptions = {
  /**
   * The SDKs to generate, as in `hyper-fetch.config.ts`. Paths are relative to the Vite root. Without it the plugin
   * reads `hyper-fetch.config.ts` (or `.mts`, `.js`, `.mjs`) from the Vite root.
   */
  sdks?: SdkEntry[];
  /**
   * Fetches remote sources again at this interval while the dev server runs, such as `"30s"`. Off by default: remote
   * sources are fetched once, when the server starts. Local sources are watched and need no polling.
   */
  refresh?: RefreshInterval;
  /**
   * What `vite build` does when a remote source cannot be read. `"fail"`, the default, fails the build.
   * `"use-existing"` warns and builds with the SDK file already on disk, for CI that cannot reach the API. The dev
   * server always warns and keeps the files on disk.
   */
  offline?: "fail" | "use-existing";
};
