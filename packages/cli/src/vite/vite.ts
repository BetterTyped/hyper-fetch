import { diffApiModels } from "codegen/diff/diff";
import { formatDiffChanges } from "codegen/diff/diff.format";
import { generateSdk } from "codegen/generate-sdk";
import { createApiModel } from "codegen/model/model";
import type { ApiModel } from "codegen/model/model.types";
import type { Document } from "codegen/openapi/openapi.types";
import { isUrl } from "codegen/openapi/utils";
import type { SdkEntry } from "config/hyper-fetch-config";
import { findConfigFile, loadConfigFile } from "config/hyper-fetch-config";
import * as fs from "fs-extra";
import * as path from "node:path";
import type { Logger, Plugin, ViteDevServer } from "vite";

import type { HyperFetchPluginOptions, RefreshInterval } from "./vite.types";

const PREFIX = "[hyper-fetch]";
/** The HMR event that carries a breaking change report to the browser console */
const BREAKING_CHANGES_EVENT = "hyper-fetch:breaking-changes";
const UNITS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

/** Milliseconds of a refresh interval such as `"30s"`. Anything else throws, so a typo does not poll every millisecond. */
export const parseRefreshInterval = (value: RefreshInterval): number => {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(value);
  const amount = Number(match?.[1]);
  if (!match || !(amount > 0)) {
    throw new Error(`${PREFIX} Invalid refresh interval "${value}". Use a value such as "30s", "5m" or "500ms".`);
  }
  return amount * UNITS[match[2] as keyof typeof UNITS];
};

/** A schema server that answers with an error status rejects with the response text, not an `Error` */
const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type Task = { running: Promise<void>; again: boolean };
type FailureHandler = (entry: SdkEntry, error: unknown) => void;

/**
 * Generates the SDKs of `hyper-fetch.config.ts`, or of the `sdks` option, when Vite starts in dev and in build. Files
 * are real and written only when their code changed, so editors and `tsc` see them and HMR runs only for real changes.
 *
 * Entries with `reader: "postgres"` are left to `hyper-fetch generate`, since a build may not reach the database.
 *
 * In dev, local sources are watched and regenerated on change, and the config file restarts the server. Remote sources
 * are fetched once, or at the `refresh` interval. A source that cannot be read logs a warning and keeps the files on
 * disk. In build, a source that cannot be read fails the build, unless it is remote and `offline` is `"use-existing"`.
 *
 * When a regeneration in dev breaks SDK calls, such as a removed operation or a new required field, the plugin prints
 * the breaking changes by SDK path in the terminal and in the browser console.
 *
 * @example
 * // vite.config.ts
 * import { defineConfig } from "vite";
 * import { hyperFetch } from "@hyper-fetch/cli/vite";
 *
 * export default defineConfig({ plugins: [hyperFetch()] });
 */
export const hyperFetch = (options: HyperFetchPluginOptions = {}): Plugin => {
  const offline = options.offline ?? "fail";
  const refreshMs = options.refresh ? parseRefreshInterval(options.refresh) : undefined;

  let logger: Logger;
  let root = process.cwd();
  /** The directory sources and outputs are relative to: the config file's, or the Vite root */
  let cwd = root;
  let configFile: string | undefined;
  let entries: SdkEntry[] = [];
  let server: ViteDevServer | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const tasks = new Map<SdkEntry, Task>();
  /** Remote entries whose last refresh failed, so polling warns once per outage instead of on every attempt */
  const failing = new Set<SdkEntry>();
  /** The API model each SDK was last generated from in dev, to tell what the next generation breaks */
  const models = new Map<SdkEntry, ApiModel>();

  // The file `generateSdk` writes. Kept here to tell whether there is a file to fall back to when the source fails.
  const sdkFile = (entry: SdkEntry) => path.resolve(cwd, entry.output, `${entry.name}.sdk.ts`);
  const label = (entry: SdkEntry) => path.relative(root, sdkFile(entry));
  const isRemote = (entry: SdkEntry) => isUrl(entry.source);

  const loadEntries = async (): Promise<SdkEntry[]> => {
    if (options.sdks) {
      return options.sdks;
    }
    configFile = findConfigFile(root);
    if (!configFile) {
      throw new Error(`${PREFIX} No hyper-fetch.config.ts in ${root}. Create one, or pass \`sdks\` to hyperFetch().`);
    }
    cwd = path.dirname(configFile);
    const config = await loadConfigFile(configFile);
    // A database is read over a connection, which a build may not have, so `hyper-fetch generate` writes those files
    const databases = config.sdks.filter((entry) => entry.reader === "postgres");
    databases.forEach((entry) => {
      logger.info(`${PREFIX} ${entry.name} reads a database, run \`hyper-fetch generate\` to write its files`, {
        timestamp: true,
      });
    });
    return config.sdks.filter((entry): entry is SdkEntry => entry.reader !== "postgres");
  };

  const reportBreakingChanges = async (entry: SdkEntry, document: Document) => {
    const model = await createApiModel(document);
    const previous = models.get(entry);
    models.set(entry, model);
    if (!previous) {
      return;
    }
    const { breaking } = diffApiModels(previous, model);
    if (breaking.length === 0) {
      return;
    }
    const count = `${breaking.length} breaking change${breaking.length === 1 ? "" : "s"}`;
    const message = `${PREFIX} ${label(entry)} has ${count} from ${entry.source}:\n${formatDiffChanges(breaking)}`;
    logger.warn(message, { timestamp: true });
    server?.ws.send({ type: "custom", event: BREAKING_CHANGES_EVENT, data: { message } });
  };

  const generate = async (entry: SdkEntry) => {
    const result = await generateSdk({ ...entry, cwd });
    if (failing.delete(entry)) {
      logger.info(`${PREFIX} ${entry.source} can be read again`, { timestamp: true });
    }
    if (result.changed) {
      logger.info(`${PREFIX} ${label(entry)} written`, { timestamp: true });
    }
    // Reported in dev only. An unchanged file means an unchanged API, so there is nothing new to compare
    if (server && (result.changed || !models.has(entry))) {
      await reportBreakingChanges(entry, result.document);
    }
  };

  const warnAndKeep: FailureHandler = (entry, error) => {
    const kept = fs.existsSync(sdkFile(entry))
      ? `Keeping ${label(entry)} as it is on disk.`
      : `${label(entry)} does not exist yet.`;
    logger.warn(`${PREFIX} Could not generate ${label(entry)} from ${entry.source}: ${describeError(error)}. ${kept}`, {
      timestamp: true,
    });
  };

  const warnOncePerOutage: FailureHandler = (entry, error) => {
    if (failing.has(entry)) {
      return;
    }
    failing.add(entry);
    warnAndKeep(entry, error);
  };

  /**
   * Runs one generation of an entry at a time. A change that arrives while it runs schedules one more run, so a burst
   * of saves ends with the latest schema and never writes the same file twice at once.
   */
  const schedule = (entry: SdkEntry, onFailure: FailureHandler): Promise<void> => {
    const current = tasks.get(entry);
    if (current) {
      current.again = true;
      return current.running;
    }
    const task: Task = { running: Promise.resolve(), again: false };
    task.running = (async () => {
      do {
        task.again = false;
        try {
          // eslint-disable-next-line no-await-in-loop
          await generate(entry);
        } catch (error) {
          onFailure(entry, error);
        }
      } while (task.again);
      tasks.delete(entry);
    })();
    tasks.set(entry, task);
    return task.running;
  };

  const watch = (devServer: ViteDevServer) => {
    const bySource = new Map<string, SdkEntry[]>();
    entries
      .filter((entry) => !isRemote(entry))
      .forEach((entry) => {
        const file = path.resolve(cwd, entry.source);
        bySource.set(file, [...(bySource.get(file) ?? []), entry]);
      });

    devServer.watcher.add([...bySource.keys(), ...(configFile ? [configFile] : [])]);

    const onFileEvent = (file: string) => {
      const changed = path.resolve(file);
      if (changed === configFile) {
        logger.info(`${PREFIX} ${path.relative(root, changed)} changed, restarting the server`, { timestamp: true });
        devServer.restart().catch((error: unknown) => logger.error(`${PREFIX} ${describeError(error)}`));
        return;
      }
      bySource.get(changed)?.forEach((entry) => schedule(entry, warnAndKeep));
    };
    devServer.watcher.on("change", onFileEvent);
    // Editors that save through a temporary file remove and add the source instead of changing it
    devServer.watcher.on("add", onFileEvent);
  };

  const poll = () => {
    const remote = entries.filter(isRemote);
    if (!refreshMs || remote.length === 0) {
      return;
    }
    timer = setInterval(() => remote.forEach((entry) => schedule(entry, warnOncePerOutage)), refreshMs);
  };

  return {
    name: "hyper-fetch",
    configResolved(config) {
      logger = config.logger;
      root = config.root;
      cwd = root;
    },
    configureServer(devServer) {
      server = devServer;
    },
    transformIndexHtml() {
      if (!server) {
        return;
      }
      // Logs the breaking change reports in the browser console, through the HMR connection Vite already opened
      const client = `${server.config.base}@vite/client`;
      return [
        {
          tag: "script",
          attrs: { type: "module" },
          injectTo: "head",
          children: [
            `import { createHotContext } from ${JSON.stringify(client)};`,
            `createHotContext("/@hyper-fetch/breaking-changes").on(${JSON.stringify(BREAKING_CHANGES_EVENT)}, ({ message }) => console.warn(message));`,
          ].join("\n"),
        },
      ];
    },
    async buildStart() {
      entries = await loadEntries();

      // Vite runs `configureServer` before `buildStart` in dev, so a server means dev and none means a build
      if (server) {
        await Promise.all(entries.map((entry) => schedule(entry, warnAndKeep)));
        watch(server);
        poll();
        return;
      }

      // `vite build --watch` builds again when a local source changes, and this hook generates again
      entries
        .filter((entry) => !isRemote(entry))
        .forEach((entry) => this.addWatchFile(path.resolve(cwd, entry.source)));

      const results = await Promise.allSettled(entries.map(generate));
      const errors = results.flatMap((result, index) => {
        const entry = entries[index]!;
        if (result.status === "fulfilled") {
          return [];
        }
        if (isRemote(entry) && offline === "use-existing" && fs.existsSync(sdkFile(entry))) {
          warnAndKeep(entry, result.reason);
          return [];
        }
        const hint =
          isRemote(entry) && offline === "fail"
            ? ` Set \`offline: "use-existing"\` to build with the file on disk when the source cannot be reached.`
            : "";
        return [`Could not generate ${label(entry)} from ${entry.source}: ${describeError(result.reason)}.${hint}`];
      });
      if (errors.length > 0) {
        this.error(`${PREFIX} ${errors.join(`\n${PREFIX} `)}`);
      }
    },
    async closeBundle() {
      clearInterval(timer);
      timer = undefined;
      // A generation still running would write after the server closed
      await Promise.all([...tasks.values()].map((task) => task.running));
    },
  };
};
