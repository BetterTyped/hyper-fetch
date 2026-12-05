/**
 * Counts what one HyperFetch request does on the internal emitters: listeners added, removed, and events emitted
 * (with how many of them had nobody listening), plus timers and abort controllers created.
 *
 *   pnpm exec tsx src/profile/events.ts
 */
import type { User } from "../shared/fixtures";
import { installStubFetch } from "../shared/stub-fetch";

installStubFetch();
const { createClient } = await import("@hyper-fetch/core");

type Emitter = {
  on: (...args: unknown[]) => unknown;
  off: (...args: unknown[]) => unknown;
  removeListener: (...args: unknown[]) => unknown;
  emit: (event: string, ...args: unknown[]) => unknown;
  listenerCount: (event: string) => number;
};

const client = createClient({ url: "http://stub.local", mode: "client" });
const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId" });

const counts = { on: 0, off: 0, emit: 0, emitUnheard: 0, timers: 0, abortControllers: 0 };
const events = new Map<string, { emitted: number; heard: number }>();

const emitters: Record<string, Emitter> = {
  requestManager: client.requestManager.emitter as unknown as Emitter,
  cache: client.cache.emitter as unknown as Emitter,
  fetchDispatcher: client.fetchDispatcher.emitter as unknown as Emitter,
  submitDispatcher: client.submitDispatcher.emitter as unknown as Emitter,
  appManager: client.appManager.emitter as unknown as Emitter,
};

/* Keys carry request ids, so they are folded to make the same event of two requests one row */
const fold = (event: string) =>
  event.replace(/\/users\/\d+/g, "/users/:id").replace(/_[a-z0-9]{6,}_[a-z0-9]{6,}/g, "_<id>");

for (const [name, emitter] of Object.entries(emitters)) {
  const { on, removeListener, emit } = emitter;
  emitter.on = function patched(...args) {
    counts.on += 1;
    return on.apply(this, args);
  };
  emitter.removeListener = function patched(...args) {
    counts.off += 1;
    return removeListener.apply(this, args);
  };
  emitter.emit = function patched(event, ...args) {
    if (!String(event).startsWith("listen_")) {
      const heard = emitter.listenerCount(event) > 0;
      counts.emit += 1;
      if (!heard) counts.emitUnheard += 1;
      const key = `${name}  ${fold(String(event))}`;
      const row = events.get(key) ?? { emitted: 0, heard: 0 };
      row.emitted += 1;
      if (heard) row.heard += 1;
      events.set(key, row);
    }
    return emit.call(this, event, ...args);
  };
}

const nativeSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
  counts.timers += 1;
  return nativeSetTimeout(...args);
}) as typeof setTimeout;
const NativeAbortController = globalThis.AbortController;
globalThis.AbortController = class extends NativeAbortController {
  constructor() {
    super();
    counts.abortControllers += 1;
  }
};

const requests = 100;
for (let i = 0; i < requests; i += 1) await getUser.send({ params: { userId: i + 1 } });

console.log(`Per request, over ${requests} requests:`);
for (const [key, value] of Object.entries(counts)) console.log(`  ${key.padEnd(18)} ${(value / requests).toFixed(1)}`);
console.log("\nEvents emitted per request (heard by a listener / emitted):");
for (const [key, row] of [...events.entries()].sort((a, b) => b[1].emitted - a[1].emitted)) {
  console.log(
    `  ${(row.heard / requests).toFixed(1).padStart(4)} / ${(row.emitted / requests).toFixed(1).padEnd(5)} ${key}`,
  );
}
process.exit(0);
